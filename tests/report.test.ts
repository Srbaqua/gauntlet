import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendJsonLine } from '../src/io.ts'
import { generateReportFile, improvedSentence, renderReport } from '../src/report.ts'
import type { FileResult, RunEvent } from '../src/types.ts'

describe('report', () => {
  const dirs: string[] = []
  const makeDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'gauntlet-report-'))
    dirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('uses the exact required sentence for improved files', () => {
    expect(improvedSentence(72.5, 95)).toBe(
      'Tests passed 3 repeated runs and the mutation score rose from 72.5% to 95% on the configured mutant set. Human review required.',
    )
  })

  it('renders Improved, Unresolved, Skipped, and Run Events sections', () => {
    const results: FileResult[] = [
      {
        file: 'src/number/clamp.ts',
        fileKey: 'src-number-clamp',
        status: 'IMPROVED',
        baselineScore: 80,
        finalScore: 100,
        branch: 'gauntlet/src-number-clamp',
        survivors: [],
        startedAt: '2026-12-20T00:00:00.000Z',
        finishedAt: '2026-12-20T00:01:00.000Z',
        durationMs: 60000,
      },
      {
        file: 'src/string/camel.ts',
        fileKey: 'src-string-camel',
        status: 'UNRESOLVED',
        baselineScore: 60,
        finalScore: 60,
        survivors: [
          {
            id: '7',
            line: 18,
            mutator: 'Regex',
            original: '/foo/',
            replacement: '/bar/',
          },
        ],
        error: 'No score improvement',
        startedAt: '2026-12-20T00:01:00.000Z',
        finishedAt: '2026-12-20T00:02:00.000Z',
        durationMs: 60000,
      },
      {
        file: 'src/number/min.ts',
        fileKey: 'src-number-min',
        status: 'ALREADY_STRONG',
        baselineScore: 100,
        finalScore: 100,
        survivors: [],
        startedAt: '2026-12-20T00:02:00.000Z',
        finishedAt: '2026-12-20T00:02:10.000Z',
        durationMs: 10000,
      },
    ]

    const events: RunEvent[] = [
      { timestamp: '2026-12-20T00:00:00.000Z', kind: 'run_start' },
      { timestamp: '2026-12-20T00:00:01.000Z', kind: 'step_start', file: 'src/number/clamp.ts', step: 'baseline' },
      { timestamp: '2026-12-20T00:01:30.000Z', kind: 'run_resume', file: 'src/string/camel.ts' },
      { timestamp: '2026-12-20T00:03:00.000Z', kind: 'run_stop', reason: 'queue_empty' },
    ]

    const md = renderReport('2026-12-20', results, events)
    expect(md).toContain('# Gauntlet Report — 2026-12-20')
    expect(md).toContain('## Improved')
    expect(md).toContain(
      'Tests passed 3 repeated runs and the mutation score rose from 80% to 100% on the configured mutant set. Human review required.',
    )
    expect(md).toContain('Branch: `gauntlet/src-number-clamp`')
    expect(md).toContain('## Unresolved')
    expect(md).toContain('`src/string/camel.ts` (UNRESOLVED)')
    expect(md).toContain('[7] line 18 (Regex): `/foo/` -> `/bar/`')
    expect(md).toContain('## Skipped')
    expect(md).toContain('`src/number/min.ts` (ALREADY_STRONG, score: 100%)')
    expect(md).toContain('## Run Events')
    expect(md).toContain('`run_start`')
    expect(md).toContain('`run_resume`')
    expect(md).toContain('`run_stop`')
    expect(md).not.toContain('`step_start`')
  })

  it('writes a valid empty report from JSONL files', () => {
    const dir = makeDir()
    const resultsPath = join(dir, 'state', 'results.jsonl')
    const runLogPath = join(dir, 'runs', 'night-2026-12-20.jsonl')
    const outputPath = join(dir, 'reports', '2026-12-20.md')

    appendJsonLine(runLogPath, {
      timestamp: '2026-12-20T00:00:00.000Z',
      kind: 'run_start',
      status: 'ok',
    })

    const md = generateReportFile({
      date: '2026-12-20',
      resultsPath,
      runLogPath,
      outputPath,
    })

    expect(readFileSync(outputPath, 'utf8')).toBe(md)
    expect(md).toContain('_None._')
    expect(md).toContain('0 improved, 0 unresolved, 0 skipped (0 total).')
  })
})
