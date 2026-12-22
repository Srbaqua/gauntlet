import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { readJsonLines } from './io.ts'
import { normalizeRelPath } from './parser.ts'
import { FileResultSchema, type FileResult } from './types.ts'

export function toFileKey(relPath: string): string {
  const normalized = normalizeRelPath(relPath)
  const withoutExt = normalized.replace(/\.[^/.]+$/, '')
  return withoutExt.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

export function toTestFile(relPath: string): string {
  const normalized = normalizeRelPath(relPath)
  if (!normalized.startsWith('src/') || !normalized.endsWith('.ts')) {
    throw new Error(`Expected a src/**/*.ts path, got "${relPath}"`)
  }
  return normalized.replace(/^src\//, 'tests/').replace(/\.ts$/, '.test.ts')
}

export function isCandidateFile(relPath: string): boolean {
  const normalized = normalizeRelPath(relPath)
  if (!normalized.startsWith('src/') || !normalized.endsWith('.ts')) return false
  if (normalized.endsWith('.d.ts')) return false
  if (normalized.endsWith('.test.ts') || normalized.endsWith('.spec.ts')) return false

  const name = basename(normalized)
  if (name === 'index.ts' || name === 'mod.ts') return false
  if (name === 'types.ts' || name === 'type.ts') return false
  if (name.endsWith('.types.ts') || name.endsWith('.type.ts')) return false
  return true
}

function walkTsFiles(rootDir: string, currentDir: string, out: string[]): void {
  for (const entry of readdirSync(currentDir)) {
    const full = join(currentDir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      walkTsFiles(rootDir, full, out)
    } else if (st.isFile() && entry.endsWith('.ts')) {
      out.push(normalizeRelPath(relative(rootDir, full)))
    }
  }
}

export function listCandidateFiles(targetRepo: string): string[] {
  const srcDir = join(targetRepo, 'src')
  if (!existsSync(srcDir)) return []
  const files: string[] = []
  walkTsFiles(targetRepo, srcDir, files)
  return files.filter(isCandidateFile).sort((a, b) => a.localeCompare(b))
}

export function readResults(resultsPath: string): FileResult[] {
  const rawLines = readJsonLines<unknown>(resultsPath)
  return rawLines.map((line) => FileResultSchema.parse(line))
}

export function readFinishedFileSet(resultsPath: string): Set<string> {
  const finished = new Set<string>()
  for (const item of readResults(resultsPath)) {
    finished.add(normalizeRelPath(item.file))
  }
  return finished
}

export interface QueueSelection {
  candidates: string[]
  skipped: string[]
  pending: string[]
}

export function selectQueue(targetRepo: string, resultsPath: string): QueueSelection {
  const candidates = listCandidateFiles(targetRepo)
  const finished = readFinishedFileSet(resultsPath)
  const skipped: string[] = []
  const pending: string[] = []

  for (const file of candidates) {
    if (finished.has(file)) {
      skipped.push(file)
    } else {
      pending.push(file)
    }
  }

  return { candidates, skipped, pending }
}
