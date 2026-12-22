import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendJsonLine, atomicWriteJson, readJsonIfExists, readJsonLines, todayDate } from '../src/io.ts'

describe('io', () => {
  const dirs: string[] = []
  const makeDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'gauntlet-io-'))
    dirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('atomically writes JSON without leaving .tmp files', () => {
    const dir = makeDir()
    const file = join(dir, 'nested', 'checkpoint.json')
    atomicWriteJson(file, { ok: true, step: 2 })
    expect(existsSync(`${file}.tmp`)).toBe(false)
    expect(readJsonIfExists<{ ok: boolean; step: number }>(file)).toEqual({ ok: true, step: 2 })
    expect(readJsonIfExists(join(dir, 'missing.json'))).toBeUndefined()
  })

  it('appends and reads JSON lines safely', () => {
    const dir = makeDir()
    const file = join(dir, 'logs', 'events.jsonl')
    expect(readJsonLines(file)).toEqual([])
    appendJsonLine(file, { a: 1 })
    appendJsonLine(file, { b: 2 })
    expect(readJsonLines(file)).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('formats today date as YYYY-MM-DD', () => {
    expect(todayDate(new Date('2026-12-20T15:30:00.000Z'))).toBe('2026-12-20')
  })
})
