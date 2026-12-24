// @vitest-environment node
/**
 * Side-pane layout: the app-page stage spans the whole cell while only the left column is the
 * app page. If the panel stayed clickable across the split, the invisible (transparent) panel
 * would sit above the side pane's document and eat every click there — the reported "副栏内容
 * 点不动" bug. Pin the CSS contract: panel ignores pointers, the left chat layer takes them.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../src/styles/app-page.css', import.meta.url), 'utf8')

describe('app page pointer rules in side-pane split', () => {
  it('面板本身不吃指针，左列 chat layer 重新接管', () => {
    expect(css).toMatch(
      /\[data-doc-split\]\s+\[data-app-page-stage\]\s+\.moji-app-page\s*\{[^}]*pointer-events:\s*none/,
    )
    expect(css).toMatch(
      /\[data-doc-split\]\s+\[data-app-page-stage\]\s+\.moji-app-page\s+\.moji-chat-layer\[data-doc-left\]\s*\{[^}]*pointer-events:\s*auto/,
    )
  })

  it('普通形态整页可点（否则设置/词条页会点不动）', () => {
    expect(css).toMatch(/\.moji-app-page\s*\{[^}]*pointer-events:\s*auto/)
  })
})