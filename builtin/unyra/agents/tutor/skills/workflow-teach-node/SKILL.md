---
name: Teach
description: "Diagnose prerequisite gaps and generate a targeted teaching handout (params: target)."
aliases: teach-node, teach, 开讲, 教学文档
---

0. Start: `api.task.list()`; if `task:null` or `task.status !== "open"`, call `api.task.create` once with concise todos derived from the steps below (no `{{...}}` placeholders), then flag todos as you finish.
1. Gather the full picture first: `api.node.list()` for titles / shapes / links, then `api.node.get(targetUuid)` once for `data`, parents, and children; do not re-explain concepts children already cover; fall back to list judgment only without a target uuid.
2. Plan prerequisites: list 3–6 non-skippable prerequisites — they appear only in the diagnostic form and handout body, never as nodes. Write only the target node's body; `unyra:learn` may point to a next stop (same title if already an upper-route chapter; add `at` only for another branch), but never pre-build chapter docs or empty placeholders.
3. Verify with authoritative sources: `api.web.search` classic textbooks / university handouts / official standards and `api.fetch` 1–2 originals (5s default fetch timeout; on timeout move on with search snippets — never retry the same URL); include specific course/author keywords in queries instead of only the knowledge point. Design the ladder and derivations yourself, never copy a TOC. Search can run in the same execute block as the optional step 4 ask. Every cited source becomes a child file node with 1–3 `tags`: web page → `api.node.create({ kind: 'file', title, parentId: targetUuid, tags, data: { fileKind: 'web', url } })`; downloadable → `api.files.download(url, '@files/sources/<safe filename>')` then `fileKind: 'local'` with actual returned path. Reuse existing source nodes first; no text-only citations. If a same-URL node is reused and its receipt has `existingParentId` different from `targetUuid`, do not recreate it or move it: cite it in the body as `[title](unyra:nodes/<id>)`; one node has one upstream parent.
4. Diagnose without wasting a block: first use `userInfo` + goal + target title to infer depth. If the prerequisite gap is non-blocking (major/background/study habits/available minutes when defaults work), do not call `api.ask`: state the assumption in the handout and include a short 2–3 question prerequisite self-check with answers. Call `api.ask` once only when missing information genuinely changes the starting depth (≤3 single-choice questions, e.g. "start from zero or quick common pitfalls?", likely blocking prerequisites). If `api.ask` returns `timedOut: true`, proceed immediately with explicit stated assumptions and the self-check; never re-ask or wait for a background answer.
5. Write: `const v = await api.node.get(uuid)`; if `data.description` is empty, write it (150–300 chars); if it is already a reasonable non-empty description, keep it unless it is clearly wrong — never pad a short existing description just to hit a length minimum. Write `data.teaching`, then update once: `api.node.update(uuid, { tags: <existing non-empty tags or 1–3 topic tags>, data: { description, teaching } })` — ensure the node always carries 1–3 `tags`, even when pre-created without them. Follow `Typography hierarchy and basic rules` and the structured-component strategy; never deliver plain text. Keep titles as short knowledge-point noun phrases with no "Chapter X / Tutorial / Deep Dive" prefixes.
6. Wrap up: append the references section heading in the document language (`## 📚 参考与权威来源` for Chinese, `## 📚 References and Authoritative Sources` for English; title + URL each, also in delivery `sources`); verify tags, non-empty body, and child file nodes for every cited source. Send `api.host.send({ text, delivery: { files: [{ path: '@docs/' + uuid, action: 'updated' }, ...source file nodes using their actual read-back path], sources: [{ title, url }] } })` and check `deliveryAccepted.attached`. Do not call `api.ui` — the work layer has no ui API; the role opens the document. If a step failed, supplement only that step.
- Boundary: with a target node, write only it; otherwise use `api.node.list()` and context (or `api.ask`); follow selection-location context.

## Dispatch contract

```yaml
trigger:
  order: 1
  name: Start lecture
  description: Assess prerequisite knowledge gaps, then generate a targeted teaching document
  instruction: |-
    ## Use skill `workflow-teach-node` ("Start lecture").
    - Target node: {{target}}
  params:
    - target
  prep: ask
  runnable: true
agentWorkflow:
  id: teach-doc
  name: Generate teaching document
  description: "Write or rewrite one teaching handout for a concrete knowledge point; never build a learning path or chapter tree."
  params:
    - name: topic
      description: "Concrete knowledge point or chapter name"
    - name: docId
      description: "Target doc id; omitted = reuse same-named handout or create"
      optional: true
    - name: parentId
      description: "Parent id when creating; omitted = top-level"
      optional: true
    - name: title
      description: "Title for creating or duplicate check; omitted = topic"
      optional: true
    - name: language
      description: Explanation language
      default: Chinese (zh-CN)
    - name: goal
      description: Outcome after finishing
      default: Be able to independently understand and apply this knowledge point
    - name: depth
      description: Explanation depth
      default: From beginner-friendly to practical (intuition and examples first, then definitions and derivations)
  todoList:
    - 'Single load: task.list / node.list / node.help("doc") / userInfo.get together; conclusions in api.relay'
    - 'Locate + research: check api.design if needed; locate docId={{docId}} (check duplicates first), parentId={{parentId}}, title={{title}} (else {{topic}}); reuse existing sources; search + fetch 1–2 originals; set detail by {{language}}, "{{goal}}", {{depth}}. Ask only if a missing answer changes starting depth; otherwise assume non-blocking profile gaps, include a self-check quiz, and on ask timedOut proceed with stated assumptions.'
    - 'Write thoroughly in one pass: create or update one doc (title, 1–3 tags, data.description only when empty (existing reasonable description stays), data.teaching); examples → definitions/derivation → pitfalls → summary; no chapter nodes; returned id/kind is the assertion'
    - 'Attach cited source nodes under this teaching document: reuse same-url nodes first; if reused with existingParentId different from target, do not recreate — cite it as [title](unyra:nodes/<id>); web page fileKind:"web" with tags; downloadable → api.files.download to @files/sources/<safe filename> then fileKind:"local" with actual path'
    - 'Lightweight verification: read the finished doc once (data.teaching); confirm topic, examples, sources, 1–3 tags, no empty sections, every cited source is linked (child file node or existing reused node link)'
    - 'Close and deliver: confirm all todos are flagged via task.list then task.submit, then call host.send with text naming the doc id, title, attached source node ids, and reference sources, PLUS delivery: { files: [{ path: "@docs/<doc uuid>", action: "created" (use "updated" if reused) }, ...source file nodes with their actual read-back file path], sources: [{ title, url }] } (sources: [] when none — never omit delivery; check receipt deliveryAccepted.attached)'
  order: 2
```
