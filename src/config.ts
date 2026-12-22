import { join, resolve } from 'node:path'
import { z } from 'zod'

export const DEFAULT_TARGET_REPO = 'D:\\guantlet\\radashi'
export const DEFAULT_WRITER_MODEL = 'gpt-4.1'
export const DEFAULT_NIGHT_HOURS = 6.5
export const DEFAULT_FILE_TIMEOUT_MS = 15 * 60 * 1000
export const DEFAULT_VERIFY_RUNS = 3

const PositiveNumberFromEnv = z
  .string()
  .transform((v) => Number(v))
  .pipe(z.number().finite().positive())

const PositiveIntFromEnv = z
  .string()
  .transform((v) => Number(v))
  .pipe(z.number().int().positive())

export const ConfigSchema = z.object({
  targetRepo: z.string().min(1),
  gauntletRoot: z.string().min(1),
  stateDir: z.string().min(1),
  runsDir: z.string().min(1),
  reportsDir: z.string().min(1),
  resultsPath: z.string().min(1),
  writerModel: z.string().min(1),
  writerProviderProfile: z.string().optional(),
  tirionBin: z.string().min(1),
  nightHours: z.number().finite().positive(),
  fileTimeoutMs: z.number().int().positive(),
  verifyRuns: z.number().int().positive(),
})

export type GauntletConfig = z.infer<typeof ConfigSchema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GauntletConfig {
  const gauntletRoot = resolve(env.GAUNTLET_ROOT || process.cwd())
  const stateDir = resolve(env.STATE_DIR || join(gauntletRoot, 'state'))
  const runsDir = resolve(env.RUNS_DIR || join(gauntletRoot, 'runs'))
  const reportsDir = resolve(env.REPORTS_DIR || join(gauntletRoot, 'reports'))
  const resultsPath = resolve(env.RESULTS_PATH || join(stateDir, 'results.jsonl'))

  const nightHours = env.NIGHT_HOURS
    ? PositiveNumberFromEnv.parse(env.NIGHT_HOURS)
    : DEFAULT_NIGHT_HOURS

  const fileTimeoutMs = env.FILE_TIMEOUT_MS
    ? PositiveIntFromEnv.parse(env.FILE_TIMEOUT_MS)
    : DEFAULT_FILE_TIMEOUT_MS

  const verifyRuns = env.VERIFY_RUNS
    ? PositiveIntFromEnv.parse(env.VERIFY_RUNS)
    : DEFAULT_VERIFY_RUNS

  return ConfigSchema.parse({
    targetRepo: env.TARGET_REPO || DEFAULT_TARGET_REPO,
    gauntletRoot,
    stateDir,
    runsDir,
    reportsDir,
    resultsPath,
    writerModel: env.WRITER_MODEL || DEFAULT_WRITER_MODEL,
    writerProviderProfile: env.WRITER_PROVIDER_PROFILE || undefined,
    tirionBin: env.TIRION_BIN || 'tirion',
    nightHours,
    fileTimeoutMs,
    verifyRuns,
  })
}
