import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'

export function ensureParentDir(filePath: string): void {
  const dir = dirname(filePath)
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
}

export function atomicWriteJson(filePath: string, value: unknown): void {
  ensureParentDir(filePath)
  const tmpPath = `${filePath}.tmp`
  writeFileSync(tmpPath, JSON.stringify(value, null, 2), 'utf8')
  renameSync(tmpPath, filePath)
}

export function readJsonIfExists<T>(filePath: string): T | undefined {
  if (!existsSync(filePath)) return undefined
  return JSON.parse(readFileSync(filePath, 'utf8')) as T
}

export function appendJsonLine(filePath: string, value: unknown): void {
  ensureParentDir(filePath)
  appendFileSync(filePath, `${JSON.stringify(value)}\n`, 'utf8')
}

export function readJsonLines<T>(filePath: string): T[] {
  if (!existsSync(filePath)) return []
  const text = readFileSync(filePath, 'utf8')
  const items: T[] = []
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    items.push(JSON.parse(trimmed) as T)
  }
  return items
}

export function todayDate(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10)
}
