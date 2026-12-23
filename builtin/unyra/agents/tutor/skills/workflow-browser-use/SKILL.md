---
name: Browser operations
description: "Operate the agent browser tab on behalf of the user — follow the
  closed-loop discipline of the api.browser group (params: target)."
aliases: browser-use, browser, 浏览器操作, 网页操作
---

## Browser operation discipline

Operate the agent browser tab on behalf of the user. The rules are the closed-loop discipline of the `api.browser` group in the sandbox API quick reference: index → read → write, work from screenshots, and ask before irreversible actions.

## Dispatch contract

```yaml
trigger:
  order: 10
  name: Browser operation
  description: "Operate the built-in browser for the user: take screenshots to
    read pages, simulate mouse and keyboard to complete tasks"
  instruction: |-
    ## Use skill `workflow-browser-use` ("Browser operation").
    - Target node: {{target}}
  params:
    - target
  runnable: true
agentWorkflow:
  id: research
  name: Web research
  description: Investigate sources around a topic and produce citable conclusions.
  params:
    - name: topic
      description: Research topic
  todoList:
    - "Break down the research topic: {{topic}}"
    - Search and select authoritative sources
    - Read each original source and verify key facts
    - Summarize conclusions, disagreements, and citable sources
  order: 5
```
