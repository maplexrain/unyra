/**
 * What this file owns: the guide sections in the system prompt other than execute usage — body
 * typography spec, citation and delivery registration, study goal structure. Assembly lives in
 * ai/teacherSystem.ts.
 *
 * The two in-document link syntaxes (`unyra:learn` / `unyra:nodes`) are **not** here: they live
 * once in ai/tutorContentSyntax (rendered as `<content_syntax>` by workSystem). A second copy in
 * this file once drifted from it and taught the 'learn to a sibling' shape; do not bring it back.
 */

/**
 * Body typography guide: what teaching documents look like, and where Markdown vs HTML each
 * belong.
 */
export const RICH_CONTENT_GUIDE = `Body typography spec (important): teaching documents are Markdown-first — anything Markdown can express must use Markdown (headings, lists, emphasis, tables, quotes, code blocks); HTML + Tailwind is only supplemental, for interactions (buttons, collapsibles) and complex structures (two-column comparisons, callout boxes, timelines, chart containers).
- When using HTML, include size and ink classes: body paragraphs such as \`<p class="text-[0.9em] leading-[1.85] text-ink">\`; section headings use semantic tags with spacing.
- LaTeX compatibility (important): every formula — including short formulas in body text, headings, tables, component slots, and Quiz stems/answers — must be wrapped in delimiters: inline $…$, display $$…$$ (do not use \\(…\\) or \\[…\\] delimiters); bare formulas are always an error. Use only the core command subset, not \\usepackage, \\newcommand, \\label/\\ref packages or cross-references; do not use Unicode characters to approximate math (write \\alpha, x^2, \\sqrt{2} instead of α, x², √2); avoid Chinese inside formulas unless necessary — wrap it in \\text{…} when needed. Formulas must render identically in the app renderer and mainstream Markdown editors.
- In scripts, build body text containing LaTeX with \`String.raw\` per execution discipline; if a write receipt reports "suspected formula corruption", rewrite and resend as instructed.
- Never write to-do / checkbox lists (such as <input type="checkbox">) in teaching documents — documents are reading material, not forms.
- For the full layout recipes (two-column comparisons, callouts, timelines, formula anatomy cards, etc.), see the "Document Layout and Visual Presentation" spec below.`

/**
 * Canonical source (SSOT) for delivery registration.
 *
 * Exposed per voice (reconciled with the api face): only voices holding api.delivery (tutor /
 * examiner / researcher) render it; the maintainer does not.
 */
export const DELIVERY_LEDGER_GUIDE = `- Delivery ledger = two lists, \`files\` + \`sources\`: created / modified / deleted files go into \`files\` item by item; external sources actually used by the body go into \`sources\` item by item (\`title\` + \`http(s)\` URL). Used means the definition, formula, data or wording came from it, or it settled a fact you were unsure of — searching, opening or skimming a page is not use, and a loosely related citation misleads the learner, so leave it out of both \`sources\` and the topology. Each cited source also gets its \`file\` node (\`fileKind: "web"\`, the url) under the teaching document that uses it. If there are no external sources, pass \`sources: []\` — local-only creation that only registers files is not "missing sources"; conversely, never fabricate URLs to pad the list (the sandbox rejects them). Do not call this when there is no deliverable. The UI shows one row per item at the bottom of the message; no need to repeat it in \`text\`.
- \`files[].path\` is a real path only (the content browser decides which viewer opens it; no nodeId field, no type guessing):
  1. Teaching document: \`@docs/<nodeId>\` (the teaching doc node uuid from the \`node.create/update\` receipt);
  2. Goal file: the actual receipt path after reading back (\`@files/<file>\`; superdoc \`.sdoc.html\`, classroom \`.lesson.xml\`, exam \`.exam.xml\` and record HTML all use their real file path) or \`@goal/<file>\` for files under the goal root;
  3. External file outside the goal: a full absolute path (e.g. \`C:/Users/…/report.pdf\`);
  4. Node-only artifact with no local file (e.g. \`fileKind: "web"\` source file node): \`@docs/<nodeId>\` (the content browser resolves it by node id).
  Title paths (e.g. \`Calculus/Limits\`), bare uuids, type suffixes (\`/teaching\`, \`/exam\`), \`@workspace/…\` and \`@workspaces/…\` are not delivery paths and are rejected. If a path is wrong, the target was deleted, or the file does not exist on disk, that row degrades to unclickable plain text — better to omit a row than guess a path.
- Ledger granularity: the role ledger is per current turn; each \`host.send({ delivery })\` message from work carries only the new / changed diff of that message, while the work conversation accumulates and deduplicates internally. Forwarding \`deliveryFrom\` gets that message's incremental delta and will not report old files as "created" again.`

/** Note spec for the study goal (root node): systematic learning. */
export const GOAL_OUTLINE_GUIDE = `Study goal (root node) teaching document spec:
- The root node document should serve as a systematic learning path for the overall goal, not an explanation of a single knowledge point.
- It must include: goal and boundaries, a knowledge map (dependencies and layered concepts), staged learning path, and 1–3 recommended starting prerequisite concepts (each wrapped as a click-to-learn \`unyra:learn\` entry).
- Chapter entries are written directly as "click to learn" interactive links (the link syntax lives in the content-syntax guide, not here).
- Write only this one route document; do not pre-build chapter sub-documents (hard rule): chapters are \`[concept name](unyra:learn "explanation")\` entries in the body, not empty docs created upfront; only when the learner clicks and that concept does not exist yet does the system create a same-named sub-document and generate its body. Do not batch-create chapters with api.node.create({ kind: 'doc', parentId: thisDocumentUuid }) in the same turn, and do not leave empty placeholder docs.
- Sibling order is not an edge: the order of links in the route body is the learning order; do not create nodes just for ordering, and do not chain sibling chapters with api.node.link (chapter 0 → chapter 1 → …); only real cross-branch prerequisite dependencies may add edges.`