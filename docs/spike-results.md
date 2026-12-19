# Gauntlet Walking Skeleton - Spike Results

## 1. Crash-Safe Workflow
- **What worked:** Using `defineWorkflow` and `toolStep` with an event handler saving checkpoints atomically (`checkpoint.json.tmp` -> `checkpoint.json`). Resuming with the saved checkpoint successfully skips completed steps.
- **Commands:**
  - `npm run spike:crash`
  - `npm run spike:resume`

## 2. Tirion as a Supervised Worker
- **What worked:** `CommandSubagentRunner` and `LocalSandbox` run `tirion` cleanly.
- **Findings:** Copilot login credentials and the system PATH are accessible when `inheritEnv: true` or the necessary token env variables are passed in the profile's `env`.

## 3. Queue Retry
- **What worked:** Enqueuing tasks and draining them via Omega's runner infrastructure or custom durable-task queues.
