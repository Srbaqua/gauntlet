import { writeFileSync } from 'node:fs'
import { ensureParentDir, readJsonLines } from './io.ts'
import { FileResultSchema, RunEventSchema, type FileResult, type RunEvent } from './types.ts'

export function formatScore(score: number | undefined): string {
  if (score === undefined) return 'N/A'
  return `${score}%`
}

export function improvedSentence(baselineScore: number, finalScore: number): string {
  return `Tests passed 3 repeated runs and the mutation score rose from ${baselineScore}% to ${finalScore}% on the configured mutant set. Human review required.`
}

export function renderReport(
  date: string,
  results: FileResult[],
  runEvents: RunEvent[],
): string {
  const improved = results.filter((r) => r.status === 'IMPROVED')
  const unresolved = results.filter(
    (r) => r.status === 'UNRESOLVED' || r.status === 'TIMED_OUT' || r.status === 'ERROR',
  )
  const skipped = results.filter(
    (r) => r.status === 'ALREADY_STRONG' || r.status === 'SKIPPED',
  )
  const lifecycleEvents = runEvents.filter(
    (e) => e.kind === 'run_start' || e.kind === 'run_stop' || e.kind === 'run_resume',
  )

  const lines: string[] = []
  lines.push(`# Gauntlet Report — ${date}`)
  lines.push('')
  lines.push(
    `Summary: ${improved.length} improved, ${unresolved.length} unresolved, ${skipped.length} skipped (${results.length} total).`,
  )
  lines.push('')

  lines.push('## Improved')
  lines.push('')
  if (improved.length === 0) {
    lines.push('_None._')
  } else {
    for (const r of improved) {
      const from = r.baselineScore ?? 0
      const to = r.finalScore ?? 0
      lines.push(`### \`${r.file}\``)
      lines.push('')
      lines.push(improvedSentence(from, to))
      if (r.branch) {
        lines.push(`Branch: \`${r.branch}\``)
      }
      lines.push('')
    }
  }
  lines.push('')

  lines.push('## Unresolved')
  lines.push('')
  if (unresolved.length === 0) {
    lines.push('_None._')
  } else {
    for (const r of unresolved) {
      lines.push(
        `### \`${r.file}\` (${r.status})`,
      )
      lines.push('')
      lines.push(
        `Score: ${formatScore(r.baselineScore)} -> ${formatScore(r.finalScore)}.`,
      )
      if (r.error) {
        lines.push(`Reason: ${r.error}`)
      }
      if (r.survivors.length > 0) {
        lines.push(`Remaining survivors (${r.survivors.length}):`)
        for (const s of r.survivors) {
          lines.push(
            `- [${s.id}] line ${s.line} (${s.mutator}): \`${s.original}\` -> \`${s.replacement}\``,
          )
        }
      }
      lines.push('')
    }
  }
  lines.push('')

  lines.push('## Skipped')
  lines.push('')
  if (skipped.length === 0) {
    lines.push('_None._')
  } else {
    for (const r of skipped) {
      lines.push(
        `- \`${r.file}\` (${r.status}, score: ${formatScore(r.baselineScore)})`,
      )
    }
  }
  lines.push('')

  lines.push('## Run Events')
  lines.push('')
  if (lifecycleEvents.length === 0) {
    lines.push('_None._')
  } else {
    for (const e of lifecycleEvents) {
      const extras: string[] = []
      if (e.file) extras.push(`file=\`${e.file}\``)
      if (e.reason) extras.push(`reason=${e.reason}`)
      if (e.status) extras.push(`status=${e.status}`)
      const suffix = extras.length > 0 ? ` — ${extras.join(', ')}` : ''
      lines.push(`- ${e.timestamp} \`${e.kind}\`${suffix}`)
    }
  }
  lines.push('')

  return lines.join('\n')
}

export function generateReportFile(options: {
  date: string
  resultsPath: string
  runLogPath: string
  outputPath: string
}): string {
  const results = readJsonLines<unknown>(options.resultsPath).map((entry) =>
    FileResultSchema.parse(entry),
  )
  const runEvents = readJsonLines<unknown>(options.runLogPath).map((entry) =>
    RunEventSchema.parse(entry),
  )
  const markdown = renderReport(options.date, results, runEvents)
  ensureParentDir(options.outputPath)
  writeFileSync(options.outputPath, markdown, 'utf8')
  return markdown
}
