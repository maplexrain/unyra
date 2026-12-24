---
id: "openbook"
label: "开卷考试"
extensions: [".open.exam.xml"]
summary: "Open-book paper XML: fill-only questions whose answers are verbatim snippets from the learner's materials."
agent: "examiner"
---

## Schema

<exam version="1" kind="openbook" level="medium" minutes="0" title="Paper title (optional, recommended)">
  <question id="q1" type="fill" points="2">
    <stem><![CDATA[资料中，极限的 ε-δ 定义要求：对任意给定的____，都存在正数 δ。]]></stem>
    <answer><![CDATA[正数 ε]]></answer>
    <rubric><![CDATA[答案来自资料原文「对任意给定的正数 ε」，填空处应选到同一个连续片段。]]></rubric>
  </question>
</exam>

Conventions:
- Root tag exam (unyra-exam / paper also accepted); kind must be openbook; level = easy|medium|hard|extreme.
- minutes is optional. Omit it or write 0 for an untimed open-book paper; a positive limit is allowed but must be at least question count × 2.
- Every question must be type="fill". No single / multiple / truefalse / short.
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
4. One blank per question. Pick the smallest phrase that is unambiguous in the material (usually 2–12 characters; a full clause is acceptable when needed). Avoid words that appear everywhere (e.g. "的", "函数", "the") and avoid answers shorter than 2 characters.
5. The stem should make the blank answerable by reading the material: quote enough surrounding context, but do not include the answer itself in the stem. Use the material's language.
6. `answer` may contain synonyms only when the material literally contains each variant; otherwise one exact string is best.
7. Write the whole paper in one pass with `api.exam.create({ ..., kind: "openbook" })`. The host writes `.open.exam.xml`; never hand-write the node's `data.exam`.
8. After creation, self-check every question: type is fill, exactly one `____`, answer is a literal snippet from the source bank, no duplicate stems, and every answer is findable in the material. Fix failed items once, then report the paper.

## Example

<exam version="1" kind="openbook" level="medium" minutes="0" title="极限定义开卷练习">
  <question id="q1" type="fill" points="2">
    <stem><![CDATA[资料中，极限的 ε-δ 定义要求：对任意给定的____，都存在正数 δ，使得当 0 < |x - x0| < δ 时，|f(x) - L| < ε。]]></stem>
    <answer><![CDATA[正数 ε]]></answer>
    <rubric><![CDATA[资料原文为「对任意给定的正数 ε，都存在正数 δ」，答案取其中的「正数 ε」。]]></rubric>
  </question>
  <question id="q2" type="fill" points="2">
    <stem><![CDATA[资料把「数列收敛」定义为：存在____，使得当 n 趋于无穷时，数列的项趋于它。]]></stem>
    <answer><![CDATA[常数 A]]></answer>
    <rubric><![CDATA[资料原文「存在常数 A，使得当 n 趋于无穷时，数列的项趋于 A」，答案取「常数 A」。]]></rubric>
  </question>
</exam>

## Validator

XML parseable; kind is openbook; every question is fill; every stem has exactly one `____`; every answer is non-empty plain text of at least 2 characters, does not contain the blank marker, and is not already written in the stem. The answer must be findable **by eye** in the learner's preview: the main window highlights every literal occurrence, so a paraphrase produces a blank that cannot be filled by picking (the learner can still double-click and type, but that defeats the exercise).