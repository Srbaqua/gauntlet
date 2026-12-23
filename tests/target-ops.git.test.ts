import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execSync, spawnSync } from 'node:child_process'
import { parseChangedFilesOutsideTests } from '../src/target-ops.ts'

function initRepo(root: string) {
  execSync('git init', { cwd: root })
  writeFileSync(join(root, 'README.md'), '# temp')
  execSync('git add .', { cwd: root })
  execSync('git commit -m "init"', { cwd: root })
}

describe('target-ops git integration', () => {
  let dir: string
  let prevCwd: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gauntlet-target-ops-'))
    prevCwd = process.cwd()
    process.chdir(dir)
    initRepo(dir)
  })

  afterEach(() => {
    process.chdir(prevCwd)
    rmSync(dir, { recursive: true, force: true })
  })

  it('parseChangedFilesOutsideTests works for mixed output', () => {
    const out = [
      ' M src/x.ts',
      '?? tests/ok.test.ts',
      ' D tests/good.test.ts',
      '?? .env',
      ' M tests/a.test.ts',
      ' M src/other.ts',
    ].join('\n')
    expect(parseChangedFilesOutsideTests(out)).toEqual([
      'src/x.ts', 'src/other.ts', '.env']
    )
  })

  it('getChangedOutsideTests returns [] when clean', async () => {
    expect(await getChangedOutsideTests(dir)).toEqual([])
  })

  it('getChangedOutsideTests spots src/ changes', async () => {
    writeFileSync(join(dir, 'src.ts'), 'x')
    execSync('git add src.ts', { cwd: dir })
    execSync('git commit -m "add src"', { cwd: dir })
    writeFileSync(join(dir, 'src.ts'), 'y') // dirty
    const result = await getChangedOutsideTests(dir)
    expect(result).toContain('src.ts')
  })

  it('commitImprovement and restoreTarget (success and error)', async () => {
    const testFileKey = 'src-test'
    writeFileSync(join(dir, 'work.txt'), 'hi')
    execSync('git add work.txt', { cwd: dir })
    execSync('git commit -m "add work"', { cwd: dir })
    writeFileSync(join(dir, 'work.txt'), 'bye')
    const branch = await commitImprovement({ fileKey: testFileKey, testFile: 'work.txt', message: 'update', repoRoot: dir })
    expect(branch).toMatch(/gauntlet\/src-test/)
    expect(execSync('git branch', { cwd: dir }).toString()).toContain(`gauntlet/${testFileKey}`)
    // Now break HEAD
    writeFileSync(join(dir, 'bad.txt'), 'BAD')
    execSync('git add bad.txt', { cwd: dir })
    execSync('git commit -m "break"', { cwd: dir })
    execSync('git checkout main', { cwd: dir })
    execSync('git branch -D gauntlet/src-test', { cwd: dir }) // Remove improvement branch
    await expect(restoreTarget({ repoRoot: dir })).rejects.toThrow()
  })

  it('runTestRepeated passes and fails correctly', async () => {
    const testFile = join(dir, 'tiny.test.ts')
    writeFileSync(testFile, 'import { it, expect } from "vitest"\nit("pass", () => expect(1).toBe(1))')
    const result = await runTestRepeated({ testFile, runs: 2, repoRoot: dir })
    expect(result.passed).toBe(true)
    writeFileSync(testFile, 'import { it, expect } from "vitest"\nit("fail", () => expect(1).toBe(2))')
    const failResult = await runTestRepeated({ testFile, runs: 2, repoRoot: dir })
    expect(failResult.passed).toBe(false)
  })
})
