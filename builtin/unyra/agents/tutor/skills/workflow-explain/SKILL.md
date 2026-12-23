---
name: Explain
description: "Write a two-to-three-sentence annotation for selected text and
  mark it on the body (params: target, term, occurrence, snippet)."
aliases: explain, 了解, 释义, 批注
---

1. First see what it is saying: const v = await api.node.get(targetUuid), take v.data.teaching.slice(0, 2000) — the explanation must fit this document (what it means here, why it is said this way), not an encyclopedia entry.
2. Write the annotation: await api.node.update(targetUuid, { data: { annotations: [...v.data.annotations, { term, occurrence, body: 'annotation content' }] } }) (keep all other entries intact) — the annotation is marked at the corresponding position in the body; to save it separately as material, first await api.files.write('@files/term explanation.md', body text), then api.node.create({ kind: 'file', title: 'term explanation.md', parentId: targetUuid, data: { fileKind: 'local', url: '@files/term explanation.md', pathBound: true } }).
3. Reply: one sentence is enough (e.g. "I have marked the annotation on the body"), do not copy the explanation in chat.

## Dispatch contract

```yaml
trigger:
  order: 6
  name: Understand
  description: Write a two-to-three-sentence annotation for the selected passage
    in the body, anchored to the text (selected text → "Understand" triggers it)
  instruction: |-
    ## Use skill `workflow-explain` ("Understand").
    - Target node: {{target}}
    - Term: {{term}}
    - Occurrence: {{occurrence}}
    - Selected text: {{snippet}}
  params:
    - target
    - term
    - occurrence
    - snippet
  prep: show
  runnable: false
```
