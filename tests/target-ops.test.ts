import { describe, expect, it } from 'vitest'
import { buildWriterPrompt, parseChangedFilesOutsideTests } from '../src/target-ops.ts'

describe('target-ops helpers', () => {
  it('builds a clear writer prompt listing survivors', () => {
    const prompt = buildWriterPrompt({
      file: 'src/number/clamp.ts',
      testFile: 'tests/number/clamp.test.ts',
      survivors: [
        {
          id: '12',
          line: 26,
          mutator: 'EqualityOperator',
          original: '>',
          replacement: '>=',
        },
      ],
    })
    expect(prompt).toContain('Edit ONLY tests/number/clamp.test.ts')
    expect(prompt).toContain('NEVER edit src/')
    expect(prompt).toContain('id=12 line=26 mutator=EqualityOperator')
    expect(prompt).toContain('pnpm vitest run tests/number/clamp.test.ts')
  })

  it('flags any git status path outside tests/', () => {
    const status = [
      ' M tests/number/clamp.test.ts',
      '?? tests/number/extra.test.ts',
      ' M src/number/clamp.ts',
      'R  tests/old.test.ts -> src/moved.ts',
      '?? "package.json"',
    ].join('\n')
    expect(parseChangedFilesOutsideTests(status)).toEqual([
      'src/number/clamp.ts',
      'src/moved.ts',
      'package.json',
    ])
    expect(parseChangedFilesOutsideTests(' M tests/a.test.ts\n')).toEqual([])
  })
})
