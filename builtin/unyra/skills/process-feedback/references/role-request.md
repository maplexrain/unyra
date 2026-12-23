Process feedback material collection (internal, do not reply to the user yet).

Goal: every work that participated in the reviewed task writes one self-report, then you align with each work and that work writes one alignment file; finally report the inventory to this process-feedback work.

Run dir: {{RUN_DIR}}
Shared brief (participating works read it once): {{BRIEF_PATH}}
Self-report path per work: {{SELF_DIR}}/<workId>.md
Alignment path per work: {{ALIGN_DIR}}/<workId>.md

1. Inventory (do this first): call `api.work.list()` and use this task's history. List every work session that actually participated in the reviewed task, including older/reused sessions; exclude the process-feedback work that sent this message unless it also executed part of the original task. Never create a new work as a substitute. For each: exact workId, name, what it did, current status.

2. Collect self-reports: send each available work one plain follow-up via `api.work.send` (no workflow; send the batch in parallel). The first line of every message MUST be `workId: <exact id from step 1>` because work-layer has no `api.work`. Text: copy that workId verbatim; read `{{BRIEF_PATH}}` once; write `{{SELF_DIR}}/<workId>.md` per Phase 1; no Markdown bold syntax (double asterisks), use real triple-backtick fences, never placeholders such as `@@BT@@`; `api.files.stat` it; then `api.host.send` a short summary (path + 3–5 key friction/time points) with the file in `delivery.files`; do not modify business artifacts or message the user.

3. Align per work: after a work returns its self-report, send that same work a separate alignment message (the original dispatch message is not alignment). Include user's exact words/goal/attachments; dispatch intent/params; known receipts and outward statements; your timeline; agreement/conflict/questions on its key points. Repeat `workId: <exact id>` in this message. Ask it to write `{{ALIGN_DIR}}/<workId>.md` per Phase 2 of the brief, `api.files.stat` it, and `api.host.send` with status + unresolved points and the file in `delivery.files`. The role cannot write files; the participating work writes its own alignment file. One alignment round per work; do not edit their files.

4. Exceptions: `WORK_HAS_UNSUBMITTED_TASK` → send that work a plain follow-up asking it to complete and `api.task.submit({ force: true })`, then retry once. `WORK_NOT_FOUND` / stopped work → mark that work unavailable with reason; never create a replacement. If a work is busy, wait/retry before skipping.

5. Reply to this process-feedback work via `work.send` to the work session that sent this message (never create a new one) when all works are reported or marked unavailable — or, if you are still blocked after at least 10 minutes, mark the remaining works unavailable with reason. Do not reply with an empty inventory: this message is your dedicated alignment/orchestration reply. Coverage count (`N works → N self-reports / N alignments`), table `workId | name | what it did | selfPath | alignPath | alignment reply id/time | status/reason`, plus your own role timeline, dispatch receipts/outward statements, and any missing material. Do not invent work statements or summarize on behalf of works; keep it short, no raw logs.