---
name: Compact context
description: Fold the preceding conversation into a high-fidelity handoff summary.
aliases: compact, 压缩上下文, 会话总结
---

1. Write only what actually appeared in the conversation: no speculation, no added common knowledge, no fabrication; spell out concept names, formulas, and file names in full.
2. List tasks first (easiest to lose, and most critical): undelivered / half-done / promised-but-undone items, each with node, document, file name, blocker, next step; make it directly actionable for the next handler; omit completed items.
3. Then write summary (Markdown, within 1200 characters): ## Learning Goal and Background / ## What Has Been Explained / ## Learner State (self-assessment, what was wrong, where still stuck) / ## Agreements and Terms; preserve the user's intent.
4. Call api.compact only in the compaction turn and only once; the summary takes effect after this turn ends. Reply to the user "Compacted"; do not repeat the summary, modify documents, create nodes, or create exams.

## Dispatch contract

```yaml
trigger:
  order: 9
  name: Compact context
  description: Fold the preceding conversation into a handoff summary (old
    messages become inactive immediately)
  instruction: '## Use skill `workflow-compact` ("Compact context").'
  params: []
  runnable: true
```
