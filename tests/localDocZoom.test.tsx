// @vitest-environment happy-dom
/**
 * .tex 阅读页签的 Ctrl + 滚轮缩放：曾经整条预览链路都没有挂 wheel 监听，
 * 且 LaTeX 渲染器里的字号是写死的 px，即使改了 --doc-scale 也纹丝不动。
 * 这里盯住两件事：监听确实挂在预览区、且滚一格真的会把外观设置里的系数改大。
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

/** 一万节点级的讲义在真实文档里很常见：这里用 1600 段验证大文档也逐格实时落字号 */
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

/** 等缩放用的那一帧：hook 把同一帧的滚轮格数合并后落字号 */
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

/** 最小正文结构：复刻 NodeNote 里 rootRef / scrollRef / bodyRef 的三层，不挂重渲染。 */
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

/** happy-dom 的 WheelEvent 构造器还不认 ctrlKey，手动补上真实浏览器里会有的值 */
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

    // 编辑态的分栏预览也常驻在 DOM 里（hidden），这里要的是阅读态那一块
    const preview = host.querySelector<HTMLElement>('.print-flat .note-preview')
    expect(preview).toBeTruthy()

    // 不按 Ctrl：事件不拦、字号不动
    const plain = wheel(preview!, -100, false)
    expect(plain.defaultPrevented).toBe(false)
    expect(getAppearance().docScale).toBe(1)

    // Ctrl + 滚轮：拦下浏览器缩放，落一格到外观设置；字号在事件里就先写进 DOM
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
    // 正文现在是分片挂载：首片先出来，其余在空闲时补，等整篇落定再验大文档
    await vi.waitFor(
      () => expect(preview!.getElementsByTagName('*').length).toBeGreaterThan(1500),
      { timeout: 5000, interval: 25 },
    )

    // 一格一帧：正文立刻跟着变，不攒到松手（DOM 变量在 wheel 里就已经改掉）
    wheel(preview!, -100, true)
    expect(preview!.style.getPropertyValue('--doc-scale')).toBe('1.07')
    await flushFrame()
    expect(getAppearance().docScale).toBeCloseTo(1.07, 5)

    wheel(preview!, -100, true)
    expect(preview!.style.getPropertyValue('--doc-scale')).toBe('1.145')
    await flushFrame()
    expect(getAppearance().docScale).toBeCloseTo(1.145, 5)

    // 同一帧里连来三格：合并成一次 setAppearance，仍然是一帧后可见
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
    // 当前页签在事件里直接写；另一片常驻正文靠外观订阅在同一帧跟上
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
    // happy-dom 的 DOMPurify 会把最外层 .latex-document 剥掉，正文标题仍在；
    // 真实 Chromium 下这层壳会保留，CSS 的 zoom 规则挂的就是它（见 latexRender 测试）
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
