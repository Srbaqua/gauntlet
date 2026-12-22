import { describe, expect, it } from 'vitest'
import { extractSourceSlice, normalizeRelPath, parseMutationReport, roundScore } from '../src/parser.ts'

describe('parser', () => {
  it('normalizes relative paths', () => {
    expect(normalizeRelPath('.\\src\\number\\clamp.ts')).toBe('src/number/clamp.ts')
    expect(normalizeRelPath('./src/a/b.ts')).toBe('src/a/b.ts')
  })

  it('rounds scores to 2 decimal places', () => {
    expect(roundScore(66.66666)).toBe(66.67)
    expect(roundScore(100)).toBe(100)
  })

  it('extracts single-line and multi-line source slices including CRLF', () => {
    const src = 'line1\r\nconst x = a > b ? a : b\r\nline3\r\nline4'
    expect(
      extractSourceSlice(src, {
        start: { line: 2, column: 11 },
        end: { line: 2, column: 16 },
      }),
    ).toBe('a > b')

    expect(
      extractSourceSlice(src, {
        start: { line: 2, column: 19 },
        end: { line: 4, column: 5 },
      }),
    ).toBe('a : b\nline3\nline')

    expect(
      extractSourceSlice(src, {
        start: { line: 99, column: 1 },
        end: { line: 99, column: 5 },
      }),
    ).toBe('')
  })

  it('parses a Stryker JSON report into score and survivors', () => {
    const source = [
      'export function clamp(n: number, min: number, max: number) {',
      '  if (min > max) throw new Error("bad")',
      '  return n > max ? max : n < min ? min : n',
      '}',
    ].join('\n')

    const raw = {
      schemaVersion: '2',
      files: {
        'src\\number\\clamp.ts': {
          language: 'typescript',
          source,
          mutants: [
            {
              id: '1',
              mutatorName: 'ConditionalExpression',
              replacement: 'false',
              status: 'Killed',
              location: { start: { line: 2, column: 7 }, end: { line: 2, column: 16 } },
            },
            {
              id: '2',
              mutatorName: 'EqualityOperator',
              replacement: '>=',
              status: 'Survived',
              location: { start: { line: 2, column: 11 }, end: { line: 2, column: 12 } },
            },
            {
              id: '3',
              mutatorName: 'EqualityOperator',
              replacement: '>=',
              status: 'Timeout',
              location: { start: { line: 3, column: 12 }, end: { line: 3, column: 13 } },
            },
            {
              id: '4',
              mutatorName: 'ConditionalExpression',
              replacement: 'true',
              status: 'NoCoverage',
              location: { start: { line: 3, column: 26 }, end: { line: 3, column: 33 } },
            },
            {
              id: '5',
              mutatorName: 'BlockStatement',
              replacement: '{}',
              status: 'Ignored',
              location: { start: { line: 1, column: 60 }, end: { line: 4, column: 2 } },
            },
          ],
        },
      },
    }

    const result = parseMutationReport(raw, 'src/number/clamp.ts')
    expect(result.file).toBe('src/number/clamp.ts')
    expect(result.totalMutants).toBe(4)
    expect(result.killed).toBe(1)
    expect(result.timeout).toBe(1)
    expect(result.survived).toBe(1)
    expect(result.noCoverage).toBe(1)
    expect(result.score).toBe(50)
    expect(result.survivors).toEqual([
      {
        id: '2',
        line: 2,
        mutator: 'EqualityOperator',
        original: '>',
        replacement: '>=',
      },
      {
        id: '4',
        line: 3,
        mutator: 'ConditionalExpression',
        original: 'n < min',
        replacement: 'true',
      },
    ])
  })

  it('returns 100% score when file has no scorable mutants', () => {
    const raw = {
      files: {
        'src/empty.ts': {
          source: 'export const x = 1',
          mutants: [],
        },
      },
    }
    const result = parseMutationReport(raw, 'src/empty.ts')
    expect(result.score).toBe(100)
    expect(result.totalMutants).toBe(0)
    expect(result.survivors).toEqual([])
  })

  it('throws when target file is missing from report', () => {
    const raw = {
      files: {
        'src/other.ts': {
          source: '',
          mutants: [],
        },
      },
    }
    expect(() => parseMutationReport(raw, 'src/number/clamp.ts')).toThrow(
      /not found in Stryker mutation report/,
    )
  })

  it('throws on invalid Stryker report schema', () => {
    expect(() => parseMutationReport({ bad: true }, 'src/a.ts')).toThrow()
  })
})
