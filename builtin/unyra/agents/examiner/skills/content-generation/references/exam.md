---
id: "exam"
label: "Exam paper"
extensions: [".exam.xml"]
summary: "Exam paper XML: exam → question → stem / option / answer / rubric."
agent: "examiner"
---

## Schema

<exam version="1" kind="test" level="medium" minutes="60" title="Paper title (optional, recommended)">
  <question id="q1" type="single" points="5">
    <stem><![CDATA[Question stem, may include $LaTeX$]]></stem>
    <tags><tag><![CDATA[subject tag]]></tag><tag><![CDATA[knowledge point]]></tag></tags>
    <option id="A"><![CDATA[Option A content]]></option>
    <option id="B"><![CDATA[Option B content]]></option>
    <answer><![CDATA[Option B content]]></answer>
    <rubric><![CDATA[Scoring points / explanation]]></rubric>
  </question>
</exam>

Conventions:
- Root tag exam (also accepts unyra-exam / paper)
- Root attributes: kind = quiz|test|exam; level = easy|medium|hard|extreme; minutes is an integer;
  quizzes are untimed and always resolve to 0 (never write positive minutes for kind="quiz");
  test/exam require minutes >= question count × 2; title is the paper title (optional; when present the canvas renames "Untitled paper" to it)
- Questions may sit directly under root or be wrapped in questions / sections / part; the parser strips wrappers
- question type accepts only single literals: single | multiple | truefalse | fill | short
  (Do not use values the parser does not recognize, such as listening / reading / choice.)
  Defaults to single when omitted; points optional; stem goes in stem (aliases title/text)
- Every question carries 1–4 short topic tags: write <tags><tag>…</tag><tag>…</tag></tags>
  (a direct <tag>…</tag> or tags="a,b" attribute is also accepted)
- Options use option, directly under question or wrapped in options; missing ids are filled as A/B/C…
- Answers use one or more answer tags. For single / multiple choice, answer must repeat the correct
  option **text verbatim** (the option content, not its letter); an option letter is accepted for
  compatibility and converted to the option content. True/false questions write true / false
- Explanations use rubric (aliases explanation / analysis)
- Images use <image><![CDATA[<svg …>…</svg>]]></image>
- Markdown, LaTeX, and SVG inside stems / options / explanations all go in CDATA to avoid escaping

## Guide

Before authoring, read the goal's question bank with `api.exam.bank({ limit: 100 })`; reference existing questions (`id / tags / title / type / options / answer`) to avoid duplicates. New questions written into this paper (including their tags and option contents) are added to the bank automatically (same normalized title + type is refreshed).

{{workflow:exam}}

- Do not write attempt records into XML — attempt records are independent HTML nodes (.html) attached under the exam node.

- Multiple-choice options need at least 2 items with unique ids; single-choice answer includes only one; give a rubric for every question.
- Every question needs 1–4 concise tags (for example subject + knowledge point); do not leave tags empty.
- Objective questions (single / multiple / truefalse) are auto-graded by exact match, all-or-nothing: their rubric must state "Full score only when every selection is correct; no credit for missed, wrong, or extra selections" and must never promise partial credit. Reserve step/partial-credit rubrics for subjective fill / short questions.

## Example

<exam version="1" kind="quiz" level="medium" minutes="0" title="Key limits quiz">
  <question id="q1" type="single" points="1">
    <stem><![CDATA[What is $\lim_{x\to 0}\frac{\sin x}{x}$?]]></stem>
    <tags><tag><![CDATA[limits]]></tag><tag><![CDATA[standard limits]]></tag></tags>
    <option id="A"><![CDATA[0]]></option>
    <option id="B"><![CDATA[1]]></option>
    <option id="C"><![CDATA[Does not exist]]></option>
    <answer><![CDATA[1]]></answer>
    <rubric><![CDATA[Standard limit; direct substitution gives 1.]]></rubric>
  </question>
</exam>

## Validator

XML parseable; question count > 0; options / answers valid
