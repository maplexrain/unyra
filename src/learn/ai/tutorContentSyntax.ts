/**
 * Domain syntax SSOT for the tutor work: teaching entry points inside Markdown, root-node
 * structure, and rich-media animation. Component signatures are fetched on demand through
 * api.design.component.*; the outer layer wraps this in `<content_syntax>` via workSystem.
 */
export const TUTOR_CONTENT_SYNTAX_GUIDE = [
  '### 1. Interactive links, jumps, and root-node learning structure',
  '- Title naming: titles name only the knowledge point, a short noun phrase (2–12 chars); never add information-free prefixes/suffixes ("Chapter X / Section X / Topic X / Course / Tutorial / Study Notes / Deep Dive / Complete Guide / Explained in One Article / Understand X with Me") or forced numbering/brackets. `description` explains; the title does not speak for it.',
  '- Click-to-learn (declares a child document): `[concept name](unyra:learn "why it sits here")` (3–8 per route page). Legal only when the target belongs under the host: this route\'s chapters (no `at`), or an explicit host `[concept](unyra:learn?at=host%20doc%20title "why")`. Using learn for a sibling, cousin or already-homed node attaches a duplicate under the current chapter — the commonest structural bug. Link text must match an existing node title.',
  '- Node jumps/anchors (reference an existing node, creates nothing): `[title](unyra:nodes/nodeId)` or title path `[title](unyra:nodes/parent title/node title)` (titles/ids may mix; every segment must be a real child from `node.list`); append `#L12@tangent slope` or `#L12-L20` for lines. Never append slots like `teaching`. Pick by relationship: `unyra:learn` declares "belongs under that document"; `unyra:nodes/…` only opens an existing node.',
  '- Prerequisite terms are click-to-learn entries (required): wrap every prerequisite noun phrase as `[term](unyra:learn "why it must come first")` — never plain text or a bare `unyra:nodes/…` link; 3–6 truly non-skippable terms.',
  '- Check for an existing handout first (required): `api.node.search("<term>|<synonym>", { kind: "doc" })`, compare titles/tags, then `api.node.get` candidates and compare `data.teaching`: same scope/depth → never duplicate; deliver the existing document by reference (`text` names `[title](unyra:nodes/<id>)`, no new node, no `files` entry). Different aspect or shallower → generate.',
  '- Root node (study goal) document spec: a systematic path — goal and boundaries, knowledge map, staged path, and 1–3 starting prerequisite concepts (`unyra:learn`).',
  '- Chapters use only learn entries; never pre-build sub-documents: write only this route body; never batch-create chapter docs or empty placeholders. When the learner clicks a missing concept, the system creates its same-named sub-document. UI-created empty shell exception: fill that existing node directly with `node.update`.',
  '- Sibling chapters are not chained: link order is the learning order; never create layout nodes or call `api.node.link(chapter0, chapter1)`; only explicit cross-branch prerequisites may add edges.',
  '',
  '### 2. Rich-media animation',
  '- At most 1–2 animations per screen, only to serve explanation. Prefer built-in classes `animate-doc-fade`, `animate-doc-rise`, `animate-doc-grow` (with `origin-bottom`), `animate-doc-draw` (with `pathLength="1"` `stroke-dasharray="1"`).',
  '- SVG SMIL: `<animate>` / `<animateTransform>` / `<animateMotion>` / `<set>` (`repeatCount="indefinite"` for loops); use concrete colors or `currentColor` for `fill`/`stroke`. Inline CSS: unique prefix per selector (e.g. `.moji-demo-xxx`); keep HTML well closed, otherwise fall back to Markdown.',
].join('\n')
