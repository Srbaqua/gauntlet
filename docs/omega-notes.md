# Omega notes

## Durable state

**What is persisted (example 39):**
- A **workflow checkpoint** (written on each `workflow.checkpointed` event) containing the workflow run id and the checkpoint details (phase/superstep and node progression) to a JSON file (`checkpoint.json`).
- A **checkpoint history log** (`checkpoints.jsonl`) recording `{ phase, superstep, next }` for inspection.
- Optional **external/tool side effects logs** in the example test harness (`effects.jsonl`) so the workflow can prove which steps ran.

**Where it lives:**
- All persisted files are written into the workflow’s working directory (`dir`), via:
  - `checkpoint.json` (atomically written via `.tmp` + rename)
  - `checkpoints.jsonl`
  - `effects.jsonl` (test-only harness)

**How resume works (per step vs per run):**
- `resumeFromDisk(...)` loads the **last saved checkpoint** and calls `runner.resume(...)` with that checkpoint.
- Completed nodes are **not re-run**; the runner starts from the checkpoint’s `nextNodeIds`.
- Therefore, resume is **per checkpoint/superstep boundary within the run**, not a full “start the whole run over” restart.

**Snippet (exactly from cookbook 39):**
```js
export function checkpointSaver(dir) {
  return (event) => {
    if (event.kind !== "workflow.checkpointed") return;
    writeFileSync(`${checkpointFile(dir)}.tmp`, JSON.stringify({ workflowRunId: event.workflowRunId, checkpoint: event.checkpoint }));
    renameSync(`${checkpointFile(dir)}.tmp`, checkpointFile(dir));
    appendJsonLine(join(dir, "checkpoints.jsonl"), { phase: event.checkpoint.phase, superstep: event.checkpoint.superstep, next: event.checkpoint.nextNodeIds });
  };
}
```

**Unverified / caveats:**
- This is specific to **example 39**’s manual checkpoint writer and test harness; I did not verify Omega’s internal storage backend for durable state beyond what this example explicitly writes to disk.

---

## CLI Subagent Supervision and Model Providers (Tasks 3/3)

### 1. Running and Recovering CLI Subagents (e.g. `tirion`)
Omega can run any CLI tool (like `tirion`) as a subagent worker via a `profile` that specifies the command, arguments, and environment. The subagent runs in a sandbox with minimal environment (only `PATH`, `HOME`, temp vars, and explicit profile `env`). Tasks are written to the child's stdin and output is collected from stdout. Recovery from a dead child:
- Omega persists session state (status, evidence, exit code, logs) in a session store (by default a JSON file).
- If a worker dies mid-task (e.g. process crash, forced kill), the supervisor detects orphaned sessions with no live process and marks them as `failed`.
- To recover, the supervisor can requeue unfinished sessions or replay the task from persistent state. For mailbox flows, `apply-recovery` re-delivers unacknowledged work, and the next available worker claims it.
- All evidence shows status transitions (`succeeded`, `cancelled`, `timed_out`), replay diffs, and recovery actions are bounded and replayable, allowing robust process supervision and crash recovery.

**Reference:** Cookbook 52; see `reviewerProfile`, `CommandSubagentRunner`, `SubagentSupervisor`, recovery notes and CLI commands.

### 2. Model Providers and USD Spend Cap
Omega supports many model providers, including:
- `anthropic` (Claude), `openai` (GPT-3/4, also `codex`), `google` (Gemini), `groq`, `openrouter`, `xai` (Grok), `deepseek`, `mistral`, `qwen`, `moonshot`, `zai`, `nvidia`, `together`, `fireworks`, `cerebras`, `perplexity`, `ollama`, `lmstudio`.
- **GitHub Copilot**: Supported as `github-copilot`/`copilot`/`github`, with `GITHUB_TOKEN` or via Device OAuth (`omega login github-copilot --oauth`).
- Any OpenAI-compatible endpoint is supported via `openai`, `groq`, or `gateway` (`OMEGA_MODEL_BASE_URL`).

**Spend cap:**
- `--cost-budget-usd <n>`: Soft USD warning budget per session; warns when near but does not stop work.
- `--max-budget-usd <n>`: Hard USD cap; stops new billable calls (exit code 3), and refuses unpriced routes for that session.
- Budgets aggregate spend across lead, delegates, verifiers, and retries in the session.

**References:** Official Omega `README.md`, CLI help output, and `chat/help-text.ts`.

**Unverified:** Internal provider adapters beyond docs, retry corner cases, and Copilot integration in all geographies.

---

### Headless `tirion` & Gauntlet Architecture

**Headless CLI Run (`tirion --prompt`):**
- **Help:** `tirion --help` exits with `0` and prints usage flags (`-C`/`--cd`, `--build-base-model`, `--reasoning-effort`, `--mode`, `--prompt`, etc.) without opening a chat window.
- **Prompt:** `tirion --prompt "reply with the word ok"` executes headlessly, exits with `0`, and terminates immediately on completion.
- **Working Directory:** Set via `-C <DIR>` or `--cd <DIR>`.
- **Model:** Set via `--build-base-model <MODEL>` or `TIRION_BUILD_BASE_MODEL`.

**Recommended Gauntlet Workflow:**
```
Scout ──► Writer (One run per file) ──► Gatekeeper 1 (Code / Lint) ──► Verifier (Tests) ──► Gatekeeper 2 (Test Pass) ──► Saboteur (Edge Cases) ──► Gatekeeper 3 (Robustness) ──► Reporter
                                          ▲                                                 ▲                                                 ▲
                                          └─────────────────── Retry Loop ──────────────────┘
```
- **One run per file:** Keeps token context tight and isolates changes.
- **Plain-code nodes:** Deterministic code checks for gates 1–3.
- **Retry loop:** Routes failures back for iterative refinement.

---

### 1. Workflow graph
- **Define nodes & plain code:** Use `defineWorkflow()` with `steps` like `toolStep`, `agentStep`, and `inputStep`/`outputStep`. Yes, `toolStep` runs plain code (registered tools) with no LLM call.
```js
defineWorkflow({ id: "order", steps: [inputStep(), toolStep("check_stock", "check_stock"), outputStep("final", { inputFrom: "nodes.check_stock.content" })] })
```
- **Typed data & schema validation:** Inputs/outputs flow via templates (`{{input...}}`, `{{nodes...}}`). Schema validation is enforced through tool `inputSchema` definitions (unverified: direct graph channel typing schemas beyond tool/agent I/O).
- **Conditional edges / loops:** Retries are specified directly on steps: `retry: { maxAttempts: 3, backoffMs: 20 }`.
- **Run once per item in a queue & events:** Example 41's worker drains queues (`omega worker --max-runs 10`). Runner events emit `workflow.checkpointed` (unverified: full exhaustive list of every internal runner event kind).

### 2. Scheduling
- **What example 41 does:** Uses `omega durable-task due-run` to queue scheduled nightly agent runs (tracked via `nightly.schedule.json` and `lastRunAt`), and `omega worker` to drain the queued runs.
- **Run until empty or time budget:** The worker drains tasks via `--max-runs <n>` or until the queue is empty (unverified: explicit wall-clock time budget flag on worker command).

---




