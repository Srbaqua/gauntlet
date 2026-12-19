# gauntlet walking skeleton planning

## Requirements & Constraints
- TypeScript on Node.js.
- Install only `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory` (never `@omega` scope), plus `zod` and `vitest`.
- Add `.gitattributes` (`* text=auto eol=lf`), `.gitignore`, `.env.example`.
- Add GitHub Actions workflow running vitest with lcov coverage and SonarCloud scan (`SONAR_TOKEN` secret; org `srbaqua`, project key `Srbaqua_gauntlet`).
- Add `sonar-project.properties` with `sonar.javascript.lcov.reportPaths`.
- Spikes (each as runnable script + short vitest test + logs to `runs/`):
  1. Crash-safe workflow: 4-step `defineWorkflow` using `toolSteps` + checkpoint saver (Cookbook 39). `npm run spike:crash` & `npm run spike:resume`.
  2. Tirion as a supervised worker: `CommandSubagentRunner`/`SubagentSupervisor` (Cookbook 52) running `tirion -C <tempdir> --prompt "create hello.txt containing ok"`.
  3. Queue retry: enqueue 1 item, enqueue 2nd item for same key with attempt=2 and payload; drain both.
- Write findings to `docs/spike-results.md`.
- Commit as we go; do not build the main project pipeline.
