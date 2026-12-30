/**
 * What this file owns: page-feedback api assembly (ui.*) — toast, opening and locating a
 * teaching document for the user (ui.point; the line-number → locating-text + ratio fallback
 * rules are shared with the unyra:nodes/…#L12 jump syntax), page scroll, screenshot, and
 * super-document open. The two addressing closures, docRef / nodeRef, used to sit at the top
 * of buildApi; only ui.* in the whole repo uses them, so they moved in with the group.
 * Note: ui.dom is not registered here — callback functions cannot cross the Worker boundary
 * (see the special case in sandboxRuntime and createExecuteTool's callApi).
 */
import { needleForDoc } from '../../../lib/docDom'
import { asIndex, asRecord, asText, type DocRef, type NodeRef } from '../refs'
import { wrapApi } from '../wrap'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

/** Page-feedback domain: ui.toast / ui.point / ui.scroll / ui.screenshot / ui.superdoc */
export function installUiModule(ctx: ApiModuleContext): void {
  const { api, log } = ctx
  const ui = ctx.service<NonNullable<SandboxOptions['ui']>>('ui')
  const nodes = ctx.service<NonNullable<SandboxOptions['nodes']>>('nodes')
  const resolveDoc = (path: string) => {
    const fn = ctx.service<NonNullable<SandboxOptions['resolveDoc']>>('resolveDoc')
    if (!fn) return { ok: false as const, message: 'Host did not provide doc resolution this round' }
    return fn(path)
  }
  const resolveNode = (path: string) => {
    const fn = ctx.service<NonNullable<SandboxOptions['resolveNode']>>('resolveNode')
    if (!fn) return { ok: false as const, message: 'Host did not provide node resolution this round' }
    return fn(path)
  }
  const docRef = (path: unknown): { ref: DocRef } | { error: string } => {
    const r = resolveDoc(asText(path))
    return r.ok ? { ref: r.ref } : { error: r.message }
  }
  const nodeRef = (path: unknown): { ref: NodeRef } | { error: string } => {
    const r = resolveNode(asText(path))
    return r.ok ? { ref: r.ref } : { error: r.message }
  }

  if (ui) {
    if (ui.toast) {
      const toast = ui.toast
      wrapApi(api, 'ui.toast', (args) => {
        const message = asText(args[0]).trim()
        if (!message) return { error: 'message cannot be empty' }
        toast(message.slice(0, 200))
        return { ok: true }
      }, log)
    }
    if (ui.point) {
      const point = ui.point
      wrapApi(api, 'ui.point', async (args) => {
        /**
         * Both forms accepted: ui.point(path, { line, regex }) and ui.point({ path, line, regex }).
         * path omitted = the current node's teaching document (same convention as doc.*).
         */
        const hasPathFirst = typeof args[0] === 'string'
        const path = hasPathFirst ? asText(args[0]) : asText(asRecord(args[0]).path)
        const obj = asRecord(hasPathFirst ? args[1] : args[0])
        const r = docRef(path)
        if ('error' in r) return { error: r.error }
        const ref = r.ref
        const content = nodes?.readDoc(ref.id, ref.kind, ref.note) ?? ''
        // Line number → locating text + ratio fallback: this rule set is shared with the node jump syntax (unyra:nodes/…#L12),
        // see needleForDoc in lib/docDom
        const byLine = needleForDoc(content, { line: asIndex(obj.line) })
        let needle = byLine.needle ?? ''
        let fallbackRatio: number | undefined = byLine.fallbackRatio
        const pattern = asText(obj.regex)
        if (!needle && pattern) {
          try {
            const flags = asText(obj.flags)
            const m = new RegExp(pattern, flags).exec(content)
            if (m && m[0]) {
              needle = m[0].replace(/\s+/g, ' ').trim().slice(0, 160)
              fallbackRatio = m.index / Math.max(1, content.length)
            }
          } catch (err) {
            return { error: 'Invalid regex: ' + (err instanceof Error ? err.message : String(err)) }
          }
        }
        const res = await point({
          nodeId: ref.id,
          kind: ref.kind,
          ...(ref.note ? { note: ref.note } : {}),
          ...(needle ? { needle } : {}),
          ...(fallbackRatio !== undefined ? { fallbackRatio } : {}),
        })
        const hasSpecificTarget = !!needle || !!pattern || asIndex(obj.line) !== undefined
        return {
          ok: true,
          path: ref.docLabel,
          located: res.located,
          note: !hasSpecificTarget
            ? 'Opened the teaching document in a tab; the user can see it.'
            : res.located
              ? 'Opened in a tab and located; the user can see it.'
              : 'Document opened; could not highlight precisely in the body (the line may be a formula or code), so scrolled to approximately. Tell the user what to look at.',
        }
      }, log)
    }
    if (ui.scroll) {
      const scroll = ui.scroll
      wrapApi(api, 'ui.scroll', (args) => {
        const a = asRecord(args[0])
        const to = a.to === 'top' || a.to === 'bottom' ? a.to : undefined
        const by = typeof a.by === 'number' ? Math.max(-20_000, Math.min(20_000, Math.round(a.by))) : undefined
        if (!to && !by) return { error: "Specify a direction: ui.scroll({ to: 'top' | 'bottom' }) or ui.scroll({ by: pixels, negative scrolls up })" }
        scroll({ ...(to ? { to } : {}), ...(by !== undefined ? { by } : {}) })
        return { ok: true }
      }, log)
    }
    if (ui.capture) {
      const capture = ui.capture
      wrapApi(api, 'ui.screenshot', () => capture(), log)
    }
    if (ui.openSuper) {
      const openSuper = ui.openSuper
      wrapApi(api, 'ui.superdoc', async (args) => {
        // Both forms accepted: ui.superdoc(path, name) and ui.superdoc({ path, name })
        const obj = asRecord(args.length === 1 ? args[0] : args[1])
        const path = args.length === 1 ? asText(obj.path) : asText(args[0])
        const name = (args.length === 1 ? asText(obj.name) : asText(args[1])).trim()
        const r = nodeRef(path)
        if ('error' in r) return { error: r.error }
        // **Single-argument direct open**: path gives the super-document node's own uuid (no name) — resolve host and name,
        // saving the caller from reverse-piecing together "host uuid + name at creation". Detached state (no bound host) is reported honestly.
        if (!name) {
          if (!nodes) return { error: 'No node capability in this round (host did not inject the node channel)' }
          const node = nodes.getNode(r.ref.id)
          const isSuperFile =
            node?.kind === 'file' &&
            (node.data as { viewer?: string } | undefined)?.viewer === 'superdoc'
          if (node?.kind !== 'superdoc' && !isSuperFile) {
            return { error: 'Provide the super document name: ui.superdoc(hostDocUuid, name); or ui.superdoc(superdocFileNodeUuid) directly' }
          }
          const res = await openSuper({ nodeId: node.id, name: node.title })
          return {
            ok: true,
            opened: res.opened,
            note: res.opened
              ? 'Opened "' + node.title + '" in a tab; the user can see it.'
              : 'No super document file found for "' + node.title + '" under this host.',
          }
        }
        const res = await openSuper({ nodeId: r.ref.id, name })
        return {
          ok: true,
          opened: res.opened,
          note: res.opened
            ? 'Opened "' + name + '" in a tab; the user can see it.'
            : 'No super document named "' + name + '" found under this node (confirm the superdocs/' + name + '.html file was written via api.files.write).',
        }
      }, log)
    }
    // ui.dom is handled by createUiDomInterceptor (api/uiDom.ts): callback functions cannot cross the Worker boundary;
    // the Worker side uses the session/op two-step protocol, and the kernel forwards those calls to our interceptor.
  }
}

/** Compatibility wrapper for existing callers/tests. */
export function installUi(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installUiModule(legacyApiModuleContext(api, opts, log))
}
