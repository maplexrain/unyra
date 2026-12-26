# Feedback Template

> Keep headings; empty → "not obtained / not applicable / none found"; estimates marked `estimated`; never invent facts.
> Plain Markdown: no double-asterisk bold, real triple-backtick code fences (no `@@BT@@`), exact work ids; dispatch ≠ alignment.

# Process Feedback · <slug>

> Time: <YYYY-MM-DD HH:mm> | Role: <name/id> | Task: <one line>
> Coverage: <N works → N self-reports / N alignments; missing: id + reason or none> | Scope: <prompt/schema/receipt/contract/UI> | Elapsed: <total + basis or unavailable> | Biggest sink: <stage + delay or none> | Info <top action> | Prompt <trim/keep/insufficient evidence + top cut> | Time <top fix + saving> | Conclusion: <fix first>

## 1. Conclusion first

- P0 <blocked/wrong data/rescue> | P1 <wasted turns/wait/wrong choice/contract conflict> | P2 <efficiency/observability/copy>
- Most counterintuitive + biggest misleading <one sentence each>
- Info efficiency <top action or none> | Prompt load <trim: top cut + net saving / keep: no safe cut / insufficient evidence> | Top time sink <stage + delay + avoidable?> | Top speed fix <change + saving + verification>

## 2. Event timeline

| # | Time/turn | Gap | Layer | Event | Evidence | Judgment then |
|---|---|---|---|---|---|---|
| 1 |  |  | user/role/work:<id>/tool/ui |  | message/tool/file id |  |

User request → delivery; merge work timelines; note gaps/waits/retries; unknown time → "turn N / at dispatch / after write".

## 3. Issue list

Per issue (`### P0-1 <title>`, etc.):
- Symptom / Evidence (minimal snippet + id) / Expected / Actual / Why counterintuitive / Misleading source / Fix layer / Suggestion / Impact / Time impact (or "none observed/unquantified" + basis).
Work-only → "work self-report (<workId>, <path>)"; role-only → "role self-report (to verify)".

## 4. Counterintuitive to models

- # | Intuition expects | Actual behavior | Wrong path taken | Issue id

## 5. Misleading places

- # | Source | Minimal original text/behavior | Model understood | How to change | Issue id

## 6. Information and prompt efficiency

> Scope: <role/work prompt/skill/tool help/dispatch/api.help/task/receipt/document/delivery>; only material seen; cost counts marked estimated/unquantified; 3–5 items; none → "none found" + scope.

Kinds: `unnecessary` read but no judgment change; `repeated` same fact 2+ places (safety excluded); `optimize` necessary, bad shape; `missing` needed but absent (ID/unit/next step/error/validation/completion).

### 6.1 Ledger (all four kinds concluded)

- # | Kind | Info/field | Where | Count | Impact | Evidence | Cost | Fix (delete/merge/compress/add) | Accuracy (unchanged/improved + why)

### 6.2 Reduce I/O while keeping accuracy

- # | Approach (single source/delta receipt/validate-first/load-on-demand/batch) | Change | I/O saved | Why accuracy holds | Verify | Issue id

Fix = change → I/O/turns saved → why accuracy holds.

### 6.3 Prompt load and redundancy

> Verdict: <trim | keep | insufficient evidence> — <one-line reason>. Surfaces audited: <role/work prompt, skill frontmatter/body, tool help, dispatch, reminders>; write "not visible" when hidden. `chars` measured; `tokens` only with a stated method, otherwise `unknown`. 3–5 candidates; none → "no safe trim found".
> Cut only a duplicate with one guaranteed owner, or text with no observed decision/contract/discovery effect. Keep safety/privacy/validation/read-back/IDs/next steps; mark intentional duplication; never invent token counts.

- # | Layer/location | Rule/example (minimal quote) | Purpose / decision changed | Duplicate of | Load (kind, chars / est. tokens) | Action | Net saving | Accuracy risk + guard | Evidence | Verify

Action = keep / merge / compress / move-on-demand / delete. Net saving subtracts any added pointer or glue; reject when ≤ 0.

## 7. Execution time and efficiency

> Scope: request→dispatch→start→reads/calls→ask/alignment→retries→write/read-back/wakes→delivery. Mark `measured`/`estimated`(basis)/`unknown`; split external waits (user, network/model) from harness delay (dispatch, missing context, alignment wait, timeout, forced wake, wrong workflow, retry, collection overhead). None → "no avoidable delay observed" + audited stages. Saving: seconds/calls/turns or `unknown`+basis; every fix needs verification.

### 7.1 Total elapsed and critical path

- Stages: request→dispatch | dispatch→start | reads/calls | ask/alignment | retries | write→read-back→delivery: start→end, elapsed+basis, waited on (user/role/tool/model/network/none), critical path?, evidence
- Total elapsed <measured+basis / estimated / "wall-clock unavailable — N turns">
- Critical path <gating stages; longest avoidable wait> | External vs harness vs necessary <split+basis>

### 7.2 Time waste ledger

- # | Waste class (wait, timeout, forced wake, wrong workflow, missing history, retry, duplicate, serial batch, oversized read, cold start, collection overhead) | What happened | Cost | Basis | Evidence | Fix | Expected saving | Accuracy/safety

### 7.3 Fastest high-impact fixes

Rank saving × frequency ÷ effort; 3–5 fixes, smallest safe first.
- # | Fix | Layer | Saving + basis | Accuracy/safety | Verification (rounds, retries, calls N→M) | Issue id

### 7.4 Must not trade for speed

Keep <read-back, conflict alignment, permission, privacy, validation>; remove <redundant waits, repeated reads, unactionable errors, serial steps>.

## 8. Environment and capabilities needed

- Need | Missing now | Behavior caused | Priority | Landing place (messages P0; error+next P1; timestamps P2)

## 9. Work self-reports and role–work alignment records

### 9.1 Coverage inventory

| # | Work id / name | What it did | Self-report file | Alignment file | Alignment reply id/time | Status / missing reason |
|---|---|---|---|---|---|---|
| 1 |  |  | `<run>/self/<workId>.md` | `<run>/align/<workId>.md` | message id/time or none | aligned / partial / alignment_missing / role-unavailable / missing |

Count: <N works → N self-reports / N alignments>; one row per work; never merge/fabricate; no placeholder ids like `work-main`.

### 9.2 Per-work reconciliation

Per work (`#### Work <id> — <name>`): self inputs/friction/waits/time+basis/misleading/evidence; role alignment agreement + role-only facts + unanswered; disagreements `item | work says | role says | handling`; most misleading / biggest time sink (agreed or both; cost+basis).

### 9.3 Alignment process record

- Requests/replies: <time/msg ids; paths> | Alignment reply: <msg id/time per work or missing> | Chase: <no/yes + ids/result> | Forced wakes: <no/times; note waits <10 min vs ≥10 min without reply> | Alignment pause: <whether forced wakes paused awaiting role reply, basis>
- Gaps: ids + reason; label "work self-report / to verify" or "role self-report / to verify"; forced wake ≠ reply; dispatch ≠ alignment.

## 10. Open items and reproduction

- Item / who confirms; repro; minimal material <file/node/msg id>; next action <prompt/schema/UI/rerun>

## 11. Raw evidence

- Receipts `<error/key fields/truncation>` | Files/nodes `<path(bytes,exists)/node id>` | Messages `<id + summary>` | Work materials `<self/align paths + stat>`. No private data.