/**
 * Page snapshot and controlled DOM ops (browser.snapshot / point / domOp / readHtml / text / scroll):
 * Accessibility tree → element list with refs; page execution has only one seam: fixed functions +
 * value arguments.
 */
import { rpcMain } from '../../rpc/main'
import { type Debugger } from 'electron'
import { axNodesToElements, type AxRawNode } from '../../../shared/axTree'
import type {
  WebDomOpResult,
  WebPointResult,
  WebReadHtmlResult,
  WebScrollReq,
  WebScrollResult,
  WebSnapshotResult,
  WebTextResult,
} from '../../../shared/ipc'
import { cdp, ensureDebugger, guestOf } from './sessionCdp'

/* ---------- Page snapshot (browser.snapshot): Accessibility tree → element list with refs ---------- */

/**
 * Ref ledger: wcId → (ref → DOM locator info + display role/name).
 * Overwritten wholesale on each snapshot; detached when the tab is destroyed. A ref is a **fragile,
 * per-tab number** that may fail once the page changes; on parse failure, guide the model to snapshot
 * again rather than guess.
 */
export const snapshotRefs = new Map<number, Map<number, { backendNodeId: number; role: string; name: string }>>()

/** ref / selector → backendNodeId (the locator layer shared by point and domOp).
 *  refs go through the ledger (DOM nodes pinned at snapshot time); selectors are looked up live in the
 *  DOM tree. */
async function backendOf(
  dbg: Debugger,
  wcId: number,
  target: { ref?: number; selector?: string },
): Promise<{ backendNodeId: number; label: string } | { error: string }> {
  if (typeof target?.ref === 'number') {
    const hit = snapshotRefs.get(wcId)?.get(target.ref)
    if (!hit) return { error: 'ref 不存在或已过期（页面变了）——重新 api.browser.snapshot' }
    return { backendNodeId: hit.backendNodeId, label: hit.name ? '（' + hit.role + '「' + hit.name + '」）' : '' }
  }
  if (typeof target?.selector === 'string' && target.selector.trim()) {
    const sel = target.selector.trim()
    const { root } = await cdp<{ root?: { nodeId?: number } }>(dbg, 'DOM.getDocument', { depth: 0 })
    if (!root?.nodeId) return { error: '拿不到页面的 DOM 树根（页面可能还没挂好）' }
    const { nodeId } = await cdp<{ nodeId?: number }>(dbg, 'DOM.querySelector', { nodeId: root.nodeId, selector: sel })
    if (!nodeId) {
      return { error: '页面上找不到这个选择器：' + sel + '（跨源 iframe 里的元素定位不到——先 snapshot 换 { ref }）' }
    }
    return { backendNodeId: nodeId, label: '' }
  }
  return { error: '定位目标要给 { ref } 或 { selector }' }
}

/** Fixed functions for controlled DOM ops (browser.dom): op → JS run on the element.
 *  This is the agent-facing **only** page execution seam; the functions are fixed and arguments are
 *  values — no arbitrary JS hole. */
const DOM_OPS: Record<string, { fn: string; takesArg: boolean }> = {
  click: {
    fn: 'function () { this.scrollIntoView({ block: "center" }); this.click(); return true }',
    takesArg: false,
  },
  fill: {
    // React controlled inputs recognize the native setter + input event; a direct assignment gets wiped by their own state
    fn: 'function (t) { const proto = this instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto, "value").set; setter.call(this, String(t)); this.dispatchEvent(new Event("input", { bubbles: true })); this.dispatchEvent(new Event("change", { bubbles: true })); return this.value }',
    takesArg: true,
  },
  focus: {
    fn: 'function () { this.focus(); return document.activeElement === this }',
    takesArg: false,
  },
  submit: {
    fn: 'function () { const f = this.closest("form"); if (!f) return { error: "这个元素不在任何表单里——直接对提交按钮用 click，或对输入框 submit" }; f.requestSubmit(); return true }',
    takesArg: false,
  },
  text: {
    fn: 'function () { return ((this.innerText || this.textContent || "") + "").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, 4000) }',
    takesArg: false,
  },
  attr: {
    fn: 'function (n) { const v = this.getAttribute(String(n)); if (v != null) return v.slice(0, 500); const p = this[String(n)]; return p == null || typeof p === "function" ? null : String(p).slice(0, 500) }',
    takesArg: true,
  },
  press: {
    // Keyboard event: React/site keydown listeners recognize it (search boxes where fill+submit do not work rely on it).
    // The constructor does not accept keyCode/which, but old pages expect them — add them via defineProperty after construction.
    fn: 'function (k) { const name = String(k); const map = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35 }; const keyCode = map[name] ?? (name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0); this.focus && this.focus(); for (const type of ["keydown", "keypress", "keyup"]) { const e = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true }); Object.defineProperty(e, "keyCode", { get: () => keyCode }); Object.defineProperty(e, "which", { get: () => keyCode }); this.dispatchEvent(e); } return keyCode }',
    takesArg: true,
  },
}

/** Highlight function for browser.point: scroll to the element (anchor jump), inject a short pulsing outline */
const POINT_FN =
  'function () {' +
  '  this.scrollIntoView({ block: "center", inline: "center" });' +
  '  if (!document.getElementById("moji-agent-point-style")) {' +
  '    const st = document.createElement("style");' +
  '    st.id = "moji-agent-point-style";' +
  '    st.textContent = "@keyframes mojiPointPulse{0%{box-shadow:0 0 0 0 rgba(74,143,212,.55)}100%{box-shadow:0 0 0 14px rgba(74,143,212,0)}}";' +
  '    document.head.appendChild(st);' +
  '  }' +
  '  const r = this.getBoundingClientRect();' +
  '  const hl = document.createElement("div");' +
  '  hl.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #4a8fd4;border-radius:6px;background:rgba(74,143,212,.12);animation:mojiPointPulse 1s ease-out 2;left:" + (r.left - 4) + "px;top:" + (r.top - 4) + "px;width:" + (r.width + 8) + "px;height:" + (r.height + 8) + "px;";' +
  '  document.body.appendChild(hl);' +
  '  setTimeout(() => hl.remove(), 2400);' +
  '  return true;' +
  '}'

/** Fixed function for browser.text: read rendered text (innerText), truncated to maxChars — no screenshot needed on SPAs */
const PAGE_TEXT_FN =
  'function (maxChars) {' +
  '  const t = ((this.innerText || this.textContent || "") + "").replace(/\\n{3,}/g, "\\n\\n").trim();' +
  '  return { text: t.slice(0, maxChars), chars: t.length };' +
  '}'

/** Fixed function for browser.scroll: scroll the page (the engine for infinite-scroll feeds); the selector is a value argument, not code */
const PAGE_SCROLL_FN =
  'function (arg) {' +
  '  if (arg.to === "top") { window.scrollTo({ top: 0, behavior: "instant" }); return { ok: true }; }' +
  '  if (arg.to === "bottom") { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }); return { ok: true }; }' +
  '  if (typeof arg.to === "string" && arg.to) { const el = document.querySelector(arg.to); if (!el) return { error: "页面上找不到这个选择器：" + arg.to }; el.scrollIntoView({ block: "center", behavior: "instant" }); return { ok: true }; }' +
  '  if (typeof arg.by === "number") { window.scrollBy({ top: arg.by, behavior: "instant" }); return { ok: true }; }' +
  '  return { error: "要给 { by: 像素 } 或 { to: \\"top\\" | \\"bottom\\" | 选择器 }" };' +
  '}'

/** Page geometry after scrolling (both scroll paths return it) */
const PAGE_GEOMETRY_EXPR =
  '(() => ({ y: window.scrollY, h: document.documentElement.scrollHeight, vh: window.innerHeight }))()'

/** Run one of our fixed functions on a DOM node (values only); return a small serializable result */
async function callOnElement<T>(
  dbg: Debugger,
  backendNodeId: number,
  fn: string,
  args: Array<{ value: string }> = [],
): Promise<T> {
  const { object } = await cdp<{ object?: { objectId?: string } }>(dbg, 'DOM.resolveNode', { backendNodeId })
  if (!object?.objectId) throw new Error('这个元素的运行时对象拿不到了')
  const r = await cdp<{
    result?: { value?: unknown }
    exceptionDetails?: { exception?: { description?: string } }
  }>(dbg, 'Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: fn, arguments: args, returnByValue: true })
  if (r.exceptionDetails) {
    throw new Error(
      '页面里执行失败：' + (r.exceptionDetails.exception?.description ?? '未知异常').slice(0, 200),
    )
  }
  return (r.result?.value ?? true) as T
}

export function registerSnapshotIpc(): void {
  rpcMain.handle('web:snapshot', async (_e, wcId: number): Promise<WebSnapshotResult> => {
    const wc = guestOf(wcId)
    if (!wc) return { error: '这一页签的网页已经不在了' }
    try {
      const dbg = await ensureDebugger(wc)
      // Only computed once the Accessibility domain tree is on; errors from repeated enable can be swallowed
      await cdp(dbg, 'Accessibility.enable').catch(() => {})
      const { nodes } = await cdp<{ nodes?: AxRawNode[] }>(dbg, 'Accessibility.getFullAXTree', {})
      const { elements, truncated } = axNodesToElements(nodes)
      const refs = new Map<number, { backendNodeId: number; role: string; name: string }>()
      for (const el of elements) {
        if (el.backendNodeId !== undefined) {
          refs.set(el.ref, { backendNodeId: el.backendNodeId, role: el.role, name: el.name })
        }
      }
      snapshotRefs.set(wcId, refs)
      return {
        elements: elements.map(({ ref, role, name, value }) => ({
          ref,
          role,
          name,
          ...(value !== undefined ? { value } : {}),
        })),
        ...(truncated ? { truncated: true } : {}),
      }
    } catch (err) {
      return { error: err instanceof Error ? err.message : '页面快照失败' }
    }
  })

  // Scroll the page to the target element and highlight it (browser.point): anchor jump + short pulsing outline
  rpcMain.handle(
    'web:point',
    async (
      _e,
      wcId: number,
      target: { ref?: number; selector?: string },
    ): Promise<WebPointResult> => {
      const wc = guestOf(wcId)
      if (!wc) return { error: '这一页签的网页已经不在了' }
      let label = ''
      try {
        const dbg = ensureDebugger(wc)
        await cdp(dbg, 'DOM.enable').catch(() => {})
        const hit = await backendOf(dbg, wcId, target)
        if ('error' in hit) return hit
        label = hit.label
        await callOnElement(dbg, hit.backendNodeId, POINT_FN)
        return { ok: true }
      } catch (err) {
        return { error: '定位失败' + label + '：' + (err instanceof Error ? err.message : '页面可能已经变了——重新 api.browser.snapshot') }
      }
    },
  )

  // Controlled DOM ops (browser.dom): fixed functions + value arguments, no arbitrary JS hole
  rpcMain.handle(
    'web:domOp',
    async (_e, wcId: number, ref: number, op: string, arg?: string): Promise<WebDomOpResult> => {
      const spec = DOM_OPS[String(op ?? '')]
      if (!spec) {
        return { error: '不认识的 dom 操作：' + String(op) + '。可用：' + Object.keys(DOM_OPS).join(' / ') }
      }
      const hit = snapshotRefs.get(wcId)?.get(Number(ref))
      if (!hit) return { error: 'ref 不存在或已过期（页面变了）——重新 api.browser.snapshot' }
      const wc = guestOf(wcId)
      if (!wc) return { error: '这一页签的网页已经不在了' }
      try {
        const dbg = ensureDebugger(wc)
        await cdp(dbg, 'DOM.enable').catch(() => {})
        const result = await callOnElement<unknown>(
          dbg,
          hit.backendNodeId,
          spec.fn,
          spec.takesArg ? [{ value: String(arg ?? '') }] : [],
        )
        // The operation's own "business failure" (e.g. submit outside a form) is also handed back as an error
        if (result && typeof result === 'object' && 'error' in (result as Record<string, unknown>)) {
          return { error: String((result as Record<string, unknown>).error) }
        }
        return { ok: true, ...(result !== undefined && result !== true ? { result } : {}) }
      } catch (err) {
        const label = hit.name ? '（' + hit.role + '「' + hit.name + '」）' : ''
        return {
          error:
            'dom.' +
            String(op) +
            ' 失败' +
            label +
            '：' +
            (err instanceof Error ? err.message : '页面可能已经变了——重新 api.browser.snapshot'),
        }
      }
    },
  )

  // Whole-page HTML (first step of browser.read): the renderer runs it through the same markdown pipeline as webFetch
  rpcMain.handle('web:readHtml', async (_e, wcId: number): Promise<WebReadHtmlResult> => {
    const wc = guestOf(wcId)
    if (!wc) return { error: '这一页签的网页已经不在了' }
    try {
      const dbg = ensureDebugger(wc)
      await cdp(dbg, 'DOM.enable').catch(() => {})
      const { root } = await cdp<{
        root?: { nodeId?: number; children?: Array<{ nodeId?: number; nodeName?: string }> }
      }>(dbg, 'DOM.getDocument', { depth: 1 })
      const htmlNode = root?.children?.find((c) => (c.nodeName ?? '').toUpperCase() === 'HTML')
      if (!htmlNode?.nodeId) return { error: '拿不到页面的 DOM（页面可能还没挂好）' }
      const { outerHTML } = await cdp<{ outerHTML?: string }>(dbg, 'DOM.getOuterHTML', { nodeId: htmlNode.nodeId })
      if (!outerHTML) return { error: '这一页拿不到 DOM 内容' }
      return { html: outerHTML, url: wc.getURL(), title: wc.getTitle() }
    } catch (err) {
      return { error: err instanceof Error ? err.message : '读取页面 DOM 失败' }
    }
  })

  // Region text (browser.text): read rendered innerText by ref/selector — the only text channel on SPAs,
  // when the extraction pipeline cannot handle a pure-frontend page (web:readHtml path), rely on it rather than screenshots
  rpcMain.handle('web:text', async (_e, wcId: number, target: unknown): Promise<WebTextResult> => {
    const wc = guestOf(wcId)
    if (!wc) return { error: '这一页签的网页已经不在了' }
    const t = (target ?? {}) as { ref?: unknown; selector?: unknown; maxChars?: unknown }
    const maxChars =
      typeof t.maxChars === 'number' && Number.isFinite(t.maxChars)
        ? Math.min(Math.max(Math.floor(t.maxChars), 200), 20_000)
        : 4_000
    let label = ''
    try {
      const dbg = ensureDebugger(wc)
      await cdp(dbg, 'DOM.enable').catch(() => {})
      const hit = await backendOf(dbg, wcId, typeof t.ref === 'number' ? { ref: t.ref } : { selector: String(t.selector ?? '') })
      if ('error' in hit) return hit
      label = hit.label
      const r = await callOnElement<{ text?: string; chars?: number }>(dbg, hit.backendNodeId, PAGE_TEXT_FN, [
        { value: String(maxChars) },
      ])
      const text = r?.text ?? ''
      return {
        text,
        chars: r?.chars ?? text.length,
        ...(r?.chars !== undefined && r.chars > text.length ? { truncated: true } : {}),
      }
    } catch (err) {
      return {
        error: '取文本失败' + label + '：' + (err instanceof Error ? err.message : '页面可能已经变了——重新 api.browser.snapshot'),
      }
    }
  })

  // Scroll the page (browser.scroll): the infinite-scroll feed engine; refs go through the ledger, by/to through evaluate fixed functions
  rpcMain.handle('web:scroll', async (_e, wcId: number, raw: unknown): Promise<WebScrollResult> => {
    const wc = guestOf(wcId)
    if (!wc) return { error: '这一页签的网页已经不在了' }
    const req = (raw ?? {}) as WebScrollReq
    try {
      const dbg = ensureDebugger(wc)
      await cdp(dbg, 'DOM.enable').catch(() => {})
      if (typeof req.ref === 'number') {
        const hit = await backendOf(dbg, wcId, { ref: req.ref })
        if ('error' in hit) return hit
        await callOnElement(dbg, hit.backendNodeId, 'function () { this.scrollIntoView({ block: "center", behavior: "instant" }); return true }')
      } else {
        const arg = {
          by: typeof req.by === 'number' && Number.isFinite(req.by) ? Math.round(req.by) : undefined,
          to: typeof req.to === 'string' && req.to.trim() ? req.to.trim() : undefined,
        }
        if (arg.by === undefined && arg.to === undefined) {
          return { error: '要给 { by: 像素 } 或 { to: "top" | "bottom" | 选择器 }（或 snapshot 清单里的 { ref }）' }
        }
        const r = await cdp<{
          result?: { value?: { error?: string } }
          exceptionDetails?: { exception?: { description?: string } }
        }>(dbg, 'Runtime.evaluate', {
          expression: '(' + PAGE_SCROLL_FN + ')(' + JSON.stringify(arg) + ')',
          awaitPromise: true,
          returnByValue: true,
        })
        if (r.exceptionDetails) {
          return { error: '页面里滚动失败：' + (r.exceptionDetails.exception?.description ?? '未知异常').slice(0, 200) }
        }
        if (r.result?.value?.error) return { error: r.result.value.error }
      }
      const g = await cdp<{ result?: { value?: { y?: number; h?: number; vh?: number } } }>(
        dbg,
        'Runtime.evaluate',
        { expression: PAGE_GEOMETRY_EXPR, returnByValue: true },
      )
      const v = g.result?.value ?? {}
      const y = v.y ?? 0
      const h = v.h ?? 0
      const vh = v.vh ?? 0
      return {
        ok: true,
        scrollY: Math.round(y),
        scrollHeight: Math.round(h),
        viewport: Math.round(vh),
        atBottom: y + vh >= h - 2,
        atTop: y <= 2,
      }
    } catch (err) {
      return { error: err instanceof Error ? err.message : '滚动失败' }
    }
  })
}
