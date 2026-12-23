---
name: Task dispatch
description: Break a goal into executable steps and assign them to suitable roles / works.
aliases: dispatch
---

# Task dispatch

1. Break down the goal: {{goal}}
2. Determine which roles / works need to take part
3. Assign each item and record the owner
4. Collect returns from each owner and verify delivery

## Dispatch contract

```yaml
agentWorkflow:
  id: dispatch
  name: Task dispatch
  description: Break a goal into executable steps and assign them to suitable roles / works.
  params:
    - name: goal
      description: Description of the goal to accomplish
  todoList:
    - "Break down the goal: {{goal}}"
    - Determine which roles / works need to take part
    - Assign each item and record the owner
    - Collect returns from each owner and verify delivery
  order: 1
```
