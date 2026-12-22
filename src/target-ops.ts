import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CommandSubagentRunner,
  LocalSandbox,
  createShellSubagentProfile,
} from '@future-agi/omega-core'
import type { GauntletConfig } from './config.ts'
import { parseMutationReport } from './parser.ts'
import type { MutationReport, Survivor } from './types.ts'

export interface CommandResult {
  exitCode: number
  stdout: string
  stderr: string
}

export interface TargetOps {
  runStryker(file: string): Promise<MutationReport>
  runWriter(params: {
    file: string
    testFile: string
    survivors: Survivor[]
    timeoutMs: number
  }): Promise<{ status: string; exitCode: number; summary: string; stdout: string; stderr: string }>
  getChangedOutsideTests(): Promise<string[]>
  runTestRepeated(testFile: string, runs: number): Promise<{ passed: boolean; failedRun?: number; output: string }>
  commitImprovement(params: { fileKey: string; testFile: string; message: string }): Promise<string>
  restoreTarget(): Promise<void>
}

export function buildWriterPrompt(params: {
  file: string
  testFile: string
  survivors: Survivor[]
}): string {
  const survivorLines = params.survivors.map(
    (s) =>
      `- id=${s.id} line=${s.line} mutator=${s.mutator} original=${JSON.stringify(s.original)} replacement=${JSON.stringify(s.replacement)}`,
  )
  return [
    `Kill the surviving Stryker mutants in ${params.file}.`,
    `Edit ONLY ${params.testFile} (under tests/). NEVER edit src/ or any other file.`,
    `Surviving mutants:`,
    ...survivorLines,
    `After editing ${params.testFile}, run \`pnpm vitest run ${params.testFile}\` to confirm all tests pass, then stop.`,
  ].join('\n')
}

const IGNORED_PREFIXES = ['.stryker-tmp/', 'reports/', 'node_modules/', '.gauntlet/']

export function parseChangedFilesOutsideTests(porcelainOutput: string): string[] {
  const violations: string[] = []
  for (const rawLine of porcelainOutput.split(/\r?\n/)) {
    if (!rawLine.trim()) continue
    const payload = rawLine.slice(3)
    const paths = payload.includes(' -> ') ? payload.split(' -> ') : [payload]
    for (const rawPath of paths) {
      const cleaned = rawPath.trim().replace(/^"|"$/g, '').replace(/\\/g, '/')
      if (cleaned.startsWith('tests/')) continue
      if (IGNORED_PREFIXES.some((p) => cleaned.startsWith(p))) continue
      violations.push(cleaned)
    }
  }
  return violations
}

function execCommand(
  command: string,
  args: string[],
  cwd: string,
  options: { shell?: boolean } = {},
): CommandResult {
  const res = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    shell: options.shell ?? false,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  })
  return {
    exitCode: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  }
}

function execPnpm(args: string[], cwd: string): CommandResult {
  return execCommand('pnpm', args, cwd, { shell: process.platform === 'win32' })
}

export function createTargetOps(config: GauntletConfig): TargetOps {
  const targetRepo = config.targetRepo
  const mutationJsonPath = join(targetRepo, 'reports', 'mutation', 'mutation.json')

  function assertGitRepo(): void {
    const check = execCommand('git', ['-C', targetRepo, 'rev-parse', '--is-inside-work-tree'], targetRepo)
    if (check.exitCode !== 0 || check.stdout.trim() !== 'true') {
      throw new Error(
        `Target repo "${targetRepo}" is not a git repository. Initialize git (or set TARGET_REPO to a git clone) before running Gauntlet.`,
      )
    }
  }

  return {
    async runStryker(file: string): Promise<MutationReport> {
      const res = execPnpm(
        ['exec', 'stryker', 'run', '--mutate', file, '--reporters', 'json'],
        targetRepo,
      )
      if (res.exitCode !== 0) {
        throw new Error(
          `Stryker failed for ${file} (exit ${res.exitCode}): ${res.stderr.trim() || res.stdout.trim().slice(-500)}`,
        )
      }
      const raw = JSON.parse(readFileSync(mutationJsonPath, 'utf8')) as unknown
      return parseMutationReport(raw, file)
    },

       async runWriter({ file, testFile, survivors, timeoutMs }) {
      const prompt = buildWriterPrompt({ file, testFile, survivors })
      const promptDir = join(targetRepo, '.gauntlet')
      mkdirSync(promptDir, { recursive: true })
      writeFileSync(join(promptDir, 'writer-prompt.md'), prompt, 'utf8')
            const promptPath = join(promptDir, 'writer-prompt.md')
      const shortPrompt = `@${promptPath}`
      const args = [
        '-C',
        targetRepo,
        '--build-base-model',
        config.writerModel,
        '--prompt',
        shortPrompt,
      ]
      if (config.writerProviderProfile) {
        args.push('--build-provider-profile', config.writerProviderProfile)
      }
      const profile = createShellSubagentProfile({
        id: 'gauntlet-writer',
        name: 'Tirion test writer',
        command: config.tirionBin,
        args,
        timeoutMs: Math.max(1_000, timeoutMs),
      })
      const sandbox = new LocalSandbox({
        mode: 'local',
        root: targetRepo,
        inheritEnv: true,
      })
      const result = await new CommandSubagentRunner().run({
        task: prompt,
        stdin: '',
        profile,
        sandbox,
        timeoutMs: Math.max(1_000, timeoutMs),
      })
      return {
        status: result.status,
        exitCode: result.exitCode,
        summary: result.summary,
        stdout: result.stdout,
        stderr: result.stderr,
      }
    },

    async getChangedOutsideTests(): Promise<string[]> {
      assertGitRepo()
      const res = execCommand('git', ['-C', targetRepo, 'status', '--porcelain', '--untracked-files=all'], targetRepo)
      if (res.exitCode !== 0) {
        throw new Error(`git status failed: ${res.stderr.trim() || res.stdout.trim()}`)
      }
      return parseChangedFilesOutsideTests(res.stdout)
    },

    async runTestRepeated(testFile: string, runs: number) {
      let lastOutput = ''
      for (let i = 1; i <= runs; i++) {
        const res = execPnpm(['vitest', 'run', testFile], targetRepo)
        lastOutput = `${res.stdout}\n${res.stderr}`.trim()
        if (res.exitCode !== 0) {
          return { passed: false, failedRun: i, output: lastOutput }
        }
      }
      return { passed: true, output: lastOutput }
    },

    async commitImprovement({ fileKey, testFile, message }): Promise<string> {
      assertGitRepo()
      const branch = `gauntlet/${fileKey}`
      const checkout = execCommand('git', ['-C', targetRepo, 'checkout', '-B', branch,'main'], targetRepo)
      if (checkout.exitCode !== 0) {
        throw new Error(`git checkout -B ${branch} failed: ${checkout.stderr.trim() || checkout.stdout.trim()}`)
      }
      const add = execCommand('git', ['-C', targetRepo, 'add', '--', testFile], targetRepo)
      if (add.exitCode !== 0) {
        throw new Error(`git add failed: ${add.stderr.trim() || add.stdout.trim()}`)
      }
      const commit = execCommand('git', ['-C', targetRepo, 'commit', '-m', message], targetRepo)
      if (commit.exitCode !== 0) {
        throw new Error(`git commit failed: ${commit.stderr.trim() || commit.stdout.trim()}`)
      }
            execCommand('git', ['-C', targetRepo, 'checkout', 'main'], targetRepo)
      return branch
    },

    async restoreTarget(): Promise<void> {
      assertGitRepo()
      execCommand('git', ['-C', targetRepo, 'checkout', '--', 'tests/'], targetRepo)
      execCommand('git', ['-C', targetRepo, 'clean', '-fd', '--', 'tests/'], targetRepo)
    },
  }
}
