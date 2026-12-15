import type {
  BrowserClickResult,
  BrowserEvalResult,
  BrowserFillResult,
  BrowserIndexResult,
  BrowserInspectOpts,
  BrowserInspectResult,
  BrowserOps,
  BrowserPressResult,
  BrowserQueryOpts,
  BrowserQueryResult,
  BrowserScreenshotOpts,
  BrowserScrollResult,
  BrowserTabInfo,
  BrowserTarget,
  BrowserTextResult,
  BrowserTypeOpts,
  BrowserTypeResult,
  BrowserWaitForOpts,
  BrowserWaitForResult,
  BrowserToImageOpts,
  BrowserToImageResult,
  BrowserToMarkdownOpts,
  BrowserToMarkdownResult,
} from '../../agent/sandbox/types'
import type { LearnStore, TabRef, WebTabMeta } from '../types'
import { findTab, focusedGroup, groupIdOfTab } from '../groups'
import { normalizeWebInput } from '../webUrl'
import { buildRuntimeExecScript } from './browserRuntimeScript'
import { webviewOf } from './webviewRegistry'
import { isElectron, native } from '../../lib/native'
import { saveScreenshot } from '../screenshots'
import {
  forgetAgentWebTab,
  isAgentWebTabOf,
  listAgentWebTabs,
  noteAgentWebTab,
  preferredAgentWebTab,
  type AgentBrowserOwner,
} from './agentWebTabs'

/**
 * Host implementation of browser.* (the real body of api.browser.* in the sandbox; see
 * BrowserOps in agent/sandbox/types). Covers web tab lifecycle (open / tabs / activate / close)
 * and basic read/write (index / text / inspect / click / fill / press / scroll).
 */
export interface BrowserCapturedImage {
  dataUrl: string
  width: number
  height: number
}

export interface BrowserDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  /** Open a web tab (url normalized inside); returns the tab id */
  openWebTab: (url: string) => string
  activateTab: (tabId: string) => void
  closeTab: (groupId: string, tabId: string, mode: 'self', opts?: { confirm?: boolean }) => void
  /** Live info for web tabs (real title / loading state); the latest copy on every render */
  webMeta: Record<string, WebTabMeta>
  /** Execute JavaScript in the given web guest environment (guest) and get the return value */
  execJs?: (tabId: string, script: string) => Promise<unknown>
  /**
   * Open / reuse one agent browser tab (agentId is the scope id).
   * `revealed` says whether it was really placed in the side bar; for non-agent pages it lands
   * silently.
   */
  openAgentWebTab?: (agentId: string, url: string) => { tabId: string; revealed: boolean }
  /** Wait for the tab to mount guest; it works without it, but read/write right after open may hit an unmounted state */
  waitAgentWebTabReady?: (tabId: string) => Promise<boolean>
}

type WebTabRef = Extract<TabRef, { kind: 'web' }>

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

async function stitchSlicesToDataUrl(
  slices: Array<{ dataUrl: string; width: number; height: number }>,
  totalWidth: number,
  totalHeight: number,
  format: 'png' | 'jpeg' = 'png',
  quality = 0.92,
): Promise<string> {
  if (slices.length === 0) return ''
  if (slices.length === 1) return slices[0].dataUrl

  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, totalWidth)
    canvas.height = Math.max(1, totalHeight)
    const ctx = canvas.getContext('2d')
    if (ctx) {
      let currentY = 0
      for (const slice of slices) {
        if (!slice.dataUrl) continue
        await new Promise<void>((resolve) => {
          const img = new Image()
          img.onload = () => {
            try {
              ctx.drawImage(img, 0, currentY, slice.width, slice.height)
            } catch (e) {}
            currentY += slice.height
            resolve()
          }
          img.onerror = () => {
            currentY += slice.height
            resolve()
          }
          img.src = slice.dataUrl
        })
      }
      try {
        return canvas.toDataURL(format === 'jpeg' ? 'image/jpeg' : 'image/png', quality)
      } catch (e) {}
    }
  }
  return slices[0].dataUrl
}

export function makeBrowserOps(deps: BrowserDeps, goalId?: string, owner?: AgentBrowserOwner): BrowserOps {
  /**
   * Agent mode and 'user viewing web' mode share the same batch of docArea web tabs; agent mode
   * adds only two gates:
   * 1. Only parse tabs with `owner:'agent' && agentId === owner.agentId`;
   * 2. Tabs opened land in that agent's dedicated webview partition (see WebPage /
   *    shared/agentWebScope).
   * So browser.* cannot reach user web pages, nor other agents.
   */
  const agentMode = Boolean(owner)
  const agentId = owner?.agentId ?? ''

  const titleOf = (tabId: string, ref: WebTabRef): string =>
    deps.webMeta?.[tabId]?.title ?? (ref.url ? hostOf(ref.url) : '（起始页）')

  /** User web tab: look up by tabId; without one, take the web tab the focus slot is currently viewing */
  const resolveUserTab = (tabId?: string): { tabId: string; ref: WebTabRef } => {
    const s = deps.getLatest()
    if (tabId) {
      const tab = findTab(s.docArea, tabId)
      if (!tab || tab.ref.kind !== 'web') {
        throw new Error('没有这个网页页签：' + tabId + '。先 api.browser.tabs() 看一眼存活的页签。')
      }
      return { tabId, ref: tab.ref }
    }
    const group = focusedGroup(s.docArea)
    const tab = group?.tabs.find((t) => t.id === group.active)
    if (!tab || tab.ref.kind !== 'web') {
      throw new Error('当前焦点格中没有正在浏览的网页页签。先 api.browser.tabs() 查看存活页签，或显式传入 tabId。')
    }
    return { tabId: tab.id, ref: tab.ref }
  }

  /** Agent tab: explicit id must belong to this scope; omitted -> activity index / focus slot / newest one */
  const resolveAgentTab = (tabId?: string): { tabId: string; ref: WebTabRef } => {
    const s = deps.getLatest()
    if (tabId) {
      const tab = findTab(s.docArea, tabId)
      if (!tab || tab.ref.kind !== 'web' || !isAgentWebTabOf(tab.ref, agentId)) {
        throw new Error(
          '这不是当前智能体作用域的浏览器页签：' +
            tabId +
            '。智能体只能管理自己 api.browser.open 出来的页签，先 api.browser.tabs() 看一眼。',
        )
      }
      return { tabId, ref: tab.ref }
    }
    const preferred = preferredAgentWebTab(s, agentId)
    if (!preferred) {
      throw new Error('还没有这个智能体的浏览器页签。先 api.browser.open("https://…") 开一个。')
    }
    return { tabId: preferred.tab.id, ref: preferred.tab.ref }
  }

  const resolveTarget = (tabId?: string): { tabId: string; ref: WebTabRef } =>
    agentMode ? resolveAgentTab(tabId) : resolveUserTab(tabId)

  /** Execute code in the page guest process and get the return value */
  const executeInPage = async <T>(tabId: string | undefined, fnCall: string): Promise<T> => {
    const script = buildRuntimeExecScript(fnCall)
    try {
      const { tabId: resolvedId } = resolveTarget(tabId)
      if (deps.execJs) return (await deps.execJs(resolvedId, script)) as T

      const wv = webviewOf(resolvedId)
      if (wv && typeof wv.executeJavaScript === 'function') {
        return (await wv.executeJavaScript(script)) as T
      }

      throw new Error('未能连接到网页执行环境（网页页签未挂载或已销毁）：' + resolvedId)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : (typeof err === 'object' && err !== null ? JSON.stringify(err) : String(err))
      throw new Error(msg)
    }
  }

  const captureTarget = async (
    target: { tabId: string },
    rect?: { x: number; y: number; width: number; height: number },
  ): Promise<BrowserCapturedImage | null> => {
    const wv = webviewOf(target.tabId)
    if (wv && typeof (wv as any).capturePage === 'function') {
      try {
        const img = await (wv as any).capturePage(rect)
        if (img && typeof img.toDataURL === 'function' && !img.isEmpty?.()) {
          const size = img.getSize?.() ?? { width: 0, height: 0 }
          return { dataUrl: img.toDataURL(), width: size.width, height: size.height }
        }
      } catch {
        // Hidden / not painted: capturePage throws or returns an empty image; fall back to CDP
      }
    }
    // Hidden / not painted: capturePage throws or returns an empty image; force a frame via main-process CDP
    if (!isElectron() || !wv || typeof (wv as any).getWebContentsId !== 'function') return null
    const res = await native().web.capture((wv as any).getWebContentsId(), rect)
    return res.ok ? { dataUrl: res.dataUrl, width: res.width, height: res.height } : null
  }

  return {
    async open(url) {
      const target = normalizeWebInput(url)
      if (!target) throw new Error('要给出网址：api.browser.open("https://…")')
      if (agentMode) {
        if (!deps.openAgentWebTab) throw new Error('当前宿主没有接上智能体浏览器页签通道')
        const opened = deps.openAgentWebTab(agentId, target)
        noteAgentWebTab(agentId, opened.tabId)
        const ready = deps.waitAgentWebTabReady ? await deps.waitAgentWebTabReady(opened.tabId) : true
        return {
          tabId: opened.tabId,
          sessionId: opened.tabId,
          url: target,
          note: !ready
            ? '页签已落进页签栏，但页面还没加载完；稍等一下再 api.browser.tabs() / index() 取内容。'
            : opened.revealed
              ? '已在副栏打开这枚智能体浏览器页签。'
              : '已静默开在页签栏，不打断当前阅读；切到智能体页就能看到。',
        }
      }
      const tabId = deps.openWebTab(target)
      return {
        tabId,
        url: target,
      }
    },
    tabs() {
      const s = deps.getLatest()
      if (agentMode) {
        const activeId = preferredAgentWebTab(s, agentId)?.tab.id ?? null
        return {
          tabs: listAgentWebTabs(s, agentId).map(({ tab, groupId }) => ({
            tabId: tab.id,
            url: tab.ref.url,
            title: titleOf(tab.id, tab.ref),
            active: tab.id === activeId,
            group: groupId,
            source: 'agent' as const,
            agentId,
            ...(tab.ref.goalId ? { goalId: tab.ref.goalId } : {}),
          })),
        }
      }
      const out: BrowserTabInfo[] = []
      for (const g of s.docArea.groups) {
        for (const t of g.tabs) {
          if (t.ref.kind !== 'web') continue
          const fileNodeId = t.ref.fileNodeId
          const fileNode = fileNodeId ? s.nodes[fileNodeId] : undefined
          out.push({
            tabId: t.id,
            url: t.ref.url,
            title: titleOf(t.id, t.ref),
            active: g.active === t.id,
            group: g.id,
            source: fileNodeId ? 'fileNode' : 'user',
            ...(fileNodeId ? { fileNodeId } : {}),
            ...(fileNode?.title ? { fileNodeTitle: fileNode.title } : {}),
            ...(t.ref.goalId ? { goalId: t.ref.goalId } : {}),
          })
        }
      }
      return { tabs: out }
    },
    activate(tabId) {
      if (agentMode) {
        resolveAgentTab(tabId)
        noteAgentWebTab(agentId, tabId)
        return { ok: true }
      }
      if (!groupIdOfTab(deps.getLatest().docArea, tabId)) {
        throw new Error('没有这个网页页签：' + tabId + '。先 api.browser.tabs() 看一眼存活的页签。')
      }
      deps.activateTab(tabId)
      return { ok: true }
    },
    close(tabId) {
      const ids = Array.isArray(tabId) ? tabId : [tabId]
      for (const id of ids) {
        const { tabId: resolved } = resolveTarget(id)
        const group = groupIdOfTab(deps.getLatest().docArea, resolved)
        if (!group) {
          throw new Error('没有这个网页页签：' + id + '。先 api.browser.tabs() 看一眼存活的页签。')
        }
        deps.closeTab(group, resolved, 'self', { confirm: false })
        if (agentMode) forgetAgentWebTab(agentId, resolved)
      }
      return { ok: true }
    },
    async index(tabId, opts) {
      return executeInPage<BrowserIndexResult>(tabId, `window.__agentIndex(${JSON.stringify(opts ?? {})})`)
    },
    async text(tabId, target: BrowserTarget, opts) {
      return executeInPage<BrowserTextResult>(tabId, `window.__agentText(${JSON.stringify(target)}, ${JSON.stringify(opts ?? {})})`)
    },
    async inspect(tabId, target: BrowserTarget, opts?: BrowserInspectOpts) {
      return executeInPage<BrowserInspectResult>(tabId, `window.__agentInspect(${JSON.stringify(target)}, ${JSON.stringify(opts ?? {})})`)
    },
    async click(tabId, target: BrowserTarget, opts) {
      const sBefore = deps.getLatest()
      const tabsBefore = sBefore.docArea.groups.flatMap((g) => g.tabs).map((t) => t.id)
      const r = await executeInPage<BrowserClickResult>(
        tabId,
        `window.__agentClick(${JSON.stringify(target)}, ${JSON.stringify(opts ?? {})})`,
      )
      if (opts?.waitAfterMs && opts.waitAfterMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, opts.waitAfterMs))
      }
      /*
       * target=_blank is intercepted by the main process and pushed back to the renderer; the agent
       * tab receives it back into the same scope (see onOpenTab in useTabOpening). Here the before and
       * after tab sets are compared, and the newly opened one is filled back into openedTabId — the
       * two paths (user tab / agent tab) share semantics, with no background session branch left.
       */
      const sAfter = deps.getLatest()
      const tabsAfter = sAfter.docArea.groups.flatMap((g) => g.tabs).map((t) => t.id)
      const newTabId = tabsAfter.find((id) => !tabsBefore.includes(id))
      if (newTabId) {
        r.openedTabId = newTabId
        r.navigated = true
      }
      return r
    },
    async fill(tabId, target: BrowserTarget, text: string, opts) {
      return executeInPage<BrowserFillResult>(
        tabId,
        `window.__agentFill(${JSON.stringify(target)}, ${JSON.stringify(text)}, ${JSON.stringify(opts ?? {})})`,
      )
    },
    async type(tabId, target: BrowserTarget, text: string, opts?: BrowserTypeOpts) {
      return executeInPage<BrowserTypeResult>(
        tabId,
        `window.__agentType(${JSON.stringify(target)}, ${JSON.stringify(text)}, ${JSON.stringify(opts ?? {})})`,
      )
    },
    async press(tabId, key: string, target?: BrowserTarget) {
      return executeInPage<BrowserPressResult>(
        tabId,
        `window.__agentPress(${JSON.stringify(key)}, ${JSON.stringify(target ?? null)})`,
      )
    },
    async scroll(tabId, opts) {
      return executeInPage<BrowserScrollResult>(tabId, `window.__agentScroll(${JSON.stringify(opts ?? {})})`)
    },
    async query(tabId, selector: string, opts?: BrowserQueryOpts) {
      return executeInPage<BrowserQueryResult>(
        tabId,
        `window.__agentQuery(${JSON.stringify(selector)}, ${JSON.stringify(opts ?? {})})`,
      )
    },
    async waitFor(tabId, targetOrText: string, opts?: BrowserWaitForOpts) {
      return executeInPage<BrowserWaitForResult>(
        tabId,
        `window.__agentWaitFor(${JSON.stringify(targetOrText)}, ${JSON.stringify(opts ?? {})})`,
      )
    },
    async screenshot(tabId, opts?: BrowserScreenshotOpts) {
      if (opts?.target !== undefined && opts?.target !== null && opts?.target !== '') {
        return this.toImage(tabId, opts.target, opts)
      }
      const target = resolveTarget(tabId)
      try {
        const nativeImg = await captureTarget(target)
        if (nativeImg) {
          const dataUrl = nativeImg.dataUrl
          const s = deps.getLatest()
          const saveGoalId = goalId || s.goals?.[0]?.id
          if (saveGoalId) {
            const saved = await saveScreenshot(deps.getLatest, deps.set, saveGoalId, dataUrl, opts?.name || '网页截图')
            if (saved.ok) {
              return {
                ok: true,
                uuid: saved.image.id,
                path: saved.image.rel,
                url: 'moji:static/' + saved.image.id,
                width: nativeImg.width,
                height: nativeImg.height,
              }
            }
          }
          return { ok: true, url: dataUrl.slice(0, 50) + '...', width: nativeImg.width, height: nativeImg.height }
        }
        return { ok: true, url: 'webview:captured' }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err)
        return { ok: false, error: msg }
      }
    },
    async toImage(tabId, target: BrowserTarget, opts?: BrowserToImageOpts): Promise<BrowserToImageResult> {
      const resolved = resolveTarget(tabId)
      const pinnedId = resolved.tabId
      if (!webviewOf(resolved.tabId) && !deps.execJs) {
        return { ok: false, error: '未找到网页视图实例（页签可能未激活或未渲染）' }
      }

      // 1. Prepare the capture session: penetrate Shadow DOM, remove occlusion (anti-occlusion), compute coordinates and size
      const prep = await executeInPage<{
        ok: boolean
        token?: string
        directDataUrl?: string
        docLeft?: number
        docTop?: number
        totalWidth?: number
        totalHeight?: number
        padding?: number
        full?: boolean
        viewportW?: number
        viewportH?: number
        tag?: string
        error?: string
      }>(pinnedId, `window.__agentPrepareElementCapture(${JSON.stringify(target)}, ${JSON.stringify(opts ?? {})})`)

      if (!prep || !prep.ok) {
        return { ok: false, error: prep?.error || '准备元素截图失败' }
      }

      const s = deps.getLatest()
      const saveGoalId = goalId || s.goals?.[0]?.id
      const imgName = opts?.name || (prep.tag ? `DOM元素截图 [${prep.tag}]` : 'DOM元素长图')

      // 2. If it is a canvas etc. that natively produces a lossless image
      if (prep.directDataUrl) {
        if (saveGoalId) {
          const saved = await saveScreenshot(deps.getLatest, deps.set, saveGoalId, prep.directDataUrl, imgName)
          if (saved.ok) {
            return {
              ok: true,
              uuid: saved.image.id,
              path: saved.image.rel,
              url: 'moji:static/' + saved.image.id,
              width: prep.totalWidth,
              height: prep.totalHeight,
              tag: prep.tag,
              slices: 1,
            }
          }
        }
        return {
          ok: true,
          url: prep.directDataUrl.slice(0, 50) + '...',
          width: prep.totalWidth,
          height: prep.totalHeight,
          tag: prep.tag,
          slices: 1,
        }
      }

      const token = prep.token!
      try {
        const totalHeight = prep.totalHeight || 300
        const viewportH = prep.viewportH || 800
        const isSingle = totalHeight <= viewportH || opts?.full === false

        // 3. Single-screen height or no long-image expansion: single capture
        if (isSingle) {
          const sliceInfo = await executeInPage<{
            ok: boolean
            rect: { x: number; y: number; width: number; height: number }
            error?: string
          }>(pinnedId, `window.__agentGetCaptureSlice(${JSON.stringify(token)}, 0)`)

          const nativeImg = await captureTarget(resolved, sliceInfo?.rect)

          if (nativeImg) {
            const dataUrl = nativeImg.dataUrl
            if (saveGoalId) {
              const saved = await saveScreenshot(deps.getLatest, deps.set, saveGoalId, dataUrl, imgName)
              if (saved.ok) {
                return {
                  ok: true,
                  uuid: saved.image.id,
                  path: saved.image.rel,
                  url: 'moji:static/' + saved.image.id,
                  width: nativeImg.width || prep.totalWidth,
                  height: nativeImg.height || totalHeight,
                  tag: prep.tag,
                  slices: 1,
                }
              }
            }
            return {
              ok: true,
              url: dataUrl.slice(0, 50) + '...',
              width: nativeImg.width || prep.totalWidth,
              height: nativeImg.height || totalHeight,
              tag: prep.tag,
              slices: 1,
            }
          }
          return { ok: true, url: 'webview:captured', width: prep.totalWidth, height: totalHeight, tag: prep.tag, slices: 1 }
        }

        // 4. Multi-screen overlong article: segmented scroll capture, stitched seamlessly into a long image
        const slices: Array<{ dataUrl: string; width: number; height: number }> = []
        let currentOffsetY = 0
        const maxLoops = 60
        let loop = 0

        while (currentOffsetY < totalHeight && loop < maxLoops) {
          loop++
          const sliceInfo = await executeInPage<{
            ok: boolean
            rect: { x: number; y: number; width: number; height: number }
            done?: boolean
            error?: string
          }>(pinnedId, `window.__agentGetCaptureSlice(${JSON.stringify(token)}, ${currentOffsetY})`)

          if (!sliceInfo || !sliceInfo.ok) break

          // Moderate debounce waiting for page render / lazy loading
          await new Promise((r) => setTimeout(r, 45))

          const nativeImg = await captureTarget(resolved, sliceInfo.rect)

          if (nativeImg) {
            slices.push({
              dataUrl: nativeImg.dataUrl,
              width: sliceInfo.rect.width,
              height: sliceInfo.rect.height,
            })
          }

          if (sliceInfo.done || sliceInfo.rect.height <= 0) break
          currentOffsetY += sliceInfo.rect.height
        }

        if (slices.length === 0) {
          return { ok: false, error: '截取元素切片失败（未获得有效图像数据）' }
        }

        const stitchedDataUrl = await stitchSlicesToDataUrl(
          slices,
          prep.totalWidth || 800,
          currentOffsetY,
          opts?.format,
          opts?.quality,
        )

        if (saveGoalId && stitchedDataUrl) {
          const saved = await saveScreenshot(deps.getLatest, deps.set, saveGoalId, stitchedDataUrl, imgName)
          if (saved.ok) {
            return {
              ok: true,
              uuid: saved.image.id,
              path: saved.image.rel,
              url: 'moji:static/' + saved.image.id,
              width: prep.totalWidth,
              height: currentOffsetY,
              tag: prep.tag,
              slices: slices.length,
            }
          }
        }

        return {
          ok: true,
          url: stitchedDataUrl.slice(0, 50) + '...',
          width: prep.totalWidth,
          height: currentOffsetY,
          tag: prep.tag,
          slices: slices.length,
        }
      } finally {
        // Ensure that on success or failure, the page obstruction style and scroll position are restored 100%
        try {
          await executeInPage(pinnedId, `window.__agentCleanupElementCapture(${JSON.stringify(token)})`)
        } catch (e) {}
      }
    },
    async elementScreenshot(tabId, target, opts) {
      return this.toImage(tabId, target, opts)
    },
    async elementImage(tabId, target, opts) {
      return this.toImage(tabId, target, opts)
    },
    async toMarkdown(tabId, target, opts?: BrowserToMarkdownOpts) {
      return executeInPage<BrowserToMarkdownResult>(
        tabId,
        `window.__agentToMarkdown(${JSON.stringify(target ?? null)}, ${JSON.stringify(opts ?? {})})`,
      )
    },
    async eval(tabId, code: string) {
      return executeInPage<BrowserEvalResult>(
        tabId,
        `window.__agentEval(${JSON.stringify(code)})`,
      )
    },
  }
}
