import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendJsonLine } from '../src/io.ts'
import { isCandidateFile, listCandidateFiles, selectQueue, toFileKey, toTestFile } from '../src/queue.ts'

describe('queue', () => {
  const dirs: string[] = []
  const makeDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'gauntlet-queue-'))
    dirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('converts paths to fileKey and matching testFile', () => {
    expect(toFileKey('src/number/clamp.ts')).toBe('src-number-clamp')
    expect(toFileKey('src\\string\\camel.ts')).toBe('src-string-camel')
    expect(toTestFile('src/number/clamp.ts')).toBe('tests/number/clamp.test.ts')
    expect(() => toTestFile('lib/clamp.ts')).toThrow(/Expected a src/)
  })

  it('filters out index, mod, declaration, test, and type files', () => {
    expect(isCandidateFile('src/number/clamp.ts')).toBe(true)
    expect(isCandidateFile('src/index.ts')).toBe(false)
    expect(isCandidateFile('src/number/index.ts')).toBe(false)
    expect(isCandidateFile('src/mod.ts')).toBe(false)
    expect(isCandidateFile('src/types.ts')).toBe(false)
    expect(isCandidateFile('src/foo/type.ts')).toBe(false)
    expect(isCandidateFile('src/foo/bar.types.ts')).toBe(false)
    expect(isCandidateFile('src/foo/bar.type.ts')).toBe(false)
    expect(isCandidateFile('src/foo/bar.d.ts')).toBe(false)
    expect(isCandidateFile('src/foo/bar.test.ts')).toBe(false)
    expect(isCandidateFile('src/foo/bar.spec.ts')).toBe(false)
    expect(isCandidateFile('tests/number/clamp.test.ts')).toBe(false)
    expect(isCandidateFile('src/number/clamp.js')).toBe(false)
  })

  it('lists sorted candidate files and returns empty array when src/ is missing', () => {
    const empty = makeDir()
    expect(listCandidateFiles(empty)).toEqual([])

    const repo = makeDir()
    mkdirSync(join(repo, 'src', 'number'), { recursive: true })
    mkdirSync(join(repo, 'src', 'array'), { recursive: true })
    writeFileSync(join(repo, 'src', 'mod.ts'), '')
    writeFileSync(join(repo, 'src', 'types.ts'), '')
    writeFileSync(join(repo, 'src', 'number', 'clamp.ts'), '')
    writeFileSync(join(repo, 'src', 'number', 'index.ts'), '')
    writeFileSync(join(repo, 'src', 'array', 'boil.ts'), '')
    writeFileSync(join(repo, 'src', 'array', 'boil.types.ts'), '')
    writeFileSync(join(repo, 'src', 'array', 'boil.d.ts'), '')

    expect(listCandidateFiles(repo)).toEqual([
      'src/array/boil.ts',
      'src/number/clamp.ts',
    ])
  })

  it('skips files already recorded in state/results.jsonl', () => {
    const repo = makeDir()
    const resultsPath = join(repo, 'state', 'results.jsonl')
    mkdirSync(join(repo, 'src', 'number'), { recursive: true })
    writeFileSync(join(repo, 'src', 'number', 'clamp.ts'), '')
    writeFileSync(join(repo, 'src', 'number', 'sum.ts'), '')
    writeFileSync(join(repo, 'src', 'number', 'min.ts'), '')

    appendJsonLine(resultsPath, {
      file: 'src/number/clamp.ts',
      fileKey: 'src-number-clamp',
      status: 'ALREADY_STRONG',
      baselineScore: 100,
      finalScore: 100,
      survivors: [],
      startedAt: '2026-12-20T00:00:00.000Z',
      finishedAt: '2026-12-20T00:00:05.000Z',
      durationMs: 5000,
    })

    const selection = selectQueue(repo, resultsPath)
    expect(selection.candidates).toEqual([
      'src/number/clamp.ts',
      'src/number/min.ts',
      'src/number/sum.ts',
    ])
    expect(selection.skipped).toEqual(['src/number/clamp.ts'])
    expect(selection.pending).toEqual(['src/number/min.ts', 'src/number/sum.ts'])
  })
})
