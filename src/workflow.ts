import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type JsonValue,
} from '@future-agi/omega-core'
import type { GauntletConfig } from './config.ts'
import { appendJsonLine, atomicWriteJson, readJsonIfExists, todayDate } from './io.ts'
import { normalizeRelPath } from './parser.ts'
import { toFileKey, toTestFile } from './queue.ts'
import type { TargetOps } from './target-ops.ts'
import type { FileResult, MutationReport, RunEvent } from './types.ts'

export interface CheckpointEnvelope {
  workflowRunId: string
  checkpoint: {
    phase: string
    superstep: number
    completedNodeIds: string[]
    nextNodeIds: string[]
    state: {
      input: WorkflowInput
      nodes: Record<string, unknown>
      steps: unknown[]
    }
  }
}

export interface WorkflowInput {
  file: string
  fileKey: string
  testFile: string
  startedAtMs: number
  startedAt: string
  deadlineMs: number
  verifyRuns: number
}

export function checkpointPathFor(stateDir: string, fileKey: string): string {
  return join(stateDir, `checkpoint-${fileKey}.json`)
}

export function runLogPathFor(runsDir: string, date: string = todayDate()): string {
  return join(runsDir, `night-${date}.jsonl`)
}

export function logRunEvent(runLogPath: string, event: Omit<RunEvent, 'timestamp'>): void {
  appendJsonLine(runLogPath, {
    timestamp: new Date().toISOString(),
    ...event,
  })
}

export function isTimedOut(deadlineMs: number, nowMs: number = Date.now()): boolean {
  return nowMs >= deadlineMs
}

export function buildGauntletWorkflow() {
  return defineWorkflow({
    id: 'gauntlet-per-file',
    name: 'Gauntlet per-file mutation improvement',
    steps: [
      inputStep(),
      toolStep('baseline', 'baseline', {
        arguments: {
          file: '{{input.file}}',
          fileKey: '{{input.fileKey}}',
          testFile: '{{input.testFile}}',
          startedAtMs: '{{input.startedAtMs}}',
          startedAt: '{{input.startedAt}}',
          deadlineMs: '{{input.deadlineMs}}',
        },
      }),
      toolStep('writer', 'writer', {
        arguments: {
          file: '{{input.file}}',
          fileKey: '{{input.fileKey}}',
          testFile: '{{input.testFile}}',
          deadlineMs: '{{input.deadlineMs}}',
          baseline: '{{nodes.baseline.content}}',
        },
      }),
      toolStep('verify', 'verify', {
        arguments: {
          file: '{{input.file}}',
          testFile: '{{input.testFile}}',
          verifyRuns: '{{input.verifyRuns}}',
          deadlineMs: '{{input.deadlineMs}}',
          baseline: '{{nodes.baseline.content}}',
          writer: '{{nodes.writer.content}}',
        },
      }),
      toolStep('mutate_again', 'mutate_again', {
        arguments: {
          file: '{{input.file}}',
          deadlineMs: '{{input.deadlineMs}}',
          baseline: '{{nodes.baseline.content}}',
          verify: '{{nodes.verify.content}}',
        },
      }),
      toolStep('gate', 'gate', {
        arguments: {
          file: '{{input.file}}',
          fileKey: '{{input.fileKey}}',
          testFile: '{{input.testFile}}',
          startedAt: '{{input.startedAt}}',
          startedAtMs: '{{input.startedAtMs}}',
          deadlineMs: '{{input.deadlineMs}}',
          baseline: '{{nodes.baseline.content}}',
          writer: '{{nodes.writer.content}}',
          verify: '{{nodes.verify.content}}',
          mutateAgain: '{{nodes.mutate_again.content}}',
        },
      }),
      outputStep('final', { inputFrom: 'nodes.gate.content' }),
    ],
  }).workflow
}

interface BaselineOutput {
  timedOut?: boolean
  alreadyStrong: boolean
  report?: MutationReport
}

interface WriterOutput {
  skipped: boolean
  timedOut?: boolean
  status?: string
  exitCode?: number
  summary?: string
  error?: string
}

interface VerifyOutput {
  skipped: boolean
  timedOut?: boolean
  passed: boolean
  changedOutsideTests: string[]
  failedRun?: number
  error?: string
}

interface MutateAgainOutput {
  skipped: boolean
  timedOut?: boolean
  report?: MutationReport
  error?: string
}

export function createWorkflowTools(ops: TargetOps, runLogPath: string) {
  const baseline = tool({
    name: 'baseline',
    description: 'Run baseline Stryker mutation analysis for a single file.',
    inputSchema: {
      file: 'string',
      fileKey: 'string',
      testFile: 'string',
      startedAtMs: 'number',
      startedAt: 'string',
      deadlineMs: 'number',
    },
    execute: async (raw): Promise<JsonValue> => {
      const file = String(raw.file)
      const fileKey = String(raw.fileKey)
      const deadlineMs = Number(raw.deadlineMs)
      logRunEvent(runLogPath, { kind: 'step_start', file, fileKey, step: 'baseline' })
      if (isTimedOut(deadlineMs)) {
        logRunEvent(runLogPath, { kind: 'step_end', file, fileKey, step: 'baseline', status: 'TIMED_OUT' })
        return { timedOut: true, alreadyStrong: false }
      }
      const report = await ops.runStryker(file)
      const alreadyStrong = report.survivors.length === 0
      logRunEvent(runLogPath, {
        kind: 'step_end',
        file,
        fileKey,
        step: 'baseline',
        status: alreadyStrong ? 'ALREADY_STRONG' : 'HAS_SURVIVORS',
        detail: { score: report.score, survivors: report.survivors.length },
      })
      return { alreadyStrong, report } as unknown as JsonValue
    },
  })

  const writer = tool({
    name: 'writer',
    description: 'Run Tirion writer via CommandSubagentRunner to kill surviving mutants.',
    inputSchema: {
      file: 'string',
      fileKey: 'string',
      testFile: 'string',
      deadlineMs: 'number',
      baseline: 'object',
    },
    execute: async (raw): Promise<JsonValue> => {
      const file = String(raw.file)
      const fileKey = String(raw.fileKey)
      const testFile = String(raw.testFile)
      const deadlineMs = Number(raw.deadlineMs)
      const base = raw.baseline as unknown as BaselineOutput
      if (base.alreadyStrong || base.timedOut || !base.report) {
        logRunEvent(runLogPath, { kind: 'step_end', file, fileKey, step: 'writer', status: 'SKIPPED' })
        return { skipped: true, timedOut: Boolean(base.timedOut) }
      }
      if (isTimedOut(deadlineMs)) {
        logRunEvent(runLogPath, { kind: 'step_end', file, fileKey, step: 'writer', status: 'TIMED_OUT' })
        return { skipped: true, timedOut: true }
      }
      logRunEvent(runLogPath, { kind: 'step_start', file, fileKey, step: 'writer' })
      const remainingMs = Math.max(1_000, deadlineMs - Date.now())
      const result = await ops.runWriter({
        file,
        testFile,
        survivors: base.report.survivors,
        timeoutMs: remainingMs,
      })
      const timedOut = result.status === 'timed_out' || isTimedOut(deadlineMs)
      logRunEvent(runLogPath, {
        kind: 'step_end',
        file,
        fileKey,
        step: 'writer',
        status: timedOut ? 'TIMED_OUT' : result.status,
        detail: {
          exitCode: result.exitCode,
          stderr: String(result.stderr ?? '').slice(-1500),
          stdout: String(result.stdout ?? '').slice(-1500),
        },
      })
      return {
        skipped: false,
        timedOut,
        status: result.status,
        exitCode: result.exitCode,
        summary: result.summary,
        ...(result.status !== 'succeeded' ? { error: result.stderr || result.summary } : {}),
      } as unknown as JsonValue
    },
  })

  const verify = tool({
    name: 'verify',
    description: 'Ensure only tests/ changed and run the test file 3 times.',
    inputSchema: {
      file: 'string',
      testFile: 'string',
      verifyRuns: 'number',
      deadlineMs: 'number',
      baseline: 'object',
      writer: 'object',
    },
    execute: async (raw): Promise<JsonValue> => {
      const file = String(raw.file)
      const fileKey = toFileKey(file)
      const testFile = String(raw.testFile)
      const verifyRuns = Number(raw.verifyRuns)
      const deadlineMs = Number(raw.deadlineMs)
      const base = raw.baseline as unknown as BaselineOutput
      const wr = raw.writer as unknown as WriterOutput

      if (base.alreadyStrong || base.timedOut || wr.timedOut) {
        return {
          skipped: true,
          timedOut: Boolean(base.timedOut || wr.timedOut),
          passed: false,
          changedOutsideTests: [],
        }
      }
      if (isTimedOut(deadlineMs)) {
        return { skipped: true, timedOut: true, passed: false, changedOutsideTests: [] }
      }
      logRunEvent(runLogPath, { kind: 'step_start', file, fileKey, step: 'verify' })
      const changedOutsideTests = await ops.getChangedOutsideTests()
      if (changedOutsideTests.length > 0) {
        const error = `Files changed outside tests/: ${changedOutsideTests.join(', ')}`
        logRunEvent(runLogPath, {
          kind: 'step_end',
          file,
          fileKey,
          step: 'verify',
          status: 'FAILED',
          reason: error,
        })
        return { skipped: false, passed: false, changedOutsideTests, error }
      }
      if (wr.status && wr.status !== 'succeeded') {
        const error = wr.error || `Writer exited with status ${wr.status}`
        logRunEvent(runLogPath, {
          kind: 'step_end',
          file,
          fileKey,
          step: 'verify',
          status: 'FAILED',
          reason: error,
        })
        return { skipped: false, passed: false, changedOutsideTests: [], error }
      }
      const runResult = await ops.runTestRepeated(testFile, verifyRuns)
      logRunEvent(runLogPath, {
        kind: 'step_end',
        file,
        fileKey,
        step: 'verify',
        status: runResult.passed ? 'PASSED' : 'FAILED',
        ...(runResult.failedRun ? { reason: `Failed on run ${runResult.failedRun}/${verifyRuns}` } : {}),
      })
      return {
        skipped: false,
        passed: runResult.passed,
        changedOutsideTests: [],
        ...(runResult.failedRun !== undefined ? { failedRun: runResult.failedRun } : {}),
        ...(!runResult.passed ? { error: `Tests failed on run ${runResult.failedRun}/${verifyRuns}` } : {}),
      }
    },
  })

  const mutateAgain = tool({
    name: 'mutate_again',
    description: 'Re-run Stryker mutation analysis after verification.',
    inputSchema: {
      file: 'string',
      deadlineMs: 'number',
      baseline: 'object',
      verify: 'object',
    },
    execute: async (raw): Promise<JsonValue> => {
      const file = String(raw.file)
      const fileKey = toFileKey(file)
      const deadlineMs = Number(raw.deadlineMs)
      const base = raw.baseline as unknown as BaselineOutput
      const ver = raw.verify as unknown as VerifyOutput
      if (base.alreadyStrong || base.timedOut || ver.timedOut || ver.skipped || !ver.passed) {
        return {
          skipped: true,
          timedOut: Boolean(base.timedOut || ver.timedOut),
          ...(ver.error ? { error: ver.error } : {}),
        }
      }
      if (isTimedOut(deadlineMs)) {
        return { skipped: true, timedOut: true }
      }
      logRunEvent(runLogPath, { kind: 'step_start', file, fileKey, step: 'mutate_again' })
      const report = await ops.runStryker(file)
      logRunEvent(runLogPath, {
        kind: 'step_end',
        file,
        fileKey,
        step: 'mutate_again',
        status: 'DONE',
        detail: { score: report.score, survivors: report.survivors.length },
      })
      return { skipped: false, report } as unknown as JsonValue
    },
  })

  const gate = tool({
    name: 'gate',
    description: 'Commit improvements on gauntlet/<fileKey> or restore tests/ and record outcome.',
    inputSchema: {
      file: 'string',
      fileKey: 'string',
      testFile: 'string',
      startedAt: 'string',
      startedAtMs: 'number',
      deadlineMs: 'number',
      baseline: 'object',
      writer: 'object',
      verify: 'object',
      mutateAgain: 'object',
    },
    execute: async (raw): Promise<JsonValue> => {
      const file = String(raw.file)
      const fileKey = String(raw.fileKey)
      const testFile = String(raw.testFile)
      const startedAt = String(raw.startedAt)
      const startedAtMs = Number(raw.startedAtMs)
      const deadlineMs = Number(raw.deadlineMs)
      const base = raw.baseline as unknown as BaselineOutput
      const ver = raw.verify as unknown as VerifyOutput
      const after = raw.mutateAgain as unknown as MutateAgainOutput

      const finish = (partial: Omit<FileResult, 'file' | 'fileKey' | 'startedAt' | 'finishedAt' | 'durationMs'>): FileResult => {
        const nowMs = Date.now()
        return {
          file,
          fileKey,
          startedAt,
          finishedAt: new Date(nowMs).toISOString(),
          durationMs: Math.max(0, nowMs - startedAtMs),
          ...partial,
        }
      }

      logRunEvent(runLogPath, { kind: 'step_start', file, fileKey, step: 'gate' })

      if (base.alreadyStrong && base.report) {
        const result = finish({
          status: 'ALREADY_STRONG',
          baselineScore: base.report.score,
          finalScore: base.report.score,
          survivors: [],
        })
        logRunEvent(runLogPath, { kind: 'step_end', file, fileKey, step: 'gate', status: 'ALREADY_STRONG' })
        return result as unknown as JsonValue
      }

      if (base.timedOut || ver.timedOut || after.timedOut || isTimedOut(deadlineMs)) {
        await ops.restoreTarget()
        const result = finish({
          status: 'TIMED_OUT',
          baselineScore: base.report?.score,
          finalScore: after.report?.score,
          survivors: after.report?.survivors ?? base.report?.survivors ?? [],
          error: 'Exceeded per-file timeout limit',
        })
        logRunEvent(runLogPath, { kind: 'step_end', file, fileKey, step: 'gate', status: 'TIMED_OUT' })
        return result as unknown as JsonValue
      }

      const baselineScore = base.report?.score ?? 0
      if (ver.passed && after.report && after.report.score > baselineScore) {
        const branch = await ops.commitImprovement({
          fileKey,
          testFile,
          message: `test(${fileKey}): raise mutation score from ${baselineScore}% to ${after.report.score}%`,
        })
        const result = finish({
          status: 'IMPROVED',
          baselineScore,
          finalScore: after.report.score,
          branch,
          survivors: after.report.survivors,
        })
        logRunEvent(runLogPath, { kind: 'step_end', file, fileKey, step: 'gate', status: 'IMPROVED' })
        return result as unknown as JsonValue
      }

      await ops.restoreTarget()
      const result = finish({
        status: 'UNRESOLVED',
        baselineScore: base.report?.score,
        finalScore: after.report?.score ?? base.report?.score,
        survivors: after.report?.survivors ?? base.report?.survivors ?? [],
        ...(ver.error ? { error: ver.error } : after.error ? { error: after.error } : {}),
      })
      logRunEvent(runLogPath, { kind: 'step_end', file, fileKey, step: 'gate', status: 'UNRESOLVED' })
      return result as unknown as JsonValue
    },
  })

  return [baseline, writer, verify, mutateAgain, gate]
}

export function checkpointSaverForFile(
  checkpointFile: string,
  runLogPath: string,
  file: string,
  fileKey: string,
) {
  return (event: { kind: string; workflowRunId?: string; checkpoint?: CheckpointEnvelope['checkpoint'] }) => {
    if (event.kind !== 'workflow.checkpointed' || !event.checkpoint) return
    atomicWriteJson(checkpointFile, {
      workflowRunId: event.workflowRunId ?? '',
      checkpoint: event.checkpoint,
    })
    logRunEvent(runLogPath, {
      kind: 'workflow_checkpointed',
      file,
      fileKey,
      status: event.checkpoint.phase,
      detail: {
        superstep: event.checkpoint.superstep,
        next: event.checkpoint.nextNodeIds,
      },
    })
  }
}

export function createWorkflowRunner(
  ops: TargetOps,
  checkpointFile: string,
  runLogPath: string,
  file: string,
  fileKey: string,
) {
  const tools = new ToolRegistry()
  for (const def of createWorkflowTools(ops, runLogPath)) {
    tools.register(def)
  }
  const runtime = new OmegaRuntime({
    tools,
    providers: new ProviderRegistry(),
  })
  return new AgentWorkflowRunner({
    runtime,
    agents: [],
    onEvent: checkpointSaverForFile(checkpointFile, runLogPath, file, fileKey) as never,
  })
}

export async function runFileWorkflow(options: {
  file: string
  config: GauntletConfig
  ops: TargetOps
  runLogPath?: string
  recordResult?: boolean
}): Promise<FileResult> {
  const file = normalizeRelPath(options.file)
  const fileKey = toFileKey(file)
  const testFile = toTestFile(file)
  const runLogPath = options.runLogPath ?? runLogPathFor(options.config.runsDir)
  const checkpointFile = checkpointPathFor(options.config.stateDir, fileKey)
  const recordResult = options.recordResult ?? true

  const existing = existsSync(checkpointFile)
    ? readJsonIfExists<CheckpointEnvelope>(checkpointFile)
    : undefined

  const shouldResume =
    existing !== undefined &&
    existing.checkpoint.phase !== 'finished' &&
    existing.checkpoint.state?.input?.file === file

  const nowMs = Date.now()
  const input: WorkflowInput = shouldResume
    ? existing.checkpoint.state.input
    : {
        file,
        fileKey,
        testFile,
        startedAtMs: nowMs,
        startedAt: new Date(nowMs).toISOString(),
        deadlineMs: nowMs + options.config.fileTimeoutMs,
        verifyRuns: options.config.verifyRuns,
      }

  const workflow = buildGauntletWorkflow()
  const runner = createWorkflowRunner(options.ops, checkpointFile, runLogPath, file, fileKey)

  logRunEvent(runLogPath, {
    kind: shouldResume ? 'run_resume' : 'file_start',
    file,
    fileKey,
  })

  const run = shouldResume
    ? await runner.resume(workflow, { input: input as never }, { checkpoint: existing.checkpoint as never })
    : await runner.run(workflow, { input: input as never })

  let result: FileResult
  if (run.status === 'succeeded' && run.output && typeof run.output === 'object') {
    result = run.output as unknown as FileResult
  } else {
    const finishMs = Date.now()
    const errorMessage =
      run.output && typeof run.output === 'object' && 'error' in run.output
        ? String((run.output as { error?: unknown }).error)
        : `Workflow ended with status ${run.status}`
    result = {
      file,
      fileKey,
      status: isTimedOut(input.deadlineMs, finishMs) ? 'TIMED_OUT' : 'ERROR',
      survivors: [],
      error: errorMessage,
      startedAt: input.startedAt,
      finishedAt: new Date(finishMs).toISOString(),
      durationMs: Math.max(0, finishMs - input.startedAtMs),
    }
  }

  if (recordResult) {
    appendJsonLine(options.config.resultsPath, result)
  }

  logRunEvent(runLogPath, {
    kind: 'file_end',
    file,
    fileKey,
    status: result.status,
    detail: {
      baselineScore: result.baselineScore,
      finalScore: result.finalScore,
    },
  })

  return result
}
