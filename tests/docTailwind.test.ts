/**
 * Document Tailwind runtime (see lib/docTailwind).
 *
 * What is pinned is the **transform itself**, not what Tailwind can generate:
 * - every utility-class selector must carry the scope prefix, and must no longer live inside
 *   @layer utilities (layered rules lose to any unlayered rule; higher specificity after the
 *   wrapper is stripped doesn't help);
 * - theme tokens, @property, @keyframes **must not** be prefixed (prefixed onto :root breaks
 *   dark mode);
 * - candidate class names are collected from the DOM; duplicates count once.
 *
 * The last one is the pipeline's integration test: a real Tailwind compiler is started, to
 * check whether an **app-own token** like bg-paper is recognized — this is the defense against
 * "the prompt tells the model to write bg-paper, but the UI shows a white background".
 */
import { describe, expect, it } from 'vitest'
import { DOC_TW_CLASS, docClassCandidates, docTailwindCss, scopeDocCss } from '../src/lib/docTailwind'

/** Fake document root: only needs getAttribute and querySelectorAll (there is no DOM in node) */
function fakeRoot(classes: string[], nested: string[] = []): Element {
  return {
    getAttribute: (name: string) => (name === 'class' ? classes.join(' ') : null),
    querySelectorAll: () => nested.map((c) => ({ getAttribute: () => c })),
  } as unknown as Element
}

describe('文档 Tailwind · CSS 转换', () => {
  it('工具类去壳加前缀，令牌与关键帧原样留着', () => {
    const input = [
      '@layer theme{',
      ':root, :host {--color-ink: #2e2a25}',
      '}',
      '@layer utilities{',
      '.flex {display: flex}',
      '.md\\:grid-cols-2 {grid-template-columns: repeat(2, minmax(0, 1fr))}',
      '@media (hover: hover) {.hover\\:bg-sunken:hover {background-color: var(--color-sunken)}}',
      ':where(.space-y-2 > :not(:last-child)) {margin-block-start: calc(var(--spacing) * 2)}',
      '}',
      '@keyframes pulse {50% {opacity: .5}}',
      '@property --tw-border-style {syntax: "*"; inherits: false}',
      '@layer properties{',
      '@supports (display: grid) {*, ::before {--tw-border-style: solid}}',
      '}',
    ].join('')

    const out = scopeDocCss(input)
    const scope = '.' + DOC_TW_CLASS + '.' + DOC_TW_CLASS

    // Unwrapped: the product no longer has the utilities layer (the theme / properties layers stay)
    expect(out).not.toContain('@layer utilities')
    expect(out).toContain('@layer theme')
    // Every utility class carries the prefix; escaped class names and pseudo-classes are kept as-is
    expect(out).toContain(scope + ' .flex {display: flex}')
    expect(out).toContain(scope + ' .md\\:grid-cols-2 {')
    expect(out).toContain(scope + ' .hover\\:bg-sunken:hover {')
    // The :where(...)-leading class (space-y / divide-*) also takes the prefix
    expect(out).toContain(scope + ' :where(.space-y-2 > :not(:last-child)) {')
    // Both inside and outside @media get prefixed: the prelude stays unprefixed, the inner rule gets it
    expect(out).toContain('@media (hover: hover) {' + scope + ' ')
    // Tokens live on :root and **must not** be moved into the document scope (moving them there means dark-mode overrides can no longer cover them)
    expect(out).toContain(':root, :host {--color-ink: #2e2a25}')
    // The 50% in keyframes is not a selector; the same holds for @property
    expect(out).toContain('@keyframes pulse {50% {opacity: .5}}')
    expect(out).toContain('@property --tw-border-style {syntax: "*"; inherits: false}')
    expect(out).not.toContain(scope + ' 50%')
  })

  it('选择器列表逐条加前缀，:is() 里的逗号不算分隔', () => {
    const out = scopeDocCss('@layer utilities{.a, :is(.b, .c) {color: red}}')
    const scope = '.' + DOC_TW_CLASS + '.' + DOC_TW_CLASS
    expect(out).toBe(scope + ' .a, ' + scope + ' :is(.b, .c) {color: red}')
  })

  it('第一行是版权注释时，@layer theme 不会被误当成选择器（真实产物的形状）', () => {
    // Tailwind's product looks like this: the copyright comment merges into the rule header of the
    // @layer theme that follows it. Misjudging this costs the whole :root variables block being
    // prefixed and invalidated — bg-paper silently turns transparent.
    const input = [
      '/*! tailwindcss v4.3.3 | MIT License | https://tailwindcss.com */',
      '@layer theme {',
      '  :root, :host {--color-paper: #f5f2eb}',
      '}',
      '@layer utilities {',
      '  /* 工具类也可能带注释 */',
      '  .grid {display: grid}',
      '}',
    ].join('\n')
    const out = scopeDocCss(input)
    expect(out).toContain('@layer theme {')
    expect(out).not.toContain('.moji-doc-tw.moji-doc-tw @layer theme')
    expect(out).toContain(':root, :host {--color-paper: #f5f2eb}')
    // The comment stays in place; utility classes are prefixed as usual
    expect(out).toContain('/* 工具类也可能带注释 */')
    expect(out).toContain('.' + DOC_TW_CLASS + '.' + DOC_TW_CLASS + ' .grid {')
  })

  it('层外冒出来的顶层规则也加前缀（兜底）', () => {
    const out = scopeDocCss('.stray {color: red}')
    expect(out).toBe('.' + DOC_TW_CLASS + '.' + DOC_TW_CLASS + ' .stray {color: red}')
  })
})

describe('文档 Tailwind · 候选类名', () => {
  it('从根与后代身上收类名，重复的只算一个', () => {
    const root = fakeRoot(['moji-doc-tw', 'flex'], ['flex gap-4', 'bg-sunken'])
    expect(docClassCandidates(root)).toEqual(['moji-doc-tw', 'flex', 'gap-4', 'bg-sunken'])
  })
})

describe('文档 Tailwind · 编译', () => {
  it('应用自己的令牌与文档动画都认，产物全部限定在正文里', async () => {
    const css = await docTailwindCss(
      fakeRoot(['grid', 'grid-cols-2', 'gap-4', 'bg-paper', 'text-ink', 'border-line', 'animate-doc-rise']),
    )
    const scope = '.' + DOC_TW_CLASS + '.' + DOC_TW_CLASS
    expect(css).toContain(scope + ' .grid')
    expect(css).toContain('var(--color-paper)')
    // The variable itself must be defined, and it must land on :root (putting it inside the prefixed scope block equals having no definition)
    expect(css).toContain('--color-paper: #f5f2eb')
    expect(css).toMatch(/:root, :host \{[^}]*--color-paper/)
    expect(css).toContain('var(--color-ink)')
    expect(css).toContain('var(--color-line)')
    // Animations in the document-attached theme (see lib/doc-theme.css)
    expect(css).toContain('@keyframes doc-rise')
    expect(css).not.toContain('@layer utilities')
    // Not one unprefixed utility class should leak out
    expect(css).not.toMatch(/(^|\n)\.grid \{/)
  })

  it('一篇没有类名的文档不产出样式', async () => {
    expect(await docTailwindCss(fakeRoot([]))).toBe('')
  })
})
