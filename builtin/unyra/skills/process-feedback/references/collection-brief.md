# Process Feedback Material Collection Brief

Run: {{RUN_ID}}
Run dir: {{RUN_DIR}}
This file is shared by the role and every participating work.

You are a work that participated in the reviewed task. This is a retrospective evidence request, not a new task: do not modify business artifacts, do not redo the task, do not message the user. Your work id is in the role's message (`workId: <id>`); copy it verbatim into the header and both file names. Work-layer has no `api.work`; never invent an id or use `work-main`.

## Rules for both phases

- Write only the requested file under the run dir; keep each file ≤ 32000 chars (target 2000–4500) to avoid folding.
- First person, facts cite message/tool/receipt/file/node ids or timestamps; label estimates `estimated`; never invent times, quotes, or ids.
- No Markdown bold syntax (double asterisks) anywhere. Quote code or component examples with real triple-backtick fences; never write placeholders such as `@@BT@@`.
- Minimal snippets only; no full prompts, schemas, logs, or private data.
- Focus every friction on time and efficiency: state the delay in seconds/calls/turns when observed, otherwise `estimated` with basis or `unknown`; separate external waits from harness/tool delays. Your own execute receipts are the timing source: each call's `durationMs` and the gap to the next call separate tool wait from model time, and a failed call that came back in milliseconds never ran — the gap before your next call is the retry cost.
- After writing: `api.files.stat(path)` (exists, bytes > 0); then `api.host.send` with a short conclusion (path + key points, no raw logs) and that file in `delivery.files` (sources: []).
- Do not edit another work's files; do not write the final feedback report.

## Phase 1 — Self-report (before role alignment)

Path: `{{SELF_DIR}}/<your work id>.md`

Use these headings:

# Work Self-Report · <work name> (<work id>)
> Work: <id> | Name: <name> | Role: <role id/name> | Task: <one line> | Observed time: <start–end + basis or unknown>

## 1. Task and inputs I actually received
- Original goal / user words / attachments; dispatch intent and params; prior context or history available, or explicitly missing.

## 2. My timeline
Table: # | Time/turn | Stage | Action/tool | Receipt/evidence | Judgment at the time
Start when this work received its task; end at its last delivery or now.

## 3. Friction, waits, and time cost
- What misled, blocked, or slowed me; retries, waits, extra turns/calls; measured vs estimated basis; split external waits from harness delays. Give each item a cost in seconds/calls/turns or `unknown`.

## 4. Misleading sources and prompt load
- Misleading: exact prompt/schema/receipt/error/example/default; what I expected vs what actually happened.
- Prompt load: prompt/skill/tool/dispatch passage (≤1 line + exact location) that was unused, duplicated, or movable on-demand; name the reader path, decision it changed or did not change, and candidate action. None observed → "none observed".

## 5. Artifacts and evidence
- Files, nodes, messages, receipts produced or read, with ids/paths/timestamps.

## 6. What would have saved time or context
- Rank the top 3 changes: concrete change → steps/I/O/time/context saved → why accuracy still holds → how to verify. Include observed prompt cuts (delete/merge/compress/move-on-demand) with duplicate or no-decision evidence.

## 7. Gaps and unknowns
- Missing timestamps/history, unverified guesses labeled with basis.

Then deliver: text = `Self-report complete: <path>` + 3–5 key friction/time points the role should align on.

## Phase 2 — Alignment file (after the role sends a dedicated alignment reply)

The original dispatch message is not an alignment reply. Wait for the role's separate alignment message with its user words, dispatch intent/params, receipts/outward statements, timeline, and questions/conflicts; then compare against your self-report and write:

Path: `{{ALIGN_DIR}}/<your work id>.md`

Use these headings:

# Work–Role Alignment · <work name> (<work id>)
> Work: <id> | Role: <role id/name> | Aligned at: <time/turn + role message id> | Self-report: <path> | Status: aligned | partial | role-unavailable

## 1. Scope aligned
- Goal, task boundary, what this work owned vs what the role/other works owned.

## 2. Statements side by side
Table: Topic | Work self-report (evidence) | Role alignment reply (message/time + minimal quote) | Agreement / Conflict / To verify

## 3. Timeline reconciliation
- Agreed facts; role-only facts labeled `role self-report`; conflicts keep both versions; timestamp gaps.

## 4. Receipts and outward statements
- Dispatch params, receipts, user-facing statements: role says vs work observed; matches/differences.

## 5. Disagreements and open gaps
- Item | Work says | Role says | Evidence | Handling (confirmed / to verify / undetermined)

## 6. Most misleading point and biggest time sink
- Agreed view or both versions if still conflicting; include time cost and basis.
- Prompt load: rules both sides saw that were duplicated or unused; agree on the owner/action, or "none observed".

Status: `aligned` = role sent its alignment reply and main points covered; `partial` = some questions unanswered; `role-unavailable` = no dedicated role alignment reply received (write only if instructed to finalize without it, preserving your self-report facts).

Then deliver: text = `Alignment complete: <path>` + status + unresolved conflicts/gaps; include the file in `delivery.files`.