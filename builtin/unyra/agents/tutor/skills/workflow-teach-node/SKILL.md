---
name: Teach
description: "Diagnose prerequisite gaps and generate a targeted teaching handout (params: target)."
aliases: teach-node, teach
---

0. Start: `api.task.list()`; if `task:null` or `task.status !== "open"`, call `api.task.create` once with concise todos derived from the steps below (no `{{...}}` placeholders), then flag todos as you finish.
1. Gather the full picture first: `api.node.list()` for titles / shapes / links, then `api.node.get(targetUuid)` once for `data`, parents, and children; `targetUuid` comes from relay `targetNodeId` / `nodeId` (a node UUID, never a topic), while the topic comes from relay `topic` / `hint`; do not re-explain concepts children already cover; fall back to list judgment only without a target uuid.
2. Plan prerequisites: list 3–6 non-skippable prerequisites — they appear only in the diagnostic form and handout body, never as nodes. Write only the target node's body; `unyra:learn` may point to a next stop (same title if already an upper-route chapter; add `at` only for another branch), but never pre-build chapter docs or empty placeholders.
3. Verify with authoritative sources: `api.web.search` classic textbooks / university handouts / official standards and `api.fetch` 1–2 originals (5s default fetch timeout; each hit carries `kind: html|pdf|document` and only html converts — a PDF/document URL is rejected instantly, so take its snippet or find the HTML version instead of retrying; on timeout move on with search snippets — never retry the same URL); include specific course/author keywords in queries instead of only the knowledge point. Design the ladder and derivations yourself, never copy a TOC. Search can run in the same execute block as the optional step 4 ask. Every cited source becomes a child file node with 1–3 `tags`: web page → `api.node.create({ kind: 'file', title, parentId: targetUuid, tags, data: { fileKind: 'web', url } })`; downloadable → `api.files.download(url, '@files/sources/<safe filename>')` then `fileKind: 'local'` with actual returned path. Reuse existing source nodes first; no text-only citations. If a same-URL node is reused and its receipt has `existingParentId` different from `targetUuid`, do not recreate it or move it: cite it in the body as `[title](unyra:nodes/<id>)`; one node has one upstream parent.
   Illustrations: before drafting, name 2–3 structures this concept is built from (mapping between sets, an input→output composite chain, a domain restriction such as log argument > 0 or denominator ≠ 0, inverse-function symmetry, exponential vs log growth, a geometric region, a physical device). Any structure whose relations are hard to see in prose is a visual candidate — algebra and function topics included, not only apparatus. Satisfy an abstract structure with a Plot / Chart component or a one-line written reason first; use `api.web.images` only for a concrete shape, apparatus, or real-world scene that a chart cannot show. Harvest first, blind-search last: when you already cite an authoritative section page, call `api.web.images({ url: <that page>, query: "<concept>", maxImages: 10 })` — one fetch of a page you already trust, and the query picks its figure about that concept; fall back to one keyword search (`{ query: "<topic> diagram | figure", maxImages: 6 }`) only when no cited page carries figures, and never retry keywords more than once. Both download into the goal library and return `@files/<fileName>` refs plus the best ones attached so you can look at them. Keep only pictures you have seen that explain a section; never a watermark, a logo / og site asset, or a screenshot of a web UI.
4. Diagnose without wasting a block: first use `userInfo` + goal + target title to infer depth. If the prerequisite gap is non-blocking (major/background/study habits/available minutes when defaults work), do not call `api.ask`: state the assumption in the handout and include a short 2–3 question prerequisite self-check with answers. Call `api.ask` once only when missing information genuinely changes the starting depth (≤3 single-choice questions, e.g. "start from zero or quick common pitfalls?", likely blocking prerequisites). If `api.ask` returns `timedOut: true`, proceed immediately with explicit stated assumptions and the self-check; never re-ask or wait for a background answer.
5. Write: `const v = await api.node.get(uuid)`; if `data.description` is empty, write it (150–300 chars); if it is already a reasonable non-empty description, keep it unless it is clearly wrong — never pad a short existing description just to hit a length minimum. Write `data.teaching`, then update once: `api.node.update(uuid, { tags: <existing non-empty tags or 1–3 topic tags>, data: { description, teaching } })` — ensure the node always carries 1–3 `tags`, even when pre-created without them. Follow `Typography hierarchy and basic rules` (including §5 Illustrations) and the structured-component strategy; never deliver plain text. Illustrations are embedded only as `![short caption](@files/<fileName>)` — a remote http(s) image address must never appear in the body, because it breaks offline and rots with the source site; put each picture next to the paragraph it explains and point at its elements in the text. Component fences: first prove one minimal fence with the chosen component (copy the catalog example, do not assemble it from memory), then write the long body; write three plain backticks inside a normal template string — never `String.raw` with a hand-written backslash before a backtick (it lands as a literal backslash and every component fence then fails to parse); after writing, run one batch assert: zero backslash-backtick pairs and an even fence count. Do not iterate fence-by-fence in the prose. Gate every write: `if (!res.ok) return res` — never release, deliver or report success after a failed write, and prove a landing by reading the changed text back. Keep titles as short knowledge-point noun phrases with no "Chapter X / Tutorial / Deep Dive" prefixes.
6. Wrap up in one execute block, not three turns: append the references section heading (`## 📚 References and Authoritative Sources`; title + URL each, also in delivery `sources`); acceptance before delivery: tags 1–3 and body non-empty, every cited source has a child file node, every structure named in step 3 is served by a picture / Plot / Chart component / one-line written reason, pictures spread across the sections they explain. Then in the same body run the close in order — `await api.node.release([...every id from your create receipts (doc, file, group)])`, one `await api.node.list()` to confirm no claim of yours is left, flag the todos (task.update / task.submit), then `await api.host.send({ text, delivery: { files: [{ path: '@docs/' + uuid, action: 'updated' }, ...source file nodes using their actual read-back path], sources: [{ title, url }] } })` and check `deliveryAccepted.attached`. Splitting these into separate execute calls costs one model turn each (~8 s per turn). Do not call `api.ui` — the work layer has no ui API; the role opens the document. If a step failed, supplement only that step.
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
      defaultFrom: profile.language
    - name: goal
      description: Outcome after finishing
      default: Be able to independently understand and apply this knowledge point
    - name: depth
      description: Explanation depth
      default: From beginner-friendly to practical (intuition and examples first, then definitions and derivations)
  todoList:
    - 'Single load: task.list / node.list / node.help("doc") / userInfo.get together; conclusions in api.relay'
    - 'Locate + research: check api.design if needed; locate docId={{docId}} (check duplicates first), parentId={{parentId}}, title={{title}} (else {{topic}}); reuse existing sources; search + fetch 1–2 originals; name the 2–3 structures the concept is built from (mapping / composite chain / domain restriction / inverse symmetry / growth / region / device) and serve each structure with Plot/Chart or a one-line reason first — only a concrete shape or apparatus that a chart cannot show needs api.web.images: harvest the cited authoritative section page first with api.web.images({ url: page, query: "<concept>", maxImages: 10 }), one keyword search only when no cited page has figures; keep only pictures you have seen that explain a section; set detail by {{language}}, "{{goal}}", {{depth}}. Ask only if a missing answer changes starting depth; otherwise assume non-blocking profile gaps, include a self-check quiz, and on ask timedOut proceed with stated assumptions.'
    - 'Write thoroughly in one pass: create or update one doc (title, 1–3 tags, data.description only when empty (existing reasonable description stays), data.teaching); examples → definitions/derivation → pitfalls → summary; 1–3 pictures placed next to the paragraph they explain, embedded only as ![caption](@files/<fileName>) — never a remote image URL; component fences are three plain backticks in a normal template string (no String.raw, no backslash before a backtick) and the body must end with zero backslash-backtick pairs; no chapter nodes; returned id/kind is the assertion'
    - 'Attach cited source nodes under this teaching document: reuse same-url nodes first; if reused with existingParentId different from target, do not recreate — cite it as [title](unyra:nodes/<id>); web page fileKind:"web" with tags; downloadable → api.files.download to @files/sources/<safe filename> then fileKind:"local" with actual path'
    - 'Lightweight verification: read the finished doc once (data.teaching); confirm topic, examples, sources, 1–3 tags, no empty sections, every cited source is linked (child file node or existing reused node link), and every named structure has a picture / Plot / one-line reason with the picture near the paragraph it explains'
    - 'Close and deliver in ONE execute block: release the batch (node.release([...ids])), one node.list to confirm no claim is left, flag todos via task.list then task.submit, then call host.send with text naming the doc id, title, attached source node ids, and reference sources, PLUS delivery: { files: [{ path: "@docs/<doc uuid>", action: "created" (use "updated" if reused) }, ...source file nodes with their actual read-back file path], sources: [{ title, url }] } (sources: [] when none — never omit delivery; check receipt deliveryAccepted.attached)'
  order: 2
```
