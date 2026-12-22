import { z } from 'zod'

export const MutantStatusSchema = z.enum([
  'Killed',
  'Survived',
  'Timeout',
  'NoCoverage',
  'CompileError',
  'RuntimeError',
  'Ignored',
  'Pending',
])

export const StrykerLocationSchema = z.object({
  start: z.object({
    line: z.number().int().min(1),
    column: z.number().int().min(1),
  }),
  end: z.object({
    line: z.number().int().min(1),
    column: z.number().int().min(1),
  }),
})

export const StrykerMutantSchema = z.object({
  id: z.string(),
  mutatorName: z.string(),
  replacement: z.string(),
  status: StrykerMutantStatusFallback(),
  location: StrykerLocationSchema,
  statusReason: z.string().optional(),
})

function StrykerMutantStatusFallback() {
  return z.union([MutantStatusSchema, z.string()])
}

export const StrykerFileReportSchema = z.object({
  language: z.string().optional(),
  source: z.string(),
  mutants: z.array(StrykerMutantSchema),
})

export const StrykerReportSchema = z.object({
  schemaVersion: z.string().optional(),
  files: z.record(z.string(), StrykerFileReportSchema),
})

export const SurvivorSchema = z.object({
  id: z.string(),
  line: z.number().int().min(1),
  mutator: z.string(),
  original: z.string(),
  replacement: z.string(),
})

export type Survivor = z.infer<typeof SurvivorSchema>

export const MutationReportSchema = z.object({
  file: z.string(),
  score: z.number().min(0).max(100),
  totalMutants: z.number().int().min(0),
  killed: z.number().int().min(0),
  survived: z.number().int().min(0),
  timeout: z.number().int().min(0),
  noCoverage: z.number().int().min(0),
  survivors: z.array(SurvivorSchema),
})

export type MutationReport = z.infer<typeof MutationReportSchema>

export const FileStatusSchema = z.enum([
  'ALREADY_STRONG',
  'IMPROVED',
  'UNRESOLVED',
  'TIMED_OUT',
  'SKIPPED',
  'ERROR',
])

export type FileStatus = z.infer<typeof FileStatusSchema>

export const FileResultSchema = z.object({
  file: z.string(),
  fileKey: z.string(),
  status: FileStatusSchema,
  baselineScore: z.number().min(0).max(100).optional(),
  finalScore: z.number().min(0).max(100).optional(),
  branch: z.string().optional(),
  survivors: z.array(SurvivorSchema).default([]),
  error: z.string().optional(),
  startedAt: z.string(),
  finishedAt: z.string(),
  durationMs: z.number().min(0),
})

export type FileResult = z.infer<typeof FileResultSchema>

export const RunEventKindSchema = z.enum([
  'run_start',
  'run_stop',
  'run_resume',
  'file_start',
  'file_end',
  'step_start',
  'step_end',
  'workflow_checkpointed',
])

export const RunEventSchema = z.object({
  timestamp: z.string(),
  kind: RunEventKindSchema,
  file: z.string().optional(),
  fileKey: z.string().optional(),
  step: z.string().optional(),
  status: z.string().optional(),
  reason: z.string().optional(),
  detail: z.record(z.string(), z.unknown()).optional(),
})

export type RunEvent = z.infer<typeof RunEventSchema>
