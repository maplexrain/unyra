import type {
  BrowserClickResult,
  BrowserEvalResult,
  BrowserFillResult,
  BrowserHandoffOpts,
  BrowserHandoffResult,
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
import { assertAgentControl, controlOf, postHandoff } from './browserControl'
import {
  closeWebPageInstance,
  findWebPageMessageByTab,
  openWebPageMessage,
  patchWebPageMessage,
  retireWebPageMessage,
  reviveWebPageMessage,
  webPageMessageIdOfTab,
} from './webPageMessages'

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
  /**
   * How long one page operation may take before it is reported as "the page did not answer".
   * `executeJavaScript` on a guest blocked by a JS dialog / hung renderer never settles, and the
   * turn would sit there forever (the model sees a tool call that never returns). Overridable so
   * tests do not have to wait the real 30s.
   */
  execTimeoutMs?: number
  /** Same idea for a screen capture: a guest that never paints also never resolves */
  captureTimeoutMs?: number
}

/**
 * A blocked guest must not stall a turn.
 *
 * Two host calls can hang without ever rejecting: `webview.executeJavaScript` (modal dialog, hung
 * renderer) and `capturePage` (guest that never paints). Both get a deadline, plus the turn's abort
 * signal so the person's "stop" is honoured instead of waiting out the timeout.
 */
function guardHostCall<T>(
  run: Promise<T>,
  ms: number,
  what: string,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const onAbort = () => finish(() => reject(new Error(what + ' was stopped before the page answered.')))
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(
            new Error(
              what +
                ' did not answer within ' +
                Math.round(ms / 1000) +
                's. The page is probably blocked (a JS dialog, a full-screen player overlay, or a hung renderer). ' +
                'Try api.browser.eval("document.title") to check it is alive, or api.browser.open the page again.',
            ),
          ),
        ),
      ms,
    )
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    run.then(
      (value) => finish(() => resolve(value)),
      (err) => finish(() => reject(err)),
    )
  })
}

type WebTabRef = Extract<TabRef, { kind: 'web' }>

/** Default deadlines; see BrowserDeps.execTimeoutMs */
const DEFAULT_EXEC_TIMEOUT_MS = 30_000
const DEFAULT_CAPTURE_TIMEOUT_MS = 5_000
/** The dead-card placeholder is best-effort: never hold a close or a load for long */
const PLACEHOLDER_CAPTURE_MS = 4_000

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

/**
 * Is this frame a flat dark surface? A guest captured while it is detached, mid-resize, or already
 * torn down paints solid black — persisting that as the placeholder makes a closed card look broken
 * (a black band). Rejecting it keeps whatever real frame was captured earlier.
 */
async function isBlankFrame(dataUrl: string): Promise<boolean> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return false
  try {
    const img = new Image()
    img.src = dataUrl
    await img.decode()
    const w = Math.min(32, img.naturalWidth || 0)
    const h = Math.min(32, img.naturalHeight || 0)
    if (!w || !h) return true
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return false
    ctx.drawImage(img, 0, 0, w, h)
    const { data } = ctx.getImageData(0, 0, w, h)
    let sum = 0
    let sumSq = 0
    for (let i = 0; i < data.length; i += 4) {
      const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
      sum += l
      sumSq += l * l
    }
    const px = data.length / 4
    const mean = sum / px
    const variance = Math.max(0, sumSq / px - mean * mean)
    // Dark *and* featureless: a night-mode page still has text, so variance saves it.
    return mean < 12 && variance < 25
  } catch {
    return false
  }
}

/**
 * One downscaled JPEG frame for the dead placeholder.
 *
 * Stored inside the channel message, so it has to stay small (a raw 1280×800 PNG is ~1MB and the
 * message would be rewritten on every patch). Scaled to ≤880px wide at quality 0.72 a page frame is
 * well under 100KB. A flat black frame (unpainted guest) is reported as no frame at all.
 */
export async function capturePagePlaceholder(tabId: string): Promise<string | null> {
  const wv = webviewOf(tabId)
  if (!wv) return null
  let raw: string | null = null
  try {
    if (typeof (wv as any).capturePage === 'function') {
      const img = (await guardHostCall((wv as any).capturePage(), PLACEHOLDER_CAPTURE_MS, 'Capturing the page')) as any
      if (img && typeof img.toDataURL === 'function' && !img.isEmpty?.()) raw = img.toDataURL()
    }
  } catch {
    // Not painted (off-screen bubble) or blocked: fall through to CDP
  }
  if (!raw && isElectron() && typeof (wv as any).getWebContentsId === 'function') {
    try {
      const res = await guardHostCall(
        native().web.capture((wv as any).getWebContentsId()),
        PLACEHOLDER_CAPTURE_MS,
        'Capturing the page',
      )
      if (res.ok) raw = res.dataUrl
    } catch {
      raw = null
    }
  }
  if (!raw) return null
  const shot = await shrinkShot(raw)
  return (await isBlankFrame(shot)) ? null : shot
}

async function shrinkShot(dataUrl: string, maxWidth = 880, quality = 0.72): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return dataUrl
  try {
    const img = new Image()
    img.src = dataUrl
    await img.decode()
    if (!img.naturalWidth || !img.naturalHeight) return dataUrl
    const scale = Math.min(1, maxWidth / img.naturalWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const out = canvas.toDataURL('image/jpeg', quality)
    return out.length < dataUrl.length ? out : dataUrl
  } catch {
    return dataUrl
  }
}

/**
 * Persist one frame as the message's placeholder (`web.shot` = first load, `web.lastShot` = last
 * moment before closing). Never throws: a missing frame only means a blank placeholder.
 */
export async function snapshotWebPageMessage(messageId: string, tabId: string, kind: 'first' | 'last'): Promise<void> {
  const shot = await capturePagePlaceholder(tabId)
  if (!shot) return
  patchWebPageMessage(messageId, kind === 'first' ? { shot } : { lastShot: shot })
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
  /** Deadlines for the two host calls that can hang (see guardHostCall) */
  const execMs = deps.execTimeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS
  const captureMs = deps.captureTimeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS

  const titleOf = (tabId: string, ref: WebTabRef): string =>
    deps.webMeta?.[tabId]?.title ?? (ref.url ? hostOf(ref.url) : '(Start page)')

  /** User web tab: look up by tabId; without one, take the web tab the focus slot is currently viewing */
  const resolveUserTab = (tabId?: string): { tabId: string; ref: WebTabRef } => {
    const s = deps.getLatest()
    if (tabId) {
      const tab = findTab(s.docArea, tabId)
      if (!tab || tab.ref.kind !== 'web') {
        throw new Error('No such web tab: ' + tabId + '. Run api.browser.tabs() first to list the live tabs.')
      }
      return { tabId, ref: tab.ref }
    }
    const group = focusedGroup(s.docArea)
    const tab = group?.tabs.find((t) => t.id === group.active)
    if (!tab || tab.ref.kind !== 'web') {
      throw new Error('No web tab is open in the focus slot right now. Run api.browser.tabs() to list the live tabs, or pass tabId explicitly.')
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
          'This browser tab does not belong to the current agent scope: ' +
            tabId +
            '. An agent can only manage tabs it opened with api.browser.open; run api.browser.tabs() first.',
        )
      }
      return { tabId, ref: tab.ref }
    }
    const preferred = preferredAgentWebTab(s, agentId)
    if (!preferred) {
      throw new Error('This agent has no browser tab yet. Open one first with api.browser.open("https://…").')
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
      // The person may be holding the page by hand; the agent must not type over them.
      if (agentMode) assertAgentControl(resolvedId)
      /*
       * Bounded, and bound to the turn's abort: a guest blocked by a modal dialog or a hung
       * renderer never settles `executeJavaScript`, and without a deadline the tool call — and the
       * whole turn — would sit there forever.
       */
      if (deps.execJs) return (await guardHostCall(deps.execJs(resolvedId, script), execMs, 'The page', owner?.signal)) as T

      const wv = webviewOf(resolvedId)
      if (wv && typeof wv.executeJavaScript === 'function') {
        return (await guardHostCall(wv.executeJavaScript(script), execMs, 'The page', owner?.signal)) as T
      }

      throw new Error('Could not connect to the page execution context (the web tab is not mounted or has been destroyed): ' + resolvedId)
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
        // A guest that never paints never resolves here either: same deadline, same abort.
        const img = (await guardHostCall((wv as any).capturePage(rect), captureMs, 'Capturing the page', owner?.signal)) as any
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
    try {
      const res = await guardHostCall(
        native().web.capture((wv as any).getWebContentsId(), rect),
        captureMs,
        'Capturing the page',
        owner?.signal,
      )
      return res.ok ? { dataUrl: res.dataUrl, width: res.width, height: res.height } : null
    } catch {
      return null
    }
  }

  return {
    async open(url) {
      const target = normalizeWebInput(url)
      if (!target) throw new Error('A URL is required: api.browser.open("https://…")')
      if (agentMode) {
        if (!deps.openAgentWebTab) throw new Error('The host has not attached an agent browser tab channel')
        const opened = deps.openAgentWebTab(agentId, target)
        noteAgentWebTab(agentId, opened.tabId)
        /*
         * The page belongs to the channel this runtime was started from, not to a side panel: it is
         * **persisted** as a channel message there (scaled-down canvas, opens on click). Posted before
         * the readiness wait so the person sees the page appear the moment the agent asks for it.
         *
         * One card per tab: if this tab already owns a card (opened earlier by this runtime, by its
         * work layer, or by a run resumed from a handoff), that card is reused — otherwise the same
         * page would show up again in whatever channel this turn happens to be stamped with, and the
         * handoff would land in the wrong conversation.
         */
        const found = findWebPageMessageByTab(opened.tabId)
        /*
         * The tab itself is reused per agent + URL (`openAgentWebTab`), so a tab first opened in
         * yesterday's group can be handed back here by a run in a brand-new goal. Reusing *that*
         * card would drive the page from a channel the person is not looking at — the exact
         * "browser api opened nothing" report.
         *
         * Ownership is the **conversation**, not the channel stamp: a handoff / scheduled run is
         * injected without a stamp, yet it is still the same task in the same conversation, so its
         * page must stay in the card that channel already shows (that regression put the card in a
         * private chat). Only a genuinely different conversation takes the tab over.
         */
        const ownConv = owner?.conversationId
        const cardConv = found?.message.web?.conversationId
        const sameOwner = found
          ? cardConv && ownConv
            ? cardConv === ownConv
            : !owner?.pageScope || found.scope === owner.pageScope
          : false
        const existing = sameOwner ? found : null
        const keptInTab = existing?.message.web?.inTab === true
        if (found && !existing) retireWebPageMessage(found.message.id)
        let messageId: string | null = existing?.message.id ?? null
        if (existing && !keptInTab) {
          reviveWebPageMessage({
            messageId: existing.message.id,
            scope: existing.scope,
            agentId,
            agentName: owner?.roleName?.trim() || agentId,
            tabId: opened.tabId,
            url: target,
            ...(owner?.conversationId ? { conversationId: owner.conversationId } : {}),
            ...(owner?.role ? { role: owner.role } : {}),
          })
        } else if (!existing && owner?.pageScope) {
          messageId = openWebPageMessage({
            scope: owner.pageScope,
            agentId,
            agentName: owner.roleName?.trim() || agentId,
            tabId: opened.tabId,
            url: target,
            ...(owner.conversationId ? { conversationId: owner.conversationId } : {}),
            ...(owner.role ? { role: owner.role } : {}),
          }).messageId
        }
        const ready = deps.waitAgentWebTabReady ? await deps.waitAgentWebTabReady(opened.tabId) : true
        // First frame as the dead placeholder: if the person closes the app later, the card still shows the page.
        if (ready && messageId) {
          void snapshotWebPageMessage(messageId, opened.tabId, 'first')
        }
        return {
          tabId: opened.tabId,
          sessionId: opened.tabId,
          url: target,
          // Never claim a bubble that was not actually written: a runtime without a channel scope
          // has nowhere to post, and the card must not be announced as if it existed.
          note: !messageId
            ? 'The page is open in a tab, but it could not be posted into a conversation (this runtime carries no channel scope). Do not tell the user a page message appeared.'
            : !ready
              ? 'The page is open in the conversation but has not finished loading; wait a moment and call api.browser.tabs() / index() for the content.'
              : keptInTab
                ? 'The page is open in a tab and stays there.'
                : opened.revealed
                  ? 'The page is open in the conversation as a message.'
                  : 'The page is open in the conversation as a message, without interrupting the reading flow.',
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
            control: controlOf(tab.id),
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
        throw new Error('No such web tab: ' + tabId + '. Run api.browser.tabs() first to list the live tabs.')
      }
      deps.activateTab(tabId)
      return { ok: true }
    },
    async close(tabId) {
      const ids = Array.isArray(tabId) ? tabId : [tabId]
      for (const id of ids) {
        const { tabId: resolved } = resolveTarget(id)
        const group = groupIdOfTab(deps.getLatest().docArea, resolved)
        if (!group) {
          throw new Error('No such web tab: ' + id + '. Run api.browser.tabs() first to list the live tabs.')
        }
        if (agentMode) {
          /*
           * The page is about to die: take the last frame first, while the guest is still alive, so the
           * dead message keeps a picture of where the work stopped. Then close and mark it dead — a dead
           * page can never be revived (a fresh guest would not be the page the agent was on).
           */
          const messageId = webPageMessageIdOfTab(resolved)
          const lastShot = messageId ? await capturePagePlaceholder(resolved).catch(() => null) : null
          deps.closeTab(group, resolved, 'self', { confirm: false })
          forgetAgentWebTab(agentId, resolved)
          if (messageId) closeWebPageInstance(resolved, lastShot ?? undefined)
          continue
        }
        deps.closeTab(group, resolved, 'self', { confirm: false })
      }
      return { ok: true }
    },
    async handoff(opts: BrowserHandoffOpts): Promise<BrowserHandoffResult> {
      if (!agentMode) {
        return { ok: false, error: 'api.browser.handoff only works with the agent browser (api.browser.open), not on user tabs.' }
      }
      const title = opts?.title?.trim()
      const description = opts?.description?.trim()
      if (!title) return { ok: false, error: 'A short title is required: api.browser.handoff({ title, description })' }
      if (!description) {
        return { ok: false, error: 'Say what the user should do (description): api.browser.handoff({ title, description })' }
      }
      const resolved = resolveTarget(opts?.tabId)
      const tabId = resolved.tabId
      const resolvedUrl = resolved.ref.url
      const messageId = webPageMessageIdOfTab(tabId)
      const conversationId = owner?.conversationId
      if (!messageId) {
        return { ok: false, error: 'This browser tab is not posted in a conversation, so the user cannot be asked to act on it.' }
      }
      if (!conversationId) {
        return {
          ok: false,
          error: 'Handoff is only available in a role conversation channel; this turn has no conversation to resume afterwards.',
        }
      }
      const requestedAt = Date.now()
      patchWebPageMessage(messageId, {
        handoff: { title, description, status: 'pending', requestedAt },
      })
      /*
       * Post and return. The run parks itself at the next hop boundary (the loop asks
       * handoffPendingFor), so the tool neither blocks for minutes nor cuts off anything in flight;
       * Continue or a message from the person wakes the runtime again.
       */
      postHandoff({
        messageId,
        tabId,
        conversationId,
        ...(goalId ? { goalId } : {}),
        ...(owner?.role ? { role: owner.role } : {}),
        ...(resolvedUrl ? { url: resolvedUrl } : {}),
        title,
        description,
      })
      return {
        ok: true,
        tabId,
        waiting: true,
        note:
          'The request is on screen and the page is handed to the user. Your run pauses before the next step; ' +
          'do not wait inside this call. When they press Continue or message you, you will be woken with a note — ' +
          're-read the page (index/text) before acting because the user may have changed it.',
      }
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
            const saved = await saveScreenshot(deps.getLatest, deps.set, saveGoalId, dataUrl, opts?.name || 'Web screenshot')
            if (saved.ok) {
              return {
                ok: true,
                uuid: saved.image.id,
                path: saved.image.rel,
                url: saved.url,
                width: nativeImg.width,
                height: nativeImg.height,
              }
            }
          }
          return { ok: true, url: dataUrl.slice(0, 50) + '...', width: nativeImg.width, height: nativeImg.height }
        }
        // Nothing could be captured (guest not painted / timed out): say so instead of a fake success
        return {
          ok: false,
          error:
            'No frame could be captured from this page. The web tab is probably not visible right now (the page message is scrolled away) or the guest is blocked.',
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err)
        return { ok: false, error: msg }
      }
    },
    async toImage(tabId, target: BrowserTarget, opts?: BrowserToImageOpts): Promise<BrowserToImageResult> {
      const resolved = resolveTarget(tabId)
      const pinnedId = resolved.tabId
      if (!webviewOf(resolved.tabId) && !deps.execJs) {
        return { ok: false, error: 'Web view instance not found (the tab may be inactive or not rendered yet)' }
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
        return { ok: false, error: prep?.error || 'Preparing the element screenshot failed' }
      }

      const s = deps.getLatest()
      const saveGoalId = goalId || s.goals?.[0]?.id
      const imgName = opts?.name || (prep.tag ? `DOM element screenshot [${prep.tag}]` : 'DOM element long image')

      // 2. If it is a canvas etc. that natively produces a lossless image
      if (prep.directDataUrl) {
        if (saveGoalId) {
          const saved = await saveScreenshot(deps.getLatest, deps.set, saveGoalId, prep.directDataUrl, imgName)
          if (saved.ok) {
            return {
              ok: true,
              uuid: saved.image.id,
              path: saved.image.rel,
              url: saved.url,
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
                  url: saved.url,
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
          return { ok: false, error: 'Element slice capture failed (no valid image data obtained)' }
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
              url: saved.url,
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
