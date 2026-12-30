/**
 * Business-layer bridge for the callback-based ui.dom channel.
 * Callback functions cannot be structured-cloned across the Worker boundary, so the sandbox
 * runtime uses a two-step session/op protocol; the host side lives here, outside the generic
 * execute kernel. The kernel just forwards matching calls to this interceptor.
 */
import { domOp } from '../../../lib/docDom'
import type { ApiCallInterceptor, ExecuteApiRuntime } from '../core/contract'
import { apiResultOf } from '../core/wrap'
import type { UiOps } from '../types'

/** Host facade for ui.dom: every method on root becomes one domOp call. */
export function makeDomFacade(root: Element): Record<string, (...args: unknown[]) => unknown> {
  const call = (op: string) => (...args: unknown[]) => domOp(root, op, args)
  return {
    exists: call('exists'),
    count: call('count'),
    query: call('query'),
    text: call('text'),
    attr: (sel: unknown, name: unknown, i?: unknown) => domOp(root, 'attr', [sel, i ?? 0, name]),
    html: call('html'),
    rect: call('rect'),
    click: call('click'),
  }
}

export function createUiDomInterceptor(runtime: ExecuteApiRuntime): ApiCallInterceptor {
  const sessions = new Map<string, Element>()
  const domRoot = (): Element | null => runtime.services.get<UiOps>('ui')?.domRoot?.() ?? null

  return {
    async intercept(name, args) {
      if (name === 'ui.dom.session') {
        const root = domRoot()
        if (!root) {
          throw new Error('No accessible DOM in the document area right now: open a document first (api.ui.point can open a tab)')
        }
        const sid = 'dom-' + crypto.randomUUID()
        sessions.set(sid, root)
        return { handled: true, value: sid }
      }
      if (name === 'ui.dom.op') {
        const [sid, op, opArgs] = args as [string, string, unknown[]]
        const root = typeof sid === 'string' ? sessions.get(sid) : undefined
        if (!root) throw new Error('The ui.dom session is no longer valid (document switched or closed); call api.ui.dom again')
        return {
          handled: true,
          value: apiResultOf(name, domOp(root, String(op ?? ''), Array.isArray(opArgs) ? opArgs : [])),
        }
      }
      if (name === 'ui.dom') {
        const fn = args[0]
        if (typeof fn !== 'function') {
          throw new Error('api.ui.dom requires a callback function: await api.ui.dom(async (root) => { ... })')
        }
        const root = domRoot()
        if (!root) {
          throw new Error('No accessible DOM in the document area right now: open a document first (api.ui.point can open a tab)')
        }
        return { handled: true, value: apiResultOf(name, await fn(makeDomFacade(root))) }
      }
      return undefined
    },
    dispose() {
      sessions.clear()
    },
  }
}
