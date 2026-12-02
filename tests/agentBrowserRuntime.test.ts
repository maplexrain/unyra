/**
 * Agent Browser 会话池的纯逻辑用例：后台会话、owner 隔离、控制权、viewport、
 * 以及 target=_blank 的 guest 归属。不依赖真实 Electron webview。
 */
import { describe, expect, it, vi } from 'vitest'
import { AgentBrowserRuntime, type AgentBrowserWebview } from '../src/learn/web/agentBrowser'
import type { AgentBrowserOwner } from '../src/learn/web/agentBrowser'

function fakeWebview(result: unknown = { ok: true }) {
  let wcId = 71
  const executeJavaScript = vi.fn(async () => result)
  const capturePage = vi.fn(async () => ({ toDataURL: () => 'data:image/png;base64,AAAA' }))
  const wv: AgentBrowserWebview = {
    executeJavaScript,
    capturePage,
    getWebContentsId: () => wcId,
  }
  return { wv, executeJavaScript, capturePage, setWcId: (id: number) => (wcId = id) }
}

async function openWithFake(
  runtime: AgentBrowserRuntime,
  owner: AgentBrowserOwner,
  url: string,
  result: unknown = { ok: true },
) {
  const opening = runtime.open(owner, url)
  await Promise.resolve()
  const session = runtime.list(owner).find((s) => s.url === url)
  expect(session).toBeTruthy()
  const fake = fakeWebview(result)
  runtime.registerWebview(session!.sessionId, fake.wv)
  runtime.handleWebviewEvent(session!.sessionId, 'dom-ready')
  runtime.handleWebviewEvent(session!.sessionId, 'did-stop-loading')
  await opening
  return { sessionId: session!.sessionId, ...fake }
}

const OWNER: AgentBrowserOwner = { goalId: 'g1', role: 'researcher', roleName: '调研龟', conversationId: 'cv:researcher:g1' }

describe('AgentBrowserRuntime', () => {
  it('open 不创建 docArea 页签，只生成 b: 会话；tabs 可按 owner 列出并隔离', async () => {
    const runtime = new AgentBrowserRuntime()
    const { sessionId } = await openWithFake(runtime, OWNER, 'https://example.com/a')
    expect(sessionId.startsWith('b:')).toBe(true)

    const tabs = runtime.list(OWNER)
    expect(tabs).toHaveLength(1)
    expect(tabs[0]).toMatchObject({
      sessionId,
      url: 'https://example.com/a',
      owner: OWNER,
      active: true,
    })

    const other = runtime.list({ ...OWNER, role: 'tutor', conversationId: 'cv:tutor:g1' })
    expect(other).toEqual([])
  })

  it('重复打开同一 owner/URL 会复用会话，不重复创建', async () => {
    const runtime = new AgentBrowserRuntime()
    const first = await openWithFake(runtime, OWNER, 'https://example.com/a')
    const opening = runtime.open(OWNER, 'https://example.com/a')
    await opening
    expect(runtime.list(OWNER)).toHaveLength(1)
    expect(runtime.list(OWNER)[0].sessionId).toBe(first.sessionId)
  })

  it('控制权交给用户后，agent 的下一次动作会等待；交还后继续执行', async () => {
    const runtime = new AgentBrowserRuntime()
    const { sessionId, executeJavaScript } = await openWithFake(runtime, OWNER, 'https://example.com/a', { ok: 'executed' })

    runtime.setControl(sessionId, 'user')
    const pending = runtime.execute(sessionId, 'return 1', '读取正文')
    await new Promise((r) => setTimeout(r, 30))
    expect(executeJavaScript).not.toHaveBeenCalled()
    expect(runtime.get(sessionId)?.phase).toBe('waiting_user')

    runtime.setControl(sessionId, 'agent')
    await expect(pending).resolves.toEqual({ ok: 'executed' })
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
    expect(runtime.get(sessionId)?.actions.at(-1)?.label).toBe('读取正文')
  })

  it('viewport 只记录当前展示矩形；关闭会话会清掉 展示页/viewport', async () => {
    const runtime = new AgentBrowserRuntime()
    const { sessionId } = await openWithFake(runtime, OWNER, 'https://example.com/a')
    runtime.showSession(sessionId)
    runtime.setViewport(sessionId, { x: 12, y: 34, width: 480, height: 600 }, true)
    expect(runtime.getSnapshot().viewport).toMatchObject({ sessionId, visible: true, rect: { x: 12, y: 34 } })

    runtime.close(sessionId)
    expect(runtime.getSnapshot().sessions).toEqual([])
    expect(runtime.getSnapshot().shownSessionId).toBeNull()
    expect(runtime.getSnapshot().viewport).toBeNull()
  })

  it('guest 归属可反查 owner，target=_blank 不会落到用户页签', async () => {
    const runtime = new AgentBrowserRuntime()
    const { sessionId, wv } = await openWithFake(runtime, OWNER, 'https://example.com/a')
    runtime.rememberGuest(sessionId, wv)
    expect(runtime.ownerForGuest(71)).toEqual(OWNER)
    expect(runtime.ownerForGuest(999)).toBeNull()
  })

  it('关闭网页页不关会话，并把用户接管交还给智能体', async () => {
    const runtime = new AgentBrowserRuntime()
    const { sessionId } = await openWithFake(runtime, OWNER, 'https://example.com/a')
    runtime.showSession(sessionId)
    runtime.setControl(sessionId, 'user')
    runtime.hideSession()
    expect(runtime.getSnapshot().shownSessionId).toBeNull()
    expect(runtime.get(sessionId)).toMatchObject({ control: 'agent' })
  })

  it('activeFor 取 owner 的活动会话，不受当前展示页影响', async () => {
    const runtime = new AgentBrowserRuntime()
    const first = await openWithFake(runtime, OWNER, 'https://example.com/a')
    const second = await openWithFake(runtime, OWNER, 'https://example.com/b')
    runtime.setActive(second.sessionId)
    runtime.showSession(first.sessionId)
    runtime.setActive(second.sessionId)
    expect(runtime.activeFor(OWNER)).toMatchObject({ sessionId: second.sessionId, active: true })
  })

  /*
   * 后台截图：会话没被「网页」页摆上屏幕时，灰掉的 webview 不产帧，capturePage 只回空图。
   * 这里盯两条：后台走主进程 CDP 那一路、前台仍走元素自己的 capturePage。
   */
  it('后台会话（未展示）截图改走主进程抓图，不依赖 webview 产帧', async () => {
    const runtime = new AgentBrowserRuntime()
    const { sessionId, wv, capturePage } = await openWithFake(runtime, OWNER, 'https://example.com/a')
    const hostCapture = vi.fn(async () => ({
      ok: true as const,
      dataUrl: 'data:image/png;base64,BBBB',
      width: 640,
      height: 480,
    }))
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = { unyraNative: { web: { capture: hostCapture } } }
    try {
      const shot = await runtime.capturePage(sessionId, { x: 4, y: 8, width: 200, height: 120 })
      expect(hostCapture).toHaveBeenCalledWith(71, { x: 4, y: 8, width: 200, height: 120 })
      expect(capturePage).not.toHaveBeenCalled()
      expect(shot.toDataURL()).toBe('data:image/png;base64,BBBB')
      expect(shot.getSize?.()).toEqual({ width: 640, height: 480 })
    } finally {
      ;(globalThis as { window?: unknown }).window = prevWindow
    }
    expect(wv.getWebContentsId?.()).toBe(71)
  })

  it('前台可见的会话仍走 webview.capturePage，不必绕主进程', async () => {
    const runtime = new AgentBrowserRuntime()
    const { sessionId, capturePage } = await openWithFake(runtime, OWNER, 'https://example.com/a')
    runtime.showSession(sessionId)
    runtime.setViewport(sessionId, { x: 10, y: 20, width: 640, height: 480 }, true)
    const hostCapture = vi.fn(async () => ({ ok: true as const, dataUrl: 'data:,', width: 1, height: 1 }))
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = { unyraNative: { web: { capture: hostCapture } } }
    try {
      const shot = await runtime.capturePage(sessionId)
      expect(capturePage).toHaveBeenCalledTimes(1)
      expect(hostCapture).not.toHaveBeenCalled()
      expect(shot.toDataURL()).toBe('data:image/png;base64,AAAA')
    } finally {
      ;(globalThis as { window?: unknown }).window = prevWindow
    }
  })

})
