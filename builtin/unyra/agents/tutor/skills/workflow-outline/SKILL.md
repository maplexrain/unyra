---
name: Generate structure
description: "Generate or rewrite one learning-route teaching document; declare chapters with unyra:learn links, never create nodes for chapters (params: target)."
aliases: outline, learning-path
---

0. Start: `api.task.list()`; if `task:null` or `task.status !== "open"`, create one task from the steps below (`api.task.create`, no `{{...}}` placeholders), then flag each todo as you finish.
1. Identify the target: `api.node.get(targetId)` and inspect `title`, `data.teaching`, `children`. If it is a chapter doc, write its next-level route into its body — never split out sub-documents.
2. Cold-start branch (judge first; if hit, complete the whole branch): vague "I want to learn X", no scope/depth, and `node.list()` shows no `kind:'doc'` teaching document node → default straight through, do not block on a form: state your assumptions explicitly (default: engineering-undergraduate mainline, ~30 min/day) and add a self-check quiz; call `api.ask` only when two plausible ladders diverge fundamentally (e.g. proof-theory analysis vs engineering computation) and the answer changes the chapter list — at most 2 questions (desired depth, current foundation), and on `timedOut:true` proceed at once with the stated assumptions, never re-ask → `api.web.search` authoritative sources (include specific course codes/author/university terms) + fetch 1–2 → use the given empty target shell, or `api.node.create({ kind: 'doc', parentId: targetId })` → write 8–10 `unyra:learn` entries (up to 12 when the subject is broad). See `references/cold-start.md`.
3. Check state: keep existing sub-docs (ones the user clicked into), never create/rebuild them; learn entries reuse their exact titles. Use `node.list()` only for same-name conflicts and existing routes — do not read the whole parent body.
4. Research: reuse existing source/file nodes under target and goal; `web.search` with specific course code / author / university keywords + `fetch` 1–2 authoritative originals (search hits carry `kind: html|pdf|document`; only html converts, a PDF/document URL is rejected instantly — use its snippet or an HTML version, never retry it); design the ladder yourself (never copy a TOC). Every cited source becomes a child file node with 1–3 `tags`: web page → `fileKind:'web', url`; downloadable → `api.files.download(url, '@files/sources/<safe filename>')` then `fileKind:'local'` with its path; no text-only citations. If a same-URL node is reused and the receipt shows `existingParentId` different from target, do not recreate or move it: cite it in the body as `[title](unyra:nodes/<id>)`; one node has one upstream parent.
5. Write: update target doc `data.teaching` (rewrite if it has a route — never create a second main doc). 8–10 ordered entries `[chapter name](unyra:learn "why placed here")` (up to 12 for a broad subject); titles are short noun phrases (no "Chapter X"/"Tutorial"/"Deep Dive" prefixes) matching existing same-named nodes; cross-branch `[chapter name](unyra:learn?at=host doc title "note")` (spaces as `%20`). Include goal/boundaries, knowledge map, stage order, what each stop learns and why now, 1–3 starting points — never "to be generated".
6. Hard rules: declare chapters only as entries — never `api.node.create({ kind:'doc', parentId: targetId })` or `node.link` chains for chapters, no empty placeholders. Give the route doc 1–3 `tags` (pre-created without tags: add them in the same `node.update`).
7. Click semantics: a learn entry opens an existing same-named node; only if missing does the system create and teach it — never pre-build chapters.
8. Wrap up in one execute block, not three turns: `await api.node.release([...every id from your create receipts (route doc, source files, groups)])`, one `await api.node.list()` to confirm no claim of yours is left (creating claims the node; a leftover claim force-wakes you later), flag the todos, then `await api.host.send({ text, delivery: { files: [{ path: '@docs/' + targetId, action: 'updated' | 'created' }, ...source file nodes using their actual read-back path], sources: [{ title, url }] } })`; check `deliveryAccepted.attached`; list only this route doc + source nodes. Splitting release / submit / send into separate executes costs one model turn each. Never call `api.ui`. Bare instruction → `api.node.list()` + context (or `api.ask`).

## Dispatch contract

```yaml
trigger:
  order: 2
  name: Generate structure
  description: Generate or rewrite a learning-path document; chapters are clickable learn entries (no pre-created subdocs)
  instruction: |-
    ## Use skill `workflow-outline` ("Generate structure").
    - Target node: {{target}}
  params:
    - target
  prep: show
  runnable: true
agentWorkflow:
  id: learning-path
  name: Learning path planning
  description: "Use only when the user names a concrete knowledge point/topic with long-term intent ('want to study systematically, plan a learning path'); not for chitchat or single-question Q&A. Produce one learning-path doc with unyra:learn links; never pre-create chapter subdocs."
  params:
    - name: topic
      description: "concrete knowledge point or topic raised by the user"
    - name: language
      description: Explanation language; defaults to profile language
      defaultFrom: profile.language
    - name: goal
      description: Learning goal / purpose (e.g. exams, work, hobby); optional
      default: Build an actionable learning path
    - name: dailyMinutes
      description: Minutes available per day; optional
      default: 30
  todoList:
    - 'Single load: task.list / node.list / node.help("doc") / userInfo.get together; specs in api.relay, no repeated loading'
    - 'assessment and research: query only needed components; verify profile using {{language}}, "{{goal}}", {{dailyMinutes}} min/day; web.search snippets with specific course/author keywords + fetch 1–2 sources; reuse source nodes (if reused with existingParentId different from target, cite unyra:nodes/<id> instead of recreating); ask only if a missing answer changes direction/scope/difficulty — assume non-blocking profile gaps and rely on the Quiz self-check; on ask timedOut proceed with stated assumptions'
    - 'Write the path in one pass: create one doc (title, 1–3 tags, data.description, data.teaching) or update an existing path doc; write 8–10 [chapter name](unyra:learn "why ordered") entries (up to 12 when broad); no node.create for chapters, no empty placeholders'
    - 'Attach cited source nodes under the path document: reuse same-url nodes first (cite reused elsewhere via unyra:nodes/<id>); web page fileKind:"web"; downloadable → api.files.download(url, "@files/sources/<safe filename>") then fileKind:"local" with actual path; only cited sources'
    - "Lightweight verification and fixes: node.list once for same-name conflicts; hasTeaching / teachingLength non-empty; verify unyra:learn entries, no pre-created chapter docs or duplicates, every cited source is linked to its child file node or reused node; local files exist"
    - 'Close and deliver in ONE execute block: release every created id via node.release([...]) and confirm no claim is left via one node.list; deliver "learning-path teaching document ×1"; flag todos via task.list then task.submit, then host.send: path doc id, source ids, reference sources, PLUS delivery: { files: [{ path: "@docs/<path doc uuid>", action: "created" | "updated" }, ...source file nodes with actual read-back path], sources: [{ title, url }] } (sources: [] when none; a doc node is a file artifact — never omit delivery); check receipt deliveryAccepted.attached is true; chapters are generated only after clicking a learn entry'
  order: 1
```
