---
name: Exam creation
description: "Clarify exam type and difficulty, then produce a timed exam paper (params: target)."
aliases: exam, exam-paper, 出卷, 生成试卷
---

0. Start: `api.task.list()`; if `task:null` or `task.status !== "open"`, create a task once with concise todos from the steps below, then flag each as you finish.
1. Scope out what can be examined: read the teaching document (`data.teaching` in sections), materials in file nodes, same-level upper content, plus subject common knowledge. Exam creation only consumes content, never produces it — supplementary teaching, writing documents, and tree adjustments are unrelated to an exam turn. When the document is still empty, choose one of two options: produce a diagnostic paper (around the node title and upper documents), or api.ask "create a diagnostic paper first, or wait until the document is generated?". Never "create a node and fill content first, then create the exam".
2. Reuse fixed attributes, ask only what is missing: inspect the target/shell and dispatch first. If the shell already has `examKind` / `level` / `minutes` (or the dispatch fixes them), keep those values and do not ask again; otherwise call api.ask once for 1) exam type (single-choice: quiz / test / exam), 2) difficulty (easy / medium / hard / extreme), and at most one more "any specific chapter to cover?". Never re-ask values that are already explicit in the live node or dispatch.
3. Set the time limit: quiz is untimed (minutes: 0); others estimate minutes from question count and difficulty, minimum = question count × 2, prefer generous.
4. Verify and create: first judge whether the teaching document and existing materials already contain enough authoritative content. If source verification is needed, use api.web.search for standard question types/formulas and api.fetch 1–2 real papers; skip web steps entirely when the source document already covers the topic completely. On fetch failure/timeout switch source or rely on search snippets — never retry the same URL. Never fabricate subjectively. Scoring convention: objective questions (single / multiple / truefalse) are auto-graded by exact match — all-or-nothing; their rubric must say "全部选对得分，漏选/错选/多选不得分" in the paper language and never promise partial credit. Reserve step/partial-credit rubrics for subjective fill / short questions. Every question still needs answer, rubric (brief explanation for objective), and points. Call `api.exam.create({ title: paper title, kind: "quiz"|"test"|"exam", level: "easy"|"medium"|"hard"|"extreme", minutes: 60, questions: [...] })` in one call — it writes the paper to `.exam.xml` under the target files/ and reuses the canvas empty shell; do not also call `api.node.create({ kind: "exam" })`. Math formulas use LaTeX; questions needing figures include image (complete SVG).
5. Wrap up: tell the user in chat that the exam is generated, list its name and question count, and invite the user to start answering.

## Dispatch contract

```yaml
trigger:
  order: 4
  name: Create exam
  description: Ask type and difficulty, then produce a timed exam paper
  instruction: |-
    ## Use skill `workflow-exam` ("Create exam").
    - Target node: {{target}}
  params:
    - target
  prep: ask
  runnable: true
agentWorkflow:
  id: exam-paper
  name: Generate exam paper
  description: "Create an exam from a teaching document: read the document and question contract, verify authoritative question types, write the whole paper in one pass and self-check. Prefer a diagnostic paper when the document is empty."
  params:
    - name: docId
      description: Document node id serving as the exam basis
    - name: count
      description: Total question count when objectiveCount/subjectiveCount are absent
      default: 10
    - name: objectiveCount
      description: Objective question count (single/multiple/truefalse); optional
      default: null
      optional: true
    - name: subjectiveCount
      description: Subjective question count (fill/short); optional
      default: null
      optional: true
    - name: examKind
      description: "Exam type: quiz / test / exam; optional"
      default: test
    - name: level
      description: "Difficulty: easy / medium / hard / extreme; optional"
      default: medium
    - name: focus
      description: Knowledge points or chapters to focus on; optional
      default: Cover core knowledge points and common pitfalls
    - name: language
      description: Question language; optional
      default: Chinese (zh-CN)
    - name: minutes
      description: Time limit; optional; auto estimates from question count and difficulty (quiz always 0)
      default: auto
    - name: examId
      description: Existing blank exam node id; omit when none exists
      default: new (create a blank exam shell under docId)
  todoList:
    - 'Single load: task.list / node.list / node.get({{docId}}) / node.help("exam") / userInfo.get; read data.teaching and exam contract; write testable points and question contract to api.tmp'
    - 'Exam plan and verification: use "{{focus}}", {{objectiveCount}} objective + {{subjectiveCount}} subjective (else {{count}}), {{examKind}}, {{level}}, {{language}}; reuse explicit shell/dispatch attributes without re-asking; empty doc → diagnostic paper; search/fetch real exams only when source verification is needed (1 quick round, 5s fetch timeout, no URL retry); attach cited source child file nodes under {{docId}}; write questions and answers to api.tmp'
    - 'Write the paper in one pass: compute minutes by actual question count (quiz 0; non-quiz at least count × 2); create exam via node.create (title, parentId={{docId}}, data.examKind/level/minutes/questions) or node.update an existing shell; objective rubric all-or-nothing ("all correct earns full score; missed, wrong, or extra selections get none"); returned id/kind is the assertion'
    - 'Local self-check: verify counts match objectiveCount/subjectiveCount (else total {{count}}), every question has stem/answer/explanation/score, no duplicates, focus coverage, LaTeX, SVG for geometry; fix only failed items once'
    - 'Close and deliver: flag todos via task.list then task.submit; host.send exam id, name, types, count, difficulty, time limit; delivery: { files: [{ path: "@docs/<exam uuid>" (or actual .exam.xml path), action: "created" }], sources: [] }; check deliveryAccepted.attached; invite learner to start without copying the paper'
  order: 1
```