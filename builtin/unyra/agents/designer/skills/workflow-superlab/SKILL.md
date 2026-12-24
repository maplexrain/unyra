---
name: Superlab
description: "Clarify what experiment is wanted, then generate an interactive
  superdoc (params: target, shell)."
aliases: superlab, superdoc, 超级实验室, 交互实验
---

1. Ask requirements: one short-answer question via api.ask, with two or three example options fitting the current node topic to spark ideas. Empty submission means "you decide": pick the knowledge point in the current node that best aids understanding and design an experiment yourself — no need to ask again.
2. Think first, write later: decide what rule the experiment demonstrates or what conclusion it verifies, how the user interacts (what to press, change, and observe), and the UI order.
3. Write to disk: superdocs are now real .sdoc.html files in files + a file node (viewer = 'superdoc'), no longer superdoc nodes.
   - If the instruction gives a "superdoc" shell uuid: api.node.get(shellUuid) to get url, then await api.files.write(url, html) to overwrite;
   - If no shell: first write @files/superdocs/<experiment name>.sdoc.html, then api.node.create({ kind: 'file', title: experiment name, parentId: targetUuid, data: { fileKind: 'local', url: '@files/superdocs/<experiment name>.sdoc.html', pathBound: true, viewer: 'superdoc' } }).
   - Suffix is fixed as .sdoc.html: .html is an ordinary web page; .sdoc.html is a superdoc — never mix them, and never stuff interactive scripts into an ordinary .html and pretend it is a superdoc.
   - Permissions: superdoc scripts share the execute channel with the agent (api.node / api.files / api.process are all callable), so implement only the capabilities the user asked for and never silently rewrite other nodes; for irreversible actions such as deletion, overwrite, or external commands, first let the user confirm on the page.
   - HTML must be a complete self-contained document with <meta name="unyra-viewer" content="superdoc"> in <head> (without it, copying/renaming degrades to an ordinary HTML preview). Before writing, check fields with api.node.help('file'). All colors must follow host theme tokens: html / body / main container use var(--color-paper) / var(--color-sunken) / var(--color-card); every other color (backgrounds, text, borders, fills, strokes, shadows, gradients, SVG/canvas) must be derived from host variables via var(--color-*) or color-mix(in srgb|oklab, var(--color-...) X%, ...) — never hard-code #fff / #000 / rgb / hsl / named colors, so light, dark, and custom themes stay consistent. Save complex computation functions with api.method.create and call them on the page via api.method.call.
4. Wrap up: `api.host.send({ text, delivery: { files: [{ path: <settled file data.url>, action: 'created', note: 'one sentence on this experiment' }] } })` returns everything together, then tell the user in one or two sentences what the experiment can do.

## Dispatch contract

```yaml
trigger:
  order: 7
  name: Super lab
  description: Ask what experiment to build, then generate an interactive super document
  instruction: |-
    ## Use skill `workflow-superlab` ("Super lab").
    - Target node: {{target}}
    - Super document: {{shell}}
  params:
    - target
  prep: ask
  runnable: true
agentWorkflow:
  id: superdoc
  name: Generate super document
  description: Turn a knowledge point, experiment, or visualization idea into a
    self-contained interactive HTML super document; use when the user asks for
    "a super lab / operable demo / interactive simulation / generate a super
    document". Not an ordinary handout — the artifact must be clickable,
    editable, and show feedback.
  params:
    - name: topic
      description: Topic the super document should demonstrate / verify
    - name: docId
      description: Host target node id; omit when there is no host target
      default: new (create separately when no host target exists; still must be
        openable)
    - name: superdocId
      description: Existing super document file node id; omit when no shell exists
      default: new (create a new super document file node when none exists)
    - name: goal
      description: What the user should observe / learn after playing; optional
      default: Let the learner operate hands-on and observe patterns
    - name: language
      description: UI copy language; optional
      default: Chinese (zh-CN)
  todoList:
    - 'Single load: concurrently call task.list / node.list / node.help("file")
      / method.list() / userInfo.get; component signature queries
      (design.component.list) belong to the next step: await them separately
      right after this batch; when docId is not new, node.get({{docId}}) once
      more for context; when superdocId is not new, node.get it for url, then
      files.read existing HTML; await all, read the file node fields with
      viewer=superdoc, theme variables, character limit, and existing functions;
      record only what is needed this time, write conclusions into api.relay'
    - 'Optional component load + interaction design and verification: first
      check whether api.design exists: if so, separately await
      design.component.list() for components needed this time, otherwise skip
      without retry; then around "{{topic}}" decide "what the user presses, what
      changes, what feedback they see, what pattern they verify"; when real data
      or scientific laws are needed first browse existing file/source nodes
      under {{docId}} then verify with web.search({ need_content: true }), fetch
      1–2 and read content, and attach every actually cited source as a child
      file node under {{docId}} (web → fileKind:"web", url; downloadable →
      api.files.download to @files/sources/<safe filename> then fileKind:"local"
      with actual path; reuse same-url existing nodes); arrange the UI in
      operation order, make state changes visible, do not pile up decoration;
      write script and data into api.relay first'
    - 'Write in one pass: first method.create to save complex calculation
      functions, then assemble complete self-contained HTML (≤120000 chars, no
      external http/https resources, html/body/main container use
      var(--color-paper)/var(--color-sunken)/var(--color-card) to follow theme;
      every other color must be derived from host theme tokens via
      var(--color-*) or color-mix(), never hard-code hex/rgb/named colors;
      `<head>` must include `<meta name="unyra-viewer" content="superdoc">`);
      when superdocId is new first files.write("@files/superdocs/<topic>.html",
      html), then node.create({ kind: "file", title, parentId: "{{docId}}",
      data: { fileKind: "local", url: "@files/superdocs/<topic>.html",
      pathBound: true, viewer: "superdoc" } }); for an existing file node
      directly files.write its url; never node.create("superdoc")'
    - "Local self-check: do not re-read via node.get; verify html is non-empty,
      length ≤120000, no external links, viewer meta present, theme variables
      complete, buttons only call api.method.call / api.node with existing
      functions, initial state is interactive; fix only failed items, at most
      one correction then close"
    - 'Close and deliver: confirm all todos are flagged via task.list then
      task.submit, then use host.send to deliver super document file node id,
      title, HTML path, how to play (2–3 steps), and reference sources; include
      delivery: { files: [{ path: <settled HTML data.url>, action: "created"
      (use "updated" if overwriting an existing file node) }], sources: [{
      title, url }] } (sources: [] when none) and check receipt
      deliveryAccepted.attached; state it is an interactive HTML file, not a
      static handout'
  order: 2
```

