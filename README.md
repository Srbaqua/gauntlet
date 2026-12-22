# Gauntlet

Nightly mutation-testing improvement pipeline built on [Omega](https://docs.futureagi.com/docs/omega/), Zod, Vitest, and `tsx`.

## What it does

For each candidate TypeScript file (`src/**/*.ts`, skipping index/mod/type files) in the target repository (default: `D:\guantlet\radashi`), Gauntlet runs a checkpointed 5-step Omega workflow (`defineWorkflow`):

1. **baseline** (`toolStep`): Runs `pnpm exec stryker run --mutate <file> --reporters json` in the target repo and parses `reports/mutation/mutation.json` with Zod into score and surviving mutants (`id`, `line`, `mutator`, `original`, `replacement`). If there are no survivors, records `ALREADY_STRONG` and stops.
2. **writer** (`CommandSubagentRunner`): Invokes `tirion -C <target> --build-base-model <model> --prompt <text>` listing the surviving mutants and instructing Tirion to edit **only** the matching file under `tests/`, never `src/`, run `pnpm vitest run <testfile>`, then stop.
3. **verify** (`toolStep`): Fails if anything outside `tests/` changed in the target repo (`git status --porcelain`). Runs `pnpm vitest run <testfile>` 3 times; all 3 must pass.
4. **mutate_again** (`toolStep`): Re-runs Stryker on `<file>` and parses the updated mutation report.
5. **gate** (`toolStep`): If the new score is higher, creates/checks out branch `gauntlet/<fileKey>` in the target repo, commits the test change, and records `IMPROVED`. Otherwise restores and cleans `tests/` and records `UNRESOLVED` with remaining survivors. Files exceeding 15 minutes are recorded as `TIMED_OUT`.

Every step writes an atomic checkpoint (`state/checkpoint-<fileKey>.json`, via `.tmp` + rename, following Omega cookbook 39) and appends a timestamped JSON line to `runs/night-<date>.jsonl`. Rerunning `npm run night` skips files already in `state/results.jsonl` and resumes any interrupted file from its last checkpoint.

## Setup

### Prerequisites

- Node.js >= 22.18
- `pnpm` (used inside the target repo)
- `tirion` CLI installed and signed in to GitHub Copilot (`tirion auth login github_copilot`)
- Target repo initialized as a git repository with Stryker configured (`stryker.config.json`)

### Install

```bash
npm install
```

### Configuration (environment overrides)

All defaults live in `src/config.ts`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `TARGET_REPO` | `D:\guantlet\radashi` | Target repository path |
| `GAUNTLET_ROOT` | `process.cwd()` | Root directory for `state/`, `runs/`, `reports/` |
| `STATE_DIR` | `<GAUNTLET_ROOT>/state` | Checkpoint and results directory |
| `RUNS_DIR` | `<GAUNTLET_ROOT>/runs` | Nightly JSONL run logs |
| `REPORTS_DIR` | `<GAUNTLET_ROOT>/reports` | Markdown report output directory |
| `RESULTS_PATH` | `<STATE_DIR>/results.jsonl` | Finished file results log |
| `WRITER_MODEL` | `gpt-4.1` | Base model passed to `tirion --build-base-model` |
| `WRITER_PROVIDER_PROFILE` | _(unset)_ | Optional `--build-provider-profile` override |
| `TIRION_BIN` | `tirion` | Path to the `tirion` binary |
| `NIGHT_HOURS` | `6.5` | Wall-clock time budget for `npm run night` |
| `FILE_TIMEOUT_MS` | `900000` (15 min) | Per-file timeout |
| `VERIFY_RUNS` | `3` | Repeated Vitest verification runs |

## Commands

Run one file (smoke test):

```bash
npm run smoke -- src/number/clamp.ts
```

Run the nightly queue (resumes automatically if restarted after a kill):

```bash
npm run night
```

Generate a Markdown report from `state/results.jsonl` and `runs/night-<date>.jsonl`:

```bash
npm run report
# or for a specific date:
npm run report -- --date 2026-12-20
```

Run unit tests with coverage:

```bash
npm test
```

## Outputs

- `state/checkpoint-<fileKey>.json` — latest atomic workflow checkpoint per file
- `state/results.jsonl` — one JSON line per finished file
- `runs/night-<date>.jsonl` — timestamped step and run lifecycle events (`run_start`, `run_stop`, `run_resume`, `step_start`, `step_end`, `workflow_checkpointed`)
- `reports/<date>.md` — Markdown report with sections **Improved**, **Unresolved**, **Skipped**, and **Run Events**
