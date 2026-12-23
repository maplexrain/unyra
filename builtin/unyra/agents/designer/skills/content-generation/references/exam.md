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
    <option id="A"><![CDATA[Option A]]></option>
    <option id="B"><![CDATA[Option B]]></option>
    <answer>A</answer>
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
  (Chinese aliases "单选 / 多选 / 判断 / 填空 / 简答" also parse; do not use values the parser does not recognize such as listening / reading / choice / 主观题).
  Defaults to single when omitted; points optional; stem goes in stem (aliases title/text)
- Options use option, directly under question or wrapped in options; missing ids are filled as A/B/C…
- Answers use one or more answer tags; true/false questions write true / false
- Explanations use rubric (aliases explanation / analysis)
- Images use <image><![CDATA[<svg …>…</svg>]]></image>
- Markdown, LaTeX, and SVG inside stems / options / explanations all go in CDATA to avoid escaping

## Guide

{{workflow:exam}}

- Do not write attempt records into XML — attempt records are independent HTML nodes (.html) attached under the exam node.

- Multiple-choice options need at least 2 items with unique ids; single-choice answer includes only one; give a rubric for every question.
- Objective questions (single / multiple / truefalse) are auto-graded by exact match, all-or-nothing: their rubric must say "全部选对得分，漏选/错选/多选不得分" in the paper language and must never promise partial credit. Reserve step/partial-credit rubrics for subjective fill / short questions.

## Example

<exam version="1" kind="quiz" level="medium" minutes="0" title="重要极限小测">
  <question id="q1" type="single" points="1">
    <stem><![CDATA[$\lim_{x\to 0}\frac{\sin x}{x}$ 等于？]]></stem>
    <option id="A"><![CDATA[0]]></option>
    <option id="B"><![CDATA[1]]></option>
    <option id="C"><![CDATA[不存在]]></option>
    <answer>B</answer>
    <rubric><![CDATA[重要极限，直接代入得 1。]]></rubric>
  </question>
</exam>

## Validator

XML parseable; question count > 0; options / answers valid
