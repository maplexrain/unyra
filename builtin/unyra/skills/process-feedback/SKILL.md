---
name: Process Feedback
description: "For process feedback / retrospective / harness reports: one self-report and one role-work alignment per work, then a timeline + info/time/prompt audit report."
aliases: process feedback, workflow feedback, environment feedback, retrospective, harness feedback
---

# Process Feedback

Use for retrospective reports on misleading prompts/schemas/receipts, contract conflicts, waits, retries, or slowdown. Never edit product code or content.

## Hard rules

1. Cite message/tool/receipt/file/node/timestamp; copy timestamps verbatim from receipts/files — never retype from memory or convert timezones by hand; label guesses with basis.
2. N works → N `self/<workId>.md` + N `align/<workId>.md`; exclude this work unless it ran the reviewed task; never merge/rename/fabricate; missing works get exact id + reason.
3. Work ids: this work's own `<work_identity>` block (workId / workName) is authoritative for its own files; for other works take the exact id from the role reply or from the role's dispatch text. Never guess an id and never use `work-main`.
4. Each work writes its self-report, then an alignment file after a dedicated role alignment reply (dispatch ≠ alignment); role writes no files; keep work/role claims separate and preserve conflicts.
5. No double-asterisk bold; quote code/components with real triple-backtick fences, never `@@BT@@` placeholders.
6. Never hijack an open task: follow it first or add a feedback todo; create a task only when none is open.
7. Deliverability preflight (role-owned): before sending self-report requests, the role must call `api.work.status(id)` for every candidate and only ask a work with `contextPressure: "low"` and no open task. `watch` / `high` / `full`, an open task, or a running work that cannot take a short message is recorded as missing with the exact id and field values; do not ask it to force-submit, do not chase, do not retry. A missing self-report is honest; pushing a heavy feedback task into a nearly full work corrupts the review and can lock the work.
8. Fresh, thin audit session: process-feedback runs in its own dedicated work. If this work also ran the reviewed task, write only its self-report/alignment and hand aggregation to a fresh work (see step 2); never start the audit in the business work being reviewed.
9. Audits: four info kinds + prompt-load verdict; elapsed+basis / critical path / external-vs-harness; keep decision-critical fields; each fix/cut gives saved I/O, time, or prompt load + basis + verification; prompt cuts prove duplicate/no-decision, load, risk; never trade correctness/read-back/privacy/safety for speed.

## Flow

### 0. Task and run folder

Check the current work first: if this work also ran the reviewed task, follow the fresh-audit rule (hard rule 8) and do not start the report here. `api.task.list()`; open task (`status === "open"`) → `api.task.add`, none (null or submitted history) → `api.task.create({ title: 'Process Feedback', todos: ['inventory', 'self-reports', 'alignment', 'synthesize', 'audit', 'write', 'deliver'] })`. Run id `<slug>-<YYYYMMDD-HHmm>` (slug ≤24, spaces→`-`); `runDir=@files/process-feedback/<runId>`; final `<runDir>/REPORT.md` (never double the `process-feedback-` prefix). Read `references/collection-brief.md`; replace its placeholders; write `<runDir>/BRIEF.md`; verify with `api.files.stat` (bytes > 0).

### 1. Ask role to orchestrate materials

Read `references/role-request.md` whole. Fill its four header values (run dir, brief path, self dir, align dir) with this run's real paths, add one `Reviewed scope: <one line>` under the header, and send the file as one `api.host.send({ kind: "discuss", text })`; end turn (no report yet). The body carries no placeholders, so a partial paste is visible: if the text you are about to send still matches `\{\{`, the substitution is incomplete — fix it before sending, never send the raw template, and never send a second copy. The host pauses forced wakes while waiting — do not re-ask or synthesize on early wakes.

### 2. Collect self-reports and alignment files

The role owns dispatch and preflight: its coverage reply must carry a `contextPressure` / `contextTokens` / `contextLimit` / `task.status` snapshot for every candidate. Only accept a self-report from a work the role reports as `contextPressure: "low"` with no open task; any `watch` / `high` / `full` work, open task, or un-preflighted candidate is missing. If the role reply lacks those snapshots, send one chase to the role asking it to call `api.work.status` for every candidate, then end the turn; do not send self-report requests yourself. `WORK_HAS_UNSUBMITTED_TASK` in the reply is a preflight stop, not an instruction to retry.
Store `feedback.works` in `api.relay`: `{id,name,role,did,selfPath,alignPath,status}` using exact ids from the role reply. Verify `self/` and `align/` with `api.files.list` + `api.files.stat` (exists, >0 bytes). Missing slot → one chase `host.send({kind:"discuss",text})` naming missing ids/paths, end turn. A file without a dedicated role alignment reply is `alignment_missing`, not `aligned`; never fabricate.
Forced wake ≠ reply: on a wake only compare file mtimes / message ids for newer material; no new material → end the turn again. Never run fixed `api.wait` sleep loops (api.wait now ends early on a new message, but a long sleep still blocks the report; a real run lost ~90 s this way). Synthesize only when ≥10 minutes have passed since your discuss send / last chase (compare timestamps, no sleeping). The wake counter is a safety net, not a deadline: an early wake burns a turn but must not shorten the wait (a real run reached 5/5 inside 2.8 minutes and summarized early for nothing). Summarize straight away only when more material cannot arrive — the host reports the task's forced-wake cap exhausted (task status error, `lastIssue` mentions forced wake-ups) — then mark the missing slots unavailable, record the gaps and deliver.

Summary independence: if this work also ran the reviewed task, do not write the final report here — write only its self-report and alignment, and say the role must dispatch a fresh work to aggregate. If forced to aggregate anyway, disclose the overlap in the coverage notes.

### 3. Read materials and build ledgers

Read every self-report and alignment fully; if folded, continue with `offset` (and `maxBytes`, not `maxChars`). Read `references/prompt-review.md`; build in `api.relay`:
- `feedback.events`: `{ seq, time, layer: user|role|work:<id>|tool|ui, event, evidence, source, judgement }`.
- `feedback.info`: `{ kind: unnecessary|repeated|optimize|missing, info, where, count, evidence, cost, fix, accuracy }`.
- `feedback.prompt`: `{ id, layer, location, rule, purpose, duplicateOf, load: { kind: fixed|per-read|on-demand, chars, tokens }, action: keep|merge|compress|move-on-demand|delete, saving, risk, evidence, verify }`.
- `feedback.time`: `{ seq, stage, workId?, start, end, elapsed, basis: measured|turn-count|call-count|unknown, waitedOn, avoidable, evidence, fix, expectedSaving }`; count overlapping waits once; none → say so + audited stages.
Stage boundaries do not have to be unknown: `api.work.status(id)` returns `recentExecutes` (last 50 execute blocks with `at` / `endedAt` / `durationMs` / `ok` / `title`) plus `lastDelivery` and the `delivery` ledger. Use them as the primary time receipt — a work that "looks like" one 143 s black box is usually 8 executes of 0.1–5 s separated by model thinking, and an `ok:false` execute with a few ms duration means the body never ran, so the gap to the next call is the retry cost. Report internal split as unknown only when these receipts are genuinely absent.
Tool receipts strongest; work-only claims label "work self-report"; role-only "role self-report"; conflicts keep both and point to alignment.

### 4. Attribute, grade, analyze

P0 blocked/wrong data/rescue; P1 wasted turns/long wait/wrong choice/contract conflict; P2 efficiency/observability/copy/defaults. Per issue: symptom, evidence, expected, actual, why counterintuitive, misleading source, fix layer, impact, time impact (or unquantified), suggestion; keep counterintuitive/misleading separate. Sections 6–7 per template: four info kinds, prompt-load verdict + 3–5 cuts/keep reasons, counterfactual, 3–5 fixes with I/O saved/accuracy; critical path, external/harness split, overhead, top 3–5 time fixes (saving/verification; none → "no avoidable delay observed").

### 5. Write

Read `references/feedback-template.md` once, write `<runDir>/REPORT.md` with `api.files.write`; verify `api.files.stat` (bytes > 0); retry once else report honestly. Reuse the same path when rewriting.

### 6. Deliver

Flag todos → `api.task.submit()` → `api.host.send({ text, internalNotes, delivery: { files: [final + every existing self/align file with notes 'Process feedback' / 'Work self-report: <id>' / 'Work–role alignment: <id>'], sources: [] } })`. Delivery paths must be actual `@files/...` (or absolute), never `@workspaces/...`; verify with `api.files.stat`; resending existing paths re-attaches them (`deduped:true`) — do not switch paths or recreate files. Text: final path; coverage N/N/N + missing; top 3–5 P0/P1 fixes; top info action; prompt verdict/top cut; top time fix + saving/basis; alignment gaps. Do not send an earlier `kind:"delivery"` for a self-report/alignment file while other todos remain open — write those files, continue the remaining todos, and send the single final delivery only after `api.task.submit()`; if you accidentally do, the task stays open with `taskKeptOpen:true` and you must continue it.

## Quality gate

- Every work has self-report + alignment or a missing slot with exact id + reason; every issue cites work id + evidence; source labels and conflicts preserved; alignment reply trace recorded.
- Timeline covers all works, waits/retries; elapsed/critical path has basis or "wall-clock unavailable"; external/harness split; time sinks have saving + verification.
- Four info kinds concluded; fixes state I/O saved + accuracy; prompt-load verdict present; every cut names duplicate owner or no-decision evidence, load, net saving, guard, verification; intentional duplication and safety kept; estimates marked; no double-asterisk bold or `@@BT@@`; final file read back; delivery paths match.
