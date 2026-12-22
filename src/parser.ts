import {
  MutationReportSchema,
  StrykerReportSchema,
  type MutationReport,
  type Survivor,
} from './types.ts'

export function normalizeRelPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '')
}

export function extractSourceSlice(
  source: string,
  location: {
    start: { line: number; column: number }
    end: { line: number; column: number }
  },
): string {
  const lines = source.split(/\r?\n/)
  const startLineIdx = location.start.line - 1
  const endLineIdx = location.end.line - 1

  if (startLineIdx < 0 || startLineIdx >= lines.length) {
    return ''
  }

  const startCol = Math.max(0, location.start.column - 1)
  if (startLineIdx === endLineIdx) {
    const line = lines[startLineIdx] ?? ''
    const endCol = Math.max(startCol, location.end.column - 1)
    return line.slice(startCol, endCol)
  }

  const parts: string[] = []
  parts.push((lines[startLineIdx] ?? '').slice(startCol))
  for (let i = startLineIdx + 1; i < Math.min(endLineIdx, lines.length); i++) {
    parts.push(lines[i] ?? '')
  }
  if (endLineIdx < lines.length) {
    const endCol = Math.max(0, location.end.column - 1)
    parts.push((lines[endLineIdx] ?? '').slice(0, endCol))
  }
  return parts.join('\n')
}

export function roundScore(value: number): number {
  return Math.round(value * 100) / 100
}

export function parseMutationReport(raw: unknown, targetFile: string): MutationReport {
  const report = StrykerReportSchema.parse(raw)
  const normalizedTarget = normalizeRelPath(targetFile)

  const entry = Object.entries(report.files).find(
    ([filePath]) => normalizeRelPath(filePath) === normalizedTarget,
  )

  if (!entry) {
    throw new Error(
      `Target file "${normalizedTarget}" not found in Stryker mutation report (found: ${Object.keys(report.files).join(', ') || 'none'})`,
    )
  }

  const [, fileReport] = entry
  let killed = 0
  let survived = 0
  let timeout = 0
  let noCoverage = 0
  const survivors: Survivor[] = []

  for (const mutant of fileReport.mutants) {
    switch (mutant.status) {
      case 'Killed':
        killed += 1
        break
      case 'Timeout':
        timeout += 1
        break
      case 'Survived':
        survived += 1
        survivors.push({
          id: mutant.id,
          line: mutant.location.start.line,
          mutator: mutant.mutatorName,
          original: extractSourceSlice(fileReport.source, mutant.location),
          replacement: mutant.replacement,
        })
        break
      case 'NoCoverage':
        noCoverage += 1
        survivors.push({
          id: mutant.id,
          line: mutant.location.start.line,
          mutator: mutant.mutatorName,
          original: extractSourceSlice(fileReport.source, mutant.location),
          replacement: mutant.replacement,
        })
        break
      default:
        // Ignored / CompileError / RuntimeError / Pending do not count as valid scored mutants
        break
    }
  }

  const totalMutants = killed + timeout + survived + noCoverage
  const score = totalMutants === 0 ? 100 : roundScore(((killed + timeout) / totalMutants) * 100)

  return MutationReportSchema.parse({
    file: normalizedTarget,
    score,
    totalMutants,
    killed,
    survived,
    timeout,
    noCoverage,
    survivors,
  })
}
