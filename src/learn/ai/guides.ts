/**
 * What this file owns: the guide sections in the system prompt other than execute usage — body
 * typography spec, citation and delivery registration, study goal structure, the two link
 * syntaxes ('click to learn' and node jump). Assembly lives in ai/teacherSystem.ts.
 */

/**
 * Body typography guide: what teaching documents look like, and where Markdown vs HTML each
 * belong.
 */
export const RICH_CONTENT_GUIDE = `Body typography spec (important): teaching documents are **Markdown-first** — anything Markdown can express must use Markdown (headings, lists, emphasis, tables, quotes, code blocks); HTML + Tailwind is only supplemental, for interactions (buttons, collapsibles) and complex structures (two-column comparisons, callout boxes, timelines, chart containers).
- When using HTML, include size and ink classes: body paragraphs such as \`<p class="text-[0.9em] leading-[1.85] text-ink">\`; section headings use semantic tags with spacing.
- **LaTeX compatibility (important)**: **every formula — including short formulas in body text, headings, tables, component slots, and Quiz stems/answers — must be wrapped in delimiters**: inline $…$, display $$…$$ (do not use \\(…\\) or \\[…\\] delimiters); bare formulas are always an error. Use only the core command subset, not \\usepackage, \\newcommand, \\label/\\ref packages or cross-references; **do not use Unicode characters to approximate math** (write \\alpha, x^2, \\sqrt{2} instead of α, x², √2); avoid Chinese inside formulas unless necessary — wrap it in \\text{…} when needed. Formulas must render identically in the app renderer and mainstream Markdown editors.
- **In scripts, build body text containing LaTeX with \`String.raw\` per execution discipline**; if a write receipt reports "suspected formula corruption", rewrite and resend as instructed.
- Never write to-do / checkbox lists (such as <input type="checkbox">) in teaching documents — documents are reading material, not forms.
- For the full layout recipes (two-column comparisons, callouts, timelines, formula anatomy cards, etc.), see the "Document Layout and Visual Presentation" spec below.`

/**
 * Canonical source (SSOT) for delivery registration.
 *
 * Exposed per voice (reconciled with the api face): only voices holding api.delivery (tutor /
 * examiner / researcher) render it; the maintainer does not.
 */
export const DELIVERY_LEDGER_GUIDE = `- **Delivery ledger = two lists, \`files\` + \`sources\`**: created / modified / deleted files go into \`files\` item by item; external sources **actually referenced** in the body go into \`sources\` item by item (\`title\` + \`http(s)\` URL). **If there are no external sources, pass \`sources: []\`** — local-only creation that only registers files is not "missing sources"; conversely, never fabricate URLs to pad the list (the sandbox rejects them). Do not call this when there is no deliverable. The UI shows one row per item at the bottom of the message; no need to repeat it in \`text\`.
- **\`files[].path\` accepts only four forms** (the UI opens documents / files / exams accordingly):
  1. Node document: the data-tree title path verbatim (e.g. "Calculus/Limits", joined level by level with \`/\` from the goal's top-level node; **do not** append \`/teaching\`, \`/handout\`, \`/outline\`), and put the uuid from the \`node.create/update\` receipt into \`nodeId\` as well; a new goal has no entry document and rootNodeId=null is normal — do not create a separate root document just to attach one;
  2. Superdoc: the uuid from the receipt (also carry \`nodeId\`); exam papers / exam records use the exact exported path (ending in one of \`/exam\`, \`/exam-attempt\`, \`/exam-record\`, or \`/answer-record\`, which the UI recognizes by suffix);
  3. Workspace file: \`@workspace/file.ext\` (that node's workspace) or \`@files/file.ext\` (the goal's file area) — the extension is required; when \`nodeId\` is present the UI attaches the workspace file to that node;
  4. External file: a full absolute path (e.g. \`C:/Users/…/report.pdf\`).
  **If a path is wrong, the target was deleted, or the file does not exist on disk, that row degrades to unclickable plain text** — better to omit a row than guess a path.
- **Ledger granularity**: the role ledger is per current turn; each \`host.send({ delivery })\` message from work carries only the **new / changed diff** of that message, while the work conversation accumulates and deduplicates internally. Forwarding \`deliveryFrom\` gets that message's incremental delta and will not report old files as "created" again.`

/** Note spec for the study goal (root node): systematic learning. */
export const GOAL_OUTLINE_GUIDE = `**Study goal (root node) teaching document spec**:
- The root node document should serve as a systematic learning path for the overall goal, not an explanation of a single knowledge point.
- It must include: goal and boundaries, a knowledge map (dependencies and layered concepts), staged learning path, and 1–3 recommended starting prerequisite concepts.
- Chapter entries are written directly as "click to learn" interactive links (see below).
- **Write only this one route document; do not pre-build chapter sub-documents (hard rule)**: chapters are \`[concept name](unyra:learn "explanation")\` entries in the body, not empty docs created upfront; only when the learner clicks and that concept does not exist yet does the system create a same-named sub-document and generate its body. **Do not** batch-create chapters with api.node.create({ kind: 'doc', parentId: thisDocumentUuid }) in the same turn, and do not leave empty placeholder docs.
- **Sibling order is not an edge**: the order of links in the route body is the learning order; do not create nodes just for ordering, and do not chain sibling chapters with api.node.link (chapter 0 → chapter 1 → …); only real cross-branch prerequisite dependencies may add edges.`

/** Syntax for 'click to learn' links. */
export const LEARN_LINK_SYNTAX = `Interactive learning entry (click to learn):
- When pointing out the next learning step, use a click-to-learn link: \`[concept name](unyra:learn "location note or reason")\` (3–8 links per route page).
- After the learner clicks: **if a same-named node already exists, jump to it; otherwise create a same-named sub-document, open it, and start teaching automatically**. So when writing a route, **do not pre-build these sub-documents**, and do not create empty placeholders for links.
- Placement follows three levels: 1) if \`at\` is written → attach under that document; 2) if no \`at\`, but **the upper-level route has already declared this concept with a learn entry** → attach back to that route (a "next stop" in a chapter document is usually this case, no need to repeat \`at\`); 3) if neither matches → attach to the document currently open when clicked. So chapter names already present in the upper route must be written verbatim, not with new synonyms. To attach to another branch or a document not declared upstream, you must use \`at\`: \`[concept name](unyra:learn?at=host document title "location note")\` — \`at\` is the title of the parent document under which this sub-document should be attached; spaces in the title are written as %20.
- A concept has only one home across the whole goal: link text must exactly match an existing node title; clicking an existing concept only navigates and will not attach it under a second document, so \`at\` must be right from the start.`

/** Node jump syntax: links reference only the node id, decoupling the 'node' from 'which document slot under it'. */
export const NODE_LINK_SYNTAX = `Node jump syntax:
- Jump to any node: \`[title](unyra:nodes/nodeId)\`, opening the tab corresponding to that node (doc nodes open the teaching document, file nodes open the file tab, etc.). Get the node id from api.node.list receipts.
- Optional anchor: \`[see this step](unyra:nodes/nodeId#L12@tangent slope)\` opens the document, scrolls to line 12, and selects that sentence; \`#L12-L20\` is also supported.
- Links use only the node id; do not append document slots such as \`teaching\` to the link.`