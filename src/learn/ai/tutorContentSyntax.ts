/**
 * Domain syntax SSOT for the tutor work: keeps only teaching entry points inside the
 * Markdown ecosystem, root-node learning structure, and rich-media animations.
 *
 * Function graphs, charts, AIQA, video collections, source citations, and PISC have moved
 * to the design-resource document component directory; their domain syntax is no longer
 * maintained in the prompt. The agent fetches signatures via
 * `api.design.component.list/get` before use. The outer layer wraps this in
 * `<content_syntax>` via workSystem; the constant itself carries no tag.
 *
 * Group-node topology and tag rules were removed in the 2026-12-20 slimming: they live once
 * in `<execution_rules>` of the work base, with the full topology in `api.node.help("group")`.
 */
export const TUTOR_CONTENT_SYNTAX_GUIDE = [
  '### 1. Interactive links, jumps, and root-node learning structure',
  '- Title naming: document titles name only the knowledge point itself, preferably a short noun phrase of 2–12 characters that tells at a glance what will be learned; never add information-free prefixes or suffixes such as "Chapter X / Section X / Topic X / Course / Tutorial / Study Notes / Deep Dive / Complete Guide / Explained in One Article / Understand X with Me", and do not force numbering, title brackets, or slogans for neatness. `description` explains; the title does not speak for it.',
  '- Click-to-learn entry: `[concept name](unyra:learn "location note or reason")` (3–8 per route page). On click, an existing same-named node is opened; otherwise a new one is created and generated. Placement follows three levels: if `at` is given, attach under that document; if `at` is omitted but the upper-level route already declared this concept, attach back to the upper level (a "next stop" in a chapter document belongs here — no need to repeat `at`); only if neither matches does it attach to the current document. To attach to another branch or a document not declared upstream, you must write `at`: `[concept name](unyra:learn?at=host document title "note")` (write spaces in the title as `%20`). A concept is globally unique; link text must match the existing node title.',
  '- Node jumps and anchors: `[title](unyra:nodes/nodeId)` opens the tab for that node; to target a line or sentence, write `unyra:nodes/nodeId#L12@tangent slope` (also supports `#L12-L20`). Links accept only the node id; never append document slots such as `teaching`.',
  '- Root node (study goal) document spec: it must be a systematic path rather than a single-point explanation, including goal and boundaries, knowledge map, staged path, and 1–3 starting prerequisite concepts (using `unyra:learn` entries).',
  '- Chapters use only learn entries; never pre-build sub-documents (hard rule): when first creating a root document or parent teaching document, write only this one route body and declare chapters with `[chapter name](unyra:learn "why it is placed here")`; never batch-create chapters with `api.node.create({ kind: \'doc\', parentId: thisDocumentUuid })`, and never create empty placeholder docs. Only when the learner clicks a concept that does not exist yet does the system create a same-named sub-document and generate its body. Learner/UI-created shell exception: an empty same-named target node may already exist because the learner clicked a UI button or "Start lecture" — that node is a UI target (not a pre-built chapter), so fill that node directly with node.update; do not create a second node. If unsure, note the gap in the delivery and let the role decide whether to dispatch again.',
  '- Sibling chapters neither create nodes nor chain: the link order in the route body is the learning order; do not create nodes for layout, and never chain siblings with `api.node.link(chapter0, chapter1)`; only explicit cross-branch prerequisite dependencies may add edges.',
  '',
  '### 2. Rich-media animation (≤1–2 per screen, only to serve explanation)',
  '- Prefer built-in utility classes: `animate-doc-fade`, `animate-doc-rise`, `animate-doc-grow` (with `origin-bottom`), `animate-doc-draw` (with `pathLength="1"` `stroke-dasharray="1"`).',
  '- SVG SMIL: use `<animate>` / `<animateTransform>` / `<animateMotion>` / `<set>` (add `repeatCount="indefinite"` for looping); use concrete colors or `currentColor` for `fill`/`stroke` so both light and dark themes work.',
  '- Inline CSS: every selector inside `<style>` must use a unique prefix (such as `.moji-demo-xxx`) to prevent style leakage. HTML must be well closed; if unsure, fall back to Markdown.',
].join('\n')