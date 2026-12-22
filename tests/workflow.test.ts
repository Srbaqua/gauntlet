import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { atomicWriteJson, readJsonIfExists, readJsonLines } from '../src/io.ts'
import type { TargetOps } from '../src/target-ops.ts'
import type { MutationReport, RunEvent } from '../src/types.ts'
import { checkpointPathFor, runFileWorkflow, type CheckpointEnvelope } from '../src/workflow.ts'

const reportWithSurvivors = (score: number): MutationReport => ({
  file: 'src/number/clamp.ts',
  score,
  totalMutants: 10,
  killed: Math.round(score / 10),
  survived: 10 - Math.round(score / 10),
  timeout: 0,
  noCoverage: 0,
  survivors:
    score >= 100
      ? []
      : [
          {
            id: '1',
            line: 26,
            mutator: 'EqualityOperator',
            original: '>',
            replacement: '>=',
          },
        ],
})

function makeOps(overrides: Partial<TargetOps> = {}): TargetOps {
  return {
    runStryker: vi.fn(async () => reportWithSurvivors(80)),
    runWriter: vi.fn(async () => ({
      status: 'succeeded',
      exitCode: 0,
      summary: 'ok',
      stdout: '',
      stderr: '',
    })),
    getChangedOutsideTests: vi.fn(async () => []),
    runTestRepeated: vi.fn(async () => ({ passed: true, output: 'ok' })),
    commitImprovement: vi.fn(async ({ fileKey }) => `gauntlet/${fileKey}`),
    restoreTarget: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('workflow', () => {
  const dirs: string[] = []
  const makeConfig = (overrides: Record<string, string> = {}) => {
    const root = mkdtempSync(join(tmpdir(), 'gauntlet-wf-'))
    dirs.push(root)
    return loadConfig({ GAUNTLET_ROOT: root, ...overrides })
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('records ALREADY_STRONG without calling writer when baseline has no survivors', async () => {
    const config = makeConfig()
    const ops = makeOps({
      runStryker: vi.fn(async () => reportWithSurvivors(100)),
    })

    const result = await runFileWorkflow({ file: 'src/number/clamp.ts', config, ops })
    expect(result.status).toBe('ALREADY_STRONG')
    expect(result.baselineScore).toBe(100)
    expect(ops.runWriter).not.toHaveBeenCalled()
    expect(ops.commitImprovement).not.toHaveBeenCalled()
    expect(ops.restoreTarget).not.toHaveBeenCalled()
  })

  it('commits on gauntlet/<fileKey> and records IMPROVED when score rises', async () => {
    const config = makeConfig()
    const runStryker = vi
      .fn<TargetOps['runStryker']>()
      .mockResolvedValueOnce(reportWithSurvivors(80))
      .mockResolvedValueOnce(reportWithSurvivors(100))
    const ops = makeOps({ runStryker })

    const result = await runFileWorkflow({ file: 'src/number/clamp.ts', config, ops })
    expect(result.status).toBe('IMPROVED')
    expect(result.baselineScore).toBe(80)
    expect(result.finalScore).toBe(100)
    expect(result.branch).toBe('gauntlet/src-number-clamp')
    expect(ops.commitImprovement).toHaveBeenCalledTimes(1)
    expect(ops.restoreTarget).not.toHaveBeenCalled()
    const saved = readJsonIfExists<CheckpointEnvelope>(
      checkpointPathFor(config.stateDir, 'src-number-clamp'),
    )
    expect(saved?.checkpoint.phase).toBe('finished')
  })

  it('restores target and records UNRESOLVED when score does not improve', async () => {
    const config = makeConfig()
    const ops = makeOps({
      runStryker: vi.fn(async () => reportWithSurvivors(80)),
    })

    const result = await runFileWorkflow({ file: 'src/number/clamp.ts', config, ops })
    expect(result.status).toBe('UNRESOLVED')
    expect(result.survivors).toHaveLength(1)
    expect(ops.restoreTarget).toHaveBeenCalledTimes(1)
    expect(ops.commitImprovement).not.toHaveBeenCalled()
  })

  it('fails verify and restores when files outside tests/ changed', async () => {
    const config = makeConfig()
    const ops = makeOps({
      getChangedOutsideTests: vi.fn(async () => ['src/number/clamp.ts']),
    })

    const result = await runFileWorkflow({ file: 'src/number/clamp.ts', config, ops })
    expect(result.status).toBe('UNRESOLVED')
    expect(result.error).toContain('Files changed outside tests/')
    expect(ops.restoreTarget).toHaveBeenCalledTimes(1)
    expect(ops.runTestRepeated).not.toHaveBeenCalled()
  })

  it('records TIMED_OUT and restores target when deadline elapses', async () => {
    const config = makeConfig({ FILE_TIMEOUT_MS: '5' })
    const ops = makeOps({
      runStryker: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 25))
        return reportWithSurvivors(80)
      }),
    })

    const result = await runFileWorkflow({ file: 'src/number/clamp.ts', config, ops })
    expect(result.status).toBe('TIMED_OUT')
    expect(ops.restoreTarget).toHaveBeenCalledTimes(1)
    expect(ops.runWriter).not.toHaveBeenCalled()
  })

  it('resumes from saved checkpoint without re-running baseline', async () => {
    const config = makeConfig()
    const runLogPath = join(config.runsDir, 'night-test.jsonl')
    const fileKey = 'src-number-clamp'
    const now = Date.now()
    const baselineContent = {
      alreadyStrong: false,
      report: reportWithSurvivors(70),
    }

    // Create a valid checkpoint right after baseline completed (matching Omega's structure)
    const firstOps = makeOps({
      runStryker: vi.fn(async () => reportWithSurvivors(70)),
      runWriter: vi.fn(async () => {
        throw new Error('simulated crash in writer')
      }),
    })
    const crashed = await runFileWorkflow({
      file: 'src/number/clamp.ts',
      config,
      ops: firstOps,
      runLogPath,
      recordResult: false,
    })
    expect(crashed.status).toBe('ERROR')

    // Patch the checkpoint as if killed during writer (after_superstep right after baseline)
    const saved = readJsonIfExists<CheckpointEnvelope>(checkpointPathFor(config.stateDir, fileKey))!
    expect(saved.checkpoint.completedNodeIds).toContain('baseline')
    const resumeCheckpoint: CheckpointEnvelope = {
      workflowRunId: saved.workflowRunId,
      checkpoint: {
        ...saved.checkpoint,
        phase: 'after_superstep',
        superstep: 1,
        completedNodeIds: ['input', 'baseline'],
        nextNodeIds: ['writer'],
        state: {
          ...saved.checkpoint.state,
          input: {
            ...saved.checkpoint.state.input,
            deadlineMs: now + 60_000,
          },
          nodes: {
            baseline: { content: baselineContent },
          },
        },
      },
    }
    atomicWriteJson(checkpointPathFor(config.stateDir, fileKey), resumeCheckpoint)

    const secondOps = makeOps({
      runStryker: vi.fn(async () => reportWithSurvivors(90)),
    })
    const resumed = await runFileWorkflow({
      file: 'src/number/clamp.ts',
      config,
      ops: secondOps,
      runLogPath,
      recordResult: true,
    })

    expect(resumed.status).toBe('IMPROVED')
    // baseline did NOT re-run; only mutate_again ran stryker
    expect(secondOps.runStryker).toHaveBeenCalledTimes(1)
    expect(secondOps.runWriter).toHaveBeenCalledTimes(1)
    const events = readJsonLines<RunEvent>(runLogPath)
    expect(events.some((e) => e.kind === 'run_resume')).toBe(true)
  })
})
