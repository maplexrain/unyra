---
name: Exam creation
description: "Clarify exam type and difficulty, then produce a timed exam paper or an open-book fill paper (params: target)."
aliases: exam, exam-paper
---

0. Start: `api.task.list()`; if `task:null` or `task.status !== "open"`, create a task once with concise todos from the steps below, then flag each as you finish.
1. Scope out what can be examined: read the teaching document (`data.teaching` in sections), materials in file nodes, same-level upper content, plus subject common knowledge. Exam creation only consumes content, never produces it — supplementary teaching, writing documents, and tree adjustments are unrelated to an exam turn. When the document is still empty, choose one of two options: produce a diagnostic paper (around the node title and upper documents), or api.ask "create a diagnostic paper first, or wait until the document is generated?". Never "create a node and fill content first, then create the exam".
2. Reuse fixed attributes, ask only what is missing: inspect the target/shell and dispatch first. If the shell already has `examKind` / `level` / `minutes` (or the dispatch fixes them), keep those values and do not ask again; otherwise call api.ask once for 1) exam type (single-choice: quiz / test / exam / openbook), 2) difficulty (easy / medium / hard / extreme), and at most one more "any specific chapter to cover?". Never re-ask values that are already explicit in the live node or dispatch.
3. Set the time limit: quiz is untimed (minutes: 0); openbook is untimed by default (0) unless the learner explicitly asks for a limit; other types estimate minutes from question count and difficulty, minimum = question count × 2, prefer generous.
4. Check the goal's question bank before authoring: call `api.exam.bank({ limit: 100 })` and read the existing flat questions (`id / tags / title / type / options / answer`). Reference them when choosing scope and difficulty, and avoid repeating a question already in the bank unless the task explicitly asks for it. When the paper is generated, its questions are added to the bank automatically; questions already present (same title + type) get their options / tags refreshed, so no separate bank write is needed. Verify and create: first judge whether the teaching document and existing materials already contain enough authoritative content. If source verification is needed, use api.web.search for standard question types/formulas and api.fetch 1–2 real papers; skip web steps entirely when the source document already covers the topic completely. On fetch failure/timeout switch source or rely on search snippets — never retry the same URL. Never fabricate subjectively. Every question must include `tags`: 1–4 short topic / knowledge-point labels (the same tags show on the paper and in the question bank). Scoring convention: objective questions (single / multiple / truefalse) are auto-graded by exact match — all-or-nothing; for single / multiple, `answer` lists the correct option text verbatim (option content, not A/B/C letters; letter input is tolerated but normalized); their rubric must state "Full score only when every selection is correct; no credit for missed, wrong, or extra selections" and never promise partial credit. Reserve step/partial-credit rubrics for subjective fill / short questions. Every question still needs answer, tags, rubric (brief explanation for objective), and points. Call `api.exam.create({ title: paper title, kind: "quiz"|"test"|"exam"|"openbook", level: "easy"|"medium"|"hard"|"extreme", minutes: 60, questions: [...] })` in one call — it writes the paper to `.exam.xml` (or `.open.exam.xml` for openbook) under the target files/ and reuses the canvas empty shell; do not also call `api.node.create({ kind: "exam" })`. Math formulas use LaTeX; questions needing figures include image (complete SVG).

   Open-book paper (`kind:"openbook"`) is a different contract: read `content-generation/references/openbook.md` first. Every question is `type:"fill"`, every stem contains exactly one `____` blank, and every answer is a verbatim contiguous snippet from the learning materials. Build a source bank of exact sentences before writing; if the materials only support 6 good blanks, write 6 — never invent facts or split one sentence into artificial blanks to pad the count. Answers must be plain display text (no Markdown / LaTeX), at least 2 characters, and must literally appear in a material preview the learner can open.
5. Wrap up: tell the user in chat that the exam is generated, list its name and question count, and invite the user to start answering.

## Dispatch contract

```yaml
trigger:
  order: 4
  name: Create exam
  description: Ask type and difficulty, then produce a timed exam paper or an open-book fill paper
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
      description: "Exam type: quiz / test / exam / openbook; optional"
      default: test
    - name: level
      description: "Difficulty: easy / medium / hard / extreme; optional"
      default: medium
    - name: focus
      description: Knowledge points or chapters to focus on; optional
      default: Cover core knowledge points and common pitfalls
    - name: language
      description: Question language; optional
      defaultFrom: profile.language
    - name: minutes
      description: Time limit; optional; auto estimates from question count and difficulty (quiz / openbook default 0)
      default: auto
    - name: examId
      description: Existing blank exam node id; omit when none exists
      default: new (create a blank exam shell under docId)
  todoList:
    - 'Single load: task.list / node.list / node.get({{docId}}) / node.help("exam") / api.exam.bank({ limit: 100 }) / userInfo.get; read data.teaching and exam contract; note existing bank questions to avoid duplicates; write testable points and question contract to api.relay'
    - 'Exam plan and verification: use "{{focus}}", {{objectiveCount}} objective + {{subjectiveCount}} subjective (else {{count}}), {{examKind}}, {{level}}, {{language}}; reuse explicit shell/dispatch attributes without re-asking; openbook → fill-only + verbatim material snippets (read content-generation/references/openbook.md, never pad questions); empty doc → diagnostic paper; search/fetch real exams only when source verification is needed (1 quick round, 5s fetch timeout, no URL retry); attach cited source child file nodes under {{docId}}; write questions and answers to api.relay'
    - 'Write the paper in one pass: compute minutes by actual question count (quiz / openbook 0 by default; other non-quiz at least count × 2); call api.exam.create({ title, kind, level, minutes, questions }) so the host writes .exam.xml / .open.exam.xml and absorbs the canvas shell (never hand-write data.exam or create a second exam node); objective rubric all-or-nothing ("all correct earns full score; missed, wrong, or extra selections get none"); openbook answers must be literal material snippets; returned id/kind is the assertion'
    - 'Local self-check: verify counts match objectiveCount/subjectiveCount (else total {{count}}), every question has stem/tags/answer/explanation/score (single/multiple answer is the option text verbatim, never a letter), no duplicates, focus coverage, LaTeX, SVG for geometry; fix only failed items once'
    - 'Close and deliver: flag todos via task.list then task.submit; host.send exam id, name, types, count, difficulty, time limit; delivery: { files: [{ path: "@docs/<exam uuid>" (or actual .exam.xml path), action: "created" }], sources: [] }; check deliveryAccepted.attached; invite learner to start without copying the paper'
  order: 1
```
