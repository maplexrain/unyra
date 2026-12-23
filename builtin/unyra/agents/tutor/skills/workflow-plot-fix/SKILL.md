---
name: Fix function plot
description: "When a function plot fails to render, fix it in one pass using the
  error and range (params: target, nodeTitle, reason, range, start, end,
  source)."
aliases: plot-fix, fix-render, 修复函数图像, 修复绘图
---

Complete in one turn; there is no render channel, do not verify rendering — the acceptance standard is the hard requirements below.
1. Fix (read → reassemble → write whole): const v = await api.node.get(targetUuid); const teaching = v.data.teaching.slice(0, startOffset) + fixedCompleteFence + v.data.teaching.slice(endOffset); await api.node.update(targetUuid, { data: { teaching } }). When the range is [0, 0) (auto-location failed), first find the fence text in v.data.teaching with indexOf, convert to offsets, then reassemble.
2. The fixed fence must satisfy: complete ```plot fence (including both opening and closing lines); JSON passes JSON.parse; data non-empty and each item has fn; xAxis / yAxis must be objects only (write ranges in domain); function variable is fixed as x (parametric equations t, polar coordinates theta).
3. After fixing, report completion in one sentence in chat (what was fixed, which node it landed on). Do not read the whole document, do not attempt render verification, and do not recount the fix process.

## Dispatch contract

```yaml
trigger:
  order: 8
  name: Fix function plot
  description: When a function plot in the document fails to render, fix it in one
    replace using the error and range (triggered from the error card)
  instruction: |-
    ## Use skill `workflow-plot-fix` ("Fix function plot").
    - Target node: {{target}}
    - Document title: {{nodeTitle}}
    - Error reason: {{reason}}
    - Character range: {{range}}
    - Start/end offsets: {{start}} to {{end}}

    Original failing fence (verbatim, including leading/trailing ``` markers):
    ```plot
    {{source}}
    ```
  params:
    - target
    - nodeTitle
    - reason
    - range
    - start
    - end
    - source
  prep: show
  runnable: false
agentWorkflow:
  id: fix-render
  name: Fix content rendering
  description: Locate parse / render failures in the specified document and fix
    them until it displays normally.
  params:
    - name: docId
      description: Document node id to fix
  todoList:
    - Read document {{docId}} and reproduce the render failure
    - Locate the minimal failing snippet and the syntax cause
    - Fix the body of {{docId}} and re-render
    - Regression-check that other diagrams and formulas were not broken
  order: 6
```
