import { loadConfig } from '../config.ts'
import { createTargetOps } from '../target-ops.ts'
import { runFileWorkflow } from '../workflow.ts'

async function main(): Promise<void> {
  const file = process.argv[2]
  if (!file) {
    console.error('Usage: npm run smoke -- <file> (e.g. src/number/clamp.ts)')
    process.exit(2)
  }

  const config = loadConfig()
  const ops = createTargetOps(config)
  console.log(`Gauntlet smoke run: ${file}`)
  console.log(`Target repo: ${config.targetRepo}`)
  console.log(`Writer model: ${config.writerModel}`)

  const result = await runFileWorkflow({
    file,
    config,
    ops,
    recordResult: true,
  })

  console.log(JSON.stringify(result, null, 2))
  if (result.status === 'ERROR') {
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
