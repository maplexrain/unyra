---
name: Grading
description: "Grade answers and write explanations for wrong questions (params: target, attemptId)."
aliases: exam-grade, grade, 阅卷, 批改
---

0. Start: `api.task.list()`; if `task:null` or `task.status !== "open"`, create one task with concise todos from the steps below before grading. Complete grading in one execute block when possible; always honor the attemptId in the instruction — the learner may submit another paper meanwhile, never drift to the latest.
1. Step zero: `await api.exam.__help()` to check parameters of grade / rotateSheet / previewCrop / cropAnswer / explain before acting.
2. Read the attempt: `api.exam.read({ attemptId, limit: 30 })`; continue with `nextOffset` until all pages are read. User answers / inputs / dwell / blurs are objective facts — never change a character. `record` is this attempt's answer-record node (an independent HTML attached under the exam; the exam stores only the paper); `record.paths` gives writable paths (`#attemptId.q<index>.result.score|correct|comment`, `.summary`, `.explanation`). Write all grading/explanations via those paths — do not touch exam data and never hand-write data files. For open-book attempts, `matchErrors` / `matchErrorCount` are also objective facts: use them to note which blanks caused repeated mismatches in the summary, but never edit or "clean" them.
3. Handwritten sheets (when attempt has handwrittenImages or answers[].image): rotateSheet if sideways/upside down; previewCrop red-box preview and verify the whole answer is inside (no cut formulas, no neighboring questions), fine-tune and re-preview if needed; cropAnswer to attach to the question.
4. Grade: personally review handwritten content — never grade mechanically; fill recognized answers into `userAnswer`. Objective questions (single / multiple / truefalse) are auto-graded by system exact match: any `score` / `correct` you pass for them is ignored and cannot change the total. Never retry exam.grade to force objective partial credit; write those results as exact-match (full points or 0), and reserve partial-credit logic for subjective fill/short questions. Call `api.exam.grade({ attemptId, passed, summary, results })` once — each item `{ questionId, correct, score, maxScore, comment, userAnswer, by: "agent" }`. After grading, verify the final score and per-question results from `exam.read` result fields when present, or read the answer-record HTML if `result` is omitted; `summary` must match the final system total — never report your own arithmetic.
5. Explanation: `api.exam.explain({ content, attemptId })` writes a detailed step-by-step derivation (Markdown) into the record's explanation (which step went wrong → correct approach → how to avoid next time); after grading/writing, the system re-serializes this document tree into HTML and the answer record is the finished artifact.
6. Wrap up: `api.node.update(targetUuid, { data: { status: passed ? "mastered" : "learning" } })`; deliver total score, pass/fail, 2–3 knowledge points most needing reinforcement, and where explanations are stored, with `delivery.files` for every doc/file node created or updated this round and `delivery.sources: []`; check `deliveryAccepted.attached`.

## Dispatch contract

```yaml
trigger:
  order: 5
  name: Grade exam
  description: Grade + write explanations for wrong answers (runs automatically after submission)
  instruction: >-
    ## Use skill `workflow-exam-grade` ("Grade exam").

    - Target node: {{target}}

    - Attempt record: {{attemptId}} (pass this attemptId for grading and explanations — the learner may submit another paper meanwhile, so without it you may grade the wrong attempt)
  params:
    - target
  runnable: false
agentWorkflow:
  id: exam-grade
  name: Grade exam
  description: Grade one submitted attempt and write explanations for wrong answers; always use the given attemptId and never drifts to the latest attempt; modify only the evaluation layer, never user answer facts.
  params:
    - name: attemptId
      description: Attempt record id to grade; must be passed exactly
    - name: standard
      description: Grading standard; optional
      default: "Award by rubric: key steps correct earns points; do not go soft for effort, and do not nitpick to look strict"
    - name: language
      description: Language for comments and explanations; optional
      default: Chinese (zh-CN)
  todoList:
    - "Single load: task.list / exam.__help() / exam.read({ attemptId: {{attemptId}}, limit: 30 }) / node.list together; read all question pages via nextOffset; answers / inputs / dwell / blurs are read-only facts"
    - "Handwritten answers: only when images exist — rotateSheet upright, previewCrop and verify the whole answer, cropAnswer attach; skip when none"
    - 'Record grades: per "{{standard}}" give correct/score/maxScore/comment/userAnswer; objective questions are auto-graded exact match — agent score is ignored, do not retry to force partial credit; write one exam.grade({ attemptId: {{attemptId}}, passed, summary, results }) call; comments state scoring/point-loss reason; by agent; verify final score from exam.read/record HTML and make summary match system total; no hand-written data files'
    - "Wrong-answer explanations: exam.explain({ attemptId: {{attemptId}}, content }) writes Markdown per question ('which step wrong → correct approach → how to avoid next time') in {{language}}; explain only, never change user answers"
    - "Close and deliver: flag todos via task.list then task.submit; host.send total score, pass/fail, 2–3 knowledge points needing reinforcement, and where explanations are stored; delivery.files for every doc/file node created or updated this round ({ path, action, note? } with @docs/<nodeId> for docs and actual file path for files) and delivery.sources []; check deliveryAccepted.attached; state the graded target is {{attemptId}}"
  order: 2
```