// @vitest-environment happy-dom
/**
 * Ctrl + wheel zoom for the .tex reading tab: the whole preview chain once had no wheel listener,
 * and the LaTeX renderer's font size was hard-coded px, so changing --doc-scale did nothing.
 * This pins two things: the listener is actually attached to the preview area, and one wheel step really increases the factor in appearance settings.
 */
import { act, createElement, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const TEX = String.raw`\documentclass{article}
\title{测试讲义}
\begin{document}
\section{第一节}
这是一段用于缩放测试的正文。
\end{document}`

/** A 10k-node handout is common in real docs: here 1600 sections verify a large document still applies font sizes cell-by-cell in real time */
const BIG_MD = Array.from({ length: 1600 }, (_, i) => `第 ${i} 段，用来把节点数堆过阈值。`).join('\n\n')

vi.mock('../src/lib/localFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/localFiles')>()),
  readLocalFile: async (path: string) => ({
    ok: true,
    content: path.toLowerCase().endsWith('.md') ? BIG_MD : TEX,
  }),
  readLocalMediaFile: async () => ({ ok: false, error: 'not media' }),
}))

import LocalDoc from '../src/components/learn/LocalDoc'
import LiveSplitPreview from '../src/components/learn/editor/LiveSplitPreview'
import { useDocZoom } from '../src/components/learn/note/useDocView'
import { getAppearance, setAppearance, useAppearance } from '../src/lib/appearance'

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** Wait one frame for zoom: the hook merges wheel steps in the same frame before applying the font size */
async function flushFrame() {
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  })
}

function Harness({ path = 'C:/tmp/paper.tex' }: { path?: string }) {
  const { docScale } = useAppearance()
  return createElement(LocalDoc, {
    path,
    view: 'preview',
    scale: docScale,
    onDraft: () => {},
    saving: false,
    onMissing: () => {},
  })
}

/** Minimal body structure: mirrors the three rootRef / scrollRef / bodyRef layers in NodeNote, without re-rendering hooks. */
function BareZoom() {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  useDocZoom({ rootRef, bodyRef, scrollRef })
  return createElement(
    'div',
    { ref: rootRef },
    createElement(
      'div',
      { ref: scrollRef },
      createElement('div', { ref: bodyRef, className: 'note-preview' }, '正文'),
    ),
  )
}

/** happy-dom's WheelEvent constructor does not recognize ctrlKey yet, so manually add the value a real browser would set */
function wheel(el: HTMLElement, deltaY: number, ctrl: boolean): WheelEvent {
  const e = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true })
  if (ctrl) Object.defineProperty(e, 'ctrlKey', { value: true })
  act(() => el.dispatchEvent(e))
  return e
}

describe('本地文档与分栏预览的 Ctrl+滚轮缩放', () => {
  beforeEach(() => {
    act(() => setAppearance({ ...getAppearance(), docScale: 1 }))
  })
  afterEach(() => {
    act(() => setAppearance({ ...getAppearance(), docScale: 1 }))
  })

  it('Ctrl + 滚轮会放大正文，且普通滚轮不抢', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(createElement(Harness)))
    await flush()
    await flush()

    // The edit-mode split preview also lives permanently in the DOM (hidden); here we want the reading-mode block
    const preview = host.querySelector<HTMLElement>('.print-flat .note-preview')
    expect(preview).toBeTruthy()

    // Without Ctrl: event not intercepted, font size unchanged
    const plain = wheel(preview!, -100, false)
    expect(plain.defaultPrevented).toBe(false)
    expect(getAppearance().docScale).toBe(1)

    // Ctrl + wheel: intercept browser zoom, apply one step to appearance settings; the font size is written into the DOM during the event
    const zoom = wheel(preview!, -100, true)
    expect(zoom.defaultPrevented).toBe(true)
    expect(preview!.style.getPropertyValue('--doc-scale')).toBe('1.07')
    await flushFrame()
    expect(getAppearance().docScale).toBeCloseTo(1.07, 5)
    expect(preview!.style.getPropertyValue('--doc-scale')).toBe('1.07')

    act(() => root.unmount())
    host.remove()
  })

  it('大文档也逐格实时落地，同一帧里的多格只排一次', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(createElement(Harness, { path: 'C:/tmp/big.md' })))
    await flush()
    await flush()

    const preview = host.querySelector<HTMLElement>('.print-flat .note-preview')
    expect(preview).toBeTruthy()
    // The body now mounts in chunks: the first chunk appears first, the rest fill in when idle; wait for the whole thing to settle before verifying the big document
    await vi.waitFor(
      () => expect(preview!.getElementsByTagName('*').length).toBeGreaterThan(1500),
      { timeout: 5000, interval: 25 },
    )

    // One step per frame: the body changes immediately, not accumulated until release (the DOM variable is already changed inside wheel)
    wheel(preview!, -100, true)
    expect(preview!.style.getPropertyValue('--doc-scale')).toBe('1.07')
    await flushFrame()
    expect(getAppearance().docScale).toBeCloseTo(1.07, 5)

    wheel(preview!, -100, true)
    expect(preview!.style.getPropertyValue('--doc-scale')).toBe('1.145')
    await flushFrame()
    expect(getAppearance().docScale).toBeCloseTo(1.145, 5)

    // Three steps in one frame: merged into one setAppearance, still visible after one frame
    wheel(preview!, -100, true)
    wheel(preview!, -100, true)
    wheel(preview!, -100, true)
    await flushFrame()
    expect(getAppearance().docScale).toBeGreaterThan(1.39)
    expect(preview!.closest('.print-flat')!.textContent).toContain('140%')

    act(() => root.unmount())
    host.remove()
  })

  it('一个页签缩放后，常驻的另一个页签同一帧跟上', async () => {
    const hosts = [document.createElement('div'), document.createElement('div')]
    const roots = hosts.map((host) => {
      document.body.appendChild(host)
      const root = createRoot(host)
      act(() => root.render(createElement(BareZoom)))
      return root
    })
    await flush()
    await flush()

    const first = hosts[0].querySelector<HTMLElement>('.note-preview')!
    const second = hosts[1].querySelector<HTMLElement>('.note-preview')!
    expect(first.style.getPropertyValue('--doc-scale')).toBe('1')
    expect(second.style.getPropertyValue('--doc-scale')).toBe('1')

    wheel(first, -100, true)
    // The current tab is written directly in the event; the other permanent body catches up in the same frame via the appearance subscription
    expect(first.style.getPropertyValue('--doc-scale')).toBe('1.07')
    await flushFrame()
    expect(second.style.getPropertyValue('--doc-scale')).toBe('1.07')

    roots.forEach((root) => act(() => root.unmount()))
    hosts.forEach((host) => host.remove())
  })

  it('编辑器的 .tex 分栏预览也走同一套缩放', async () => {
    localStorage.removeItem('moji:split-preview:zoom-tex')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() =>
      root.render(
        createElement(LiveSplitPreview, {
          value: TEX,
          ext: '.tex',
          storageKey: 'zoom-tex',
          children: createElement('div', null, 'EDITOR'),
        }),
      ),
    )
    await flush()

    const preview = host.querySelector<HTMLElement>('.note-preview')
    expect(preview).toBeTruthy()
    // happy-dom's DOMPurify strips the outermost .latex-document, but the body heading stays;
    // in real Chromium this shell is kept, and the CSS zoom rule attaches to it (see the latexRender test)
    expect(preview!.querySelector('.latex-heading')).toBeTruthy()
    const zoom = wheel(preview!, -100, true)
    expect(zoom.defaultPrevented).toBe(true)
    await flushFrame()
    expect(getAppearance().docScale).toBeCloseTo(1.07, 5)
    expect(preview!.style.getPropertyValue('--doc-scale')).toBe('1.07')

    act(() => root.unmount())
    host.remove()
  })
})
