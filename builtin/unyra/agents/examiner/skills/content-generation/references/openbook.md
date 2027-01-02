---
id: "openbook"
label: "Open-book exam"
extensions: [".open.exam.xml"]
summary: "Open-book paper XML: fill-only questions whose answers are verbatim snippets from the learner's materials."
agent: "examiner"
---

## Schema

<exam version="1" kind="openbook" level="medium" minutes="0" title="Paper title (optional, recommended)">
  <question id="q1" type="fill" points="2">
    <stem><![CDATA[In the materials, the ε-δ definition of a limit requires: for every given ____, there exists a positive number δ.]]></stem>
    <tags><tag><![CDATA[limits]]></tag><tag><![CDATA[ε-δ definition]]></tag></tags>
    <answer><![CDATA[positive number ε]]></answer>
    <rubric><![CDATA[The answer comes verbatim from the material passage "for every given positive number ε"; the blank must match the same contiguous snippet.]]></rubric>
  </question>
</exam>

Conventions:
- Root tag exam (unyra-exam / paper also accepted); kind must be openbook; level = easy|medium|hard|extreme.
- minutes is optional. Omit it or write 0 for an untimed open-book paper; a positive limit is allowed but must be at least question count × 2.
- Every question must be type="fill". No single / multiple / truefalse / short.
- Every question carries 1–4 short topic tags in <tags><tag>…</tag></tags>.
- Every stem contains exactly one blank marker: four underscores `____`. Do not put the blank inside a LaTeX formula or split a formula across it.
- answer holds one or more accepted strings. Each string is a **verbatim, contiguous snippet that literally appears in the learner's source material**. Never paraphrase, summarize, translate, reorder, or "fix" the wording.
- Answers are plain display text: no Markdown (`**`, backticks), no LaTeX (`$`, `\frac`), no line breaks. At least 2 characters.
- rubric explains which material passage contains the answer and why the blank matters; it is also shown after the learner exceeds the mistake limit.
- No options, no images required; if a figure is truly necessary it must be complete SVG in `<image>`, but open-book questions should normally stay text-based.

## Guide

{{workflow:exam}}

Open-book-specific rules (these override the ordinary exam guidance when they conflict):
1. Read the actual learning materials before writing. If the instruction names a teaching document (`doc=`), read `data.teaching` and the file nodes under it. The answers must come from what the learner can open in the app, not from your general knowledge.
2. Build a small source bank first: copy exact sentences / clauses from the materials into `api.relay` (or a local scratch note). Every question must point at one of those copied snippets. If you cannot find a clean snippet, skip the question.
3. **Do not force questions.** If the materials only support 6 good blanks, write 6. Never invent a fact, pad with trivia, or turn a sentence into three artificial blanks just to hit a count. Tell the learner when the material is thin.
4. One blank per question. Pick the smallest phrase that is unambiguous in the material (usually 2–12 characters; a full clause is acceptable when needed). Avoid words that appear everywhere (e.g. "the", "function") and avoid answers shorter than 2 characters.
5. The stem should make the blank answerable by reading the material: quote enough surrounding context, but do not include the answer itself in the stem. Use the material's language.
6. `answer` may contain synonyms only when the material literally contains each variant; otherwise one exact string is best.
7. Write the whole paper in one pass with `api.exam.create({ ..., kind: "openbook" })`. The host writes `.open.exam.xml`; never hand-write the node's `data.exam`.
8. After creation, self-check every question: type is fill, exactly one `____`, answer is a literal snippet from the source bank, no duplicate stems, and every answer is findable in the material. Fix failed items once, then report the paper.

## Example

<exam version="1" kind="openbook" level="medium" minutes="0" title="Open-book practice: definition of a limit">
  <question id="q1" type="fill" points="2">
    <stem><![CDATA[In the materials, the ε-δ definition of a limit requires: for every given ____, there exists a positive number δ such that 0 < |x - x0| < δ implies |f(x) - L| < ε.]]></stem>
    <answer><![CDATA[positive number ε]]></answer>
    <rubric><![CDATA[The material reads "for every given positive number ε there exists a positive number δ"; the answer takes "positive number ε" from it.]]></rubric>
  </question>
  <question id="q2" type="fill" points="2">
    <stem><![CDATA[The materials define "convergence of a sequence" as: there exists ____ such that as n tends to infinity, the sequence's terms approach it.]]></stem>
    <answer><![CDATA[a constant A]]></answer>
    <rubric><![CDATA[The material reads "there exists a constant A such that as n tends to infinity, the terms of the sequence approach A"; the answer takes "a constant A".]]></rubric>
  </question>
</exam>

## Validator

XML parseable; kind is openbook; every question is fill; every stem has exactly one `____`; every answer is non-empty plain text of at least 2 characters, does not contain the blank marker, and is not already written in the stem. The answer must be findable **by eye** in the learner's preview: the main window highlights every literal occurrence, so a paraphrase produces a blank that cannot be filled by picking (the learner can still double-click and type, but that defeats the exercise).