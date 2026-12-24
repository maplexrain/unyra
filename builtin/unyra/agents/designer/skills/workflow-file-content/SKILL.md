---
name: Generate File Content
description: "Generate content for an empty file node from its registered
  content-generation spec: follow the content-generation skill, write back to
  the same file, validate, then deliver."
aliases: file-content, content generation, 生成文件内容, 文件内容生成
---

# Generate File Content

Triggered by the file-node content-generation action with `spec`, `node`, `url`, and optional `doc` parameters.

This is the dispatch wrapper; the single source of truth for format, title sync, validation, and read-back is the `content-generation` skill in this agent's skill directory (`@unyra/agents/designer/skills/content-generation/SKILL.md` and its `references/<spec>.md`).

1. Read the live node (`api.node.get(node)`) and use its current `data.url`; then read `content-generation/SKILL.md` and `content-generation/references/<spec>.md` ONCE and follow them step by step.
2. For an existing exam shell preserve the live `examKind` / `level` (and positive `minutes` for test/exam); a quiz is untimed and its minutes stays 0 in both node and XML. Only ask for attributes still missing; if `api.ask` times out, continue with explicit stated assumptions.
3. Write the generated content back to the same real file; do not create a new file node or change the node url.
4. Check the `validation` field on the `files.write` / `files.edit` receipt; fix and write again if errors exist, then read back `node.get` and deliver the settled path and validation summary.

## Dispatch contract

```yaml
trigger:
  order: 12
  name: Generate file content
  description: "Generate content for an empty file node from its registered
    content-generation spec: follow the content-generation skill, write back to
    the same file, validate, deliver"
  instruction: >-
    ## Use skill `workflow-file-content` ("Generate file content").

    - Content-generation spec: {{spec}}

    - Target file node: {{node}}

    - Current file url: {{url}}

    - Source document: {{doc}}

    - Dispatch to the matching work with `api.work.send({ id, text: "skill=workflow-file-content
    spec={{spec}} node={{node}} url={{url}} doc={{doc}}" })`; do not query the spec or write
    the file in the role layer.
  params:
    - spec
    - node
    - url
    - doc
  runnable: false
agentWorkflow:
  id: file-content
  name: Generate file content
  description: "Generate content for an empty file node from its registered
    content-generation spec: follow the content-generation skill, generate and
    write back to the same file, validate, then deliver. Use when a file node
    content-generation action is dispatched."
  params:
    - name: spec
      description: Content-generation spec id (superdoc, classroom, exam, openbook)
    - name: node
      description: Target file node id; generated content is written back to the same
        file this node points to
    - name: url
      description: Current file url of the node; always read node.get first for the
        live url in case the title renamed it
    - name: doc
      description: Nearest upstream teaching document node id for source context;
        "none" when there is no source document
  todoList:
    - 'Load live state and documentation: concurrently call task.list / node.get({{node}}) /
      userInfo.get; read @unyra/agents/designer/skills/content-generation/SKILL.md and
      @unyra/agents/designer/skills/content-generation/references/{{spec}}.md once, then write the live data.url, viewer type, existing shell
      attributes (for exams: examKind/level/minutes), and key constraints into api.relay.
      When {{doc}} is not "none", read that upstream teaching document once as source context;
      for classroom / superdoc with no source, follow parentId upward to the nearest doc with
      non-empty data.teaching.'
    - 'Generate and write in one pass per content-generation: follow the spec schema and guide
      for {{spec}}, use {{doc}} as source context when available, and write the generated content
      back to the real file at the node''s live data.url; do not create a new file or node and do
      not change the node url. Preserve exam shell attributes (quiz minutes stays 0). If the node
      still has a placeholder title, write the concrete title into the file''s own title field.'
    - 'Validate and fix: check the validation field returned on the files.write receipt; if
      validation.ok is false or errors are non-empty, fix the file and write again until validation
      passes — at least one passing validation is required before delivery. Do not hand-write
      derived node caches such as data.exam; the canvas syncs them from the file.'
    - 'Read back and deliver: call api.node.get({{node}}) once more to confirm the live title,
      data.url, content summary / viewerMeta; flag every todo via task.update, check task.list,
      call task.submit, then call api.host.send with the actual read-back path, node id {{node}},
      validation result, and a concise content summary (include delivery.files [{ path: <actual
      read-back data.url>, action: "updated" }]; if the target is a teaching doc use
      "@docs/{{node}}").'
  order: 3
```
