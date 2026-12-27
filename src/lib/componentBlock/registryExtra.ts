/**
 * The newer layout components of the design resources (Takeaway / Example / Terms).
 *
 * They live outside `registry.ts` on purpose: that file is already close to the file-size gate's soft
 * threshold, and a component signature is pure data that adds nothing to the registry's logic. The
 * array is spread into BUILTIN_DOC_COMPONENTS, so to every caller they are ordinary built-ins — same
 * list, same lookup, same aliases.
 *
 * Renderers: `renderersExtra.ts`; styles: `styles/doc-components.css`.
 */

import type { DocumentComponentDef } from './registry'

export const EXTRA_LAYOUT_COMPONENTS: DocumentComponentDef[] = [
  {
    id: 'takeaway',
    tag: 'Takeaway',
    name: 'Key takeaways list',
    description: 'Numbered list of the conclusions a section leaves behind; each point may carry a bold lead-in',
    category: 'callout',
    source: 'builtin',
    markdown: ['title', 'point'],
    attrs: [
      { name: 'title', description: 'Eyebrow title (defaults to "Key takeaways")' },
      { name: 'tone', description: 'Accent colour: seal | ok | warn | info | violet | ink', default: 'seal' },
    ],
    slots: [
      { name: 'title', description: 'Eyebrow title' },
      { name: 'point', description: 'One key point (attr title = optional bold lead-in; body is the point itself)' },
    ],
    example: `<Takeaway title="Key takeaways">
  <div #point>Entropy never decreases spontaneously in an isolated system.</div>
  <div #point title="Direction of heat flow">Heat moves spontaneously from hot to cold, never the other way.</div>
</Takeaway>`,
  },
  {
    id: 'example',
    tag: 'Example',
    name: 'Worked example',
    description: 'Problem statement on top with the reasoning and the answer folded below, so the learner can try first',
    category: 'quiz',
    source: 'builtin',
    markdown: ['title', 'problem', 'idea', 'answer'],
    attrs: [
      { name: 'title', description: 'Example title (optional)' },
      { name: 'eyebrow', description: 'Eyebrow label (defaults to "Worked example")' },
      { name: 'tone', description: 'Accent colour: seal | ok | warn | info | violet | ink', default: 'seal' },
    ],
    slots: [
      { name: 'title', description: 'Example title' },
      { name: 'problem', description: 'Problem statement' },
      { name: 'idea', description: 'Reasoning / approach revealed when the fold is opened' },
      { name: 'answer', description: 'Answer and derivation revealed when the fold is opened' },
    ],
    example: `<Example title="Monotone convergence">
  <div #problem>Show that a bounded monotone sequence converges.</div>
  <div #idea>Use the completeness of the real numbers: the set of terms has a supremum.</div>
  <div #answer>Let $s = \\sup\\{a_n\\}$; for any $\\varepsilon > 0$ pick $N$ with $s - \\varepsilon < a_N \\le s$, then monotonicity gives $s - \\varepsilon < a_n \\le s$ for every $n \\ge N$.</div>
</Example>`,
  },
  {
    id: 'terms',
    tag: 'Terms',
    name: 'Glossary table',
    description: 'Two-column glossary: the term (with an optional English equivalent) on the left, its meaning on the right',
    category: 'layout',
    source: 'builtin',
    markdown: ['title', 'term'],
    attrs: [
      { name: 'title', description: 'Eyebrow title (optional)' },
    ],
    slots: [
      { name: 'title', description: 'Eyebrow title' },
      { name: 'term', description: 'Glossary row (attrs: name = the term, en = English equivalent); body is the meaning' },
    ],
    example: `<Terms title="Key terms">
  <div #term name="Entropy" en="Entropy">A measure of how many microscopic states a system can take at the same energy.</div>
  <div #term name="Isolated system" en="Isolated system">A system that exchanges neither matter nor energy with its surroundings.</div>
</Terms>`,
  },
]
