import { loadConfig } from '../config.ts'
import { todayDate } from '../io.ts'
import { selectQueue } from '../queue.ts'
import { createTargetOps } from '../target-ops.ts'
import { logRunEvent, runFileWorkflow, runLogPathFor } from '../workflow.ts'

async function main(): Promise<void> {
  const config = loadConfig()
  const runLogPath = runLogPathFor(config.runsDir, todayDate())
  const budgetMs = config.nightHours * 60 * 60 * 1000
  const deadlineMs = Date.now() + budgetMs
  const ops = createTargetOps(config)

  let stopRequested = false
  const handleSignal = (signal: string) => {
    stopRequested = true
    logRunEvent(runLogPath, { kind: 'run_stop', reason: `signal:${signal}` })
  }
  process.once('SIGINT', () => handleSignal('SIGINT'))
  process.once('SIGTERM', () => handleSignal('SIGTERM'))

  const queue = selectQueue(config.targetRepo, config.resultsPath)
  logRunEvent(runLogPath, {
    kind: 'run_start',
    detail: {
      targetRepo: config.targetRepo,
      candidates: queue.candidates.length,
      skipped: queue.skipped.length,
      pending: queue.pending.length,
      nightHours: config.nightHours,
      writerModel: config.writerModel,
    },
  })

  let processed = 0
  let stopReason = 'queue_empty'

  for (const file of queue.pending) {
    if (stopRequested) {
      stopReason = 'interrupted'
      break
    }
    if (Date.now() >= deadlineMs) {
      stopReason = 'time_budget_elapsed'
      break
    }

    const result = await runFileWorkflow({
      file,
      config,
      ops,
      runLogPath,
      recordResult: true,
    })
    processed += 1
    console.log(
      `[${processed}/${queue.pending.length}] ${file}: ${result.status} (${result.baselineScore ?? 'N/A'}% -> ${result.finalScore ?? 'N/A'}%)`,
    )
  }

  if (!stopRequested) {
    logRunEvent(runLogPath, {
      kind: 'run_stop',
      reason: stopReason,
      detail: { processed, totalPending: queue.pending.length },
    })
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
