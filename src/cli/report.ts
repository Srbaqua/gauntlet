import { join } from 'node:path'
import { loadConfig } from '../config.ts'
import { todayDate } from '../io.ts'
import { generateReportFile } from '../report.ts'
import { runLogPathFor } from '../workflow.ts'

function parseDateArg(args: string[]): string {
  const idx = args.indexOf('--date')
  if (idx !== -1 && args[idx + 1]) {
    return args[idx + 1]
  }
  return todayDate()
}

function main(): void {
  const config = loadConfig()
  const date = parseDateArg(process.argv.slice(2))
  const runLogPath = runLogPathFor(config.runsDir, date)
  const outputPath = join(config.reportsDir, `${date}.md`)

  generateReportFile({
    date,
    resultsPath: config.resultsPath,
    runLogPath,
    outputPath,
  })

  console.log(`Wrote report to ${outputPath}`)
}

main()
