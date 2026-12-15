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
import type { SandboxCall, SandboxOptions } from '../types'

/** Page-feedback domain: ui.toast / ui.point / ui.scroll / ui.screenshot / ui.superdoc */
export function installUi(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  const docRef = (path: unknown): { ref: DocRef } | { error: string } => {
    const r = opts.resolveDoc(asText(path))
    return r.ok ? { ref: r.ref } : { error: r.message }
  }
  const nodeRef = (path: unknown): { ref: NodeRef } | { error: string } => {
    const r = opts.resolveNode(asText(path))
    return r.ok ? { ref: r.ref } : { error: r.message }
  }

  if (opts.ui) {
    const ui = opts.ui
    if (ui.toast) {
      const toast = ui.toast
      wrapApi(api, 'ui.toast', (args) => {
        const message = asText(args[0]).trim()
        if (!message) return { error: '消息不能为空' }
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
        const content = opts.nodes?.readDoc(ref.id, ref.kind, ref.note) ?? ''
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
            return { error: '正则不合法：' + (err instanceof Error ? err.message : String(err)) }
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
            ? '已在页签里打开教学文档，用户看得到。'
            : res.located
              ? '已在页签里打开并定位，用户看得到。'
              : '文档已打开；没能在正文里精确选中（这一行可能是公式或代码），已按大致位置滚动。要指给用户看，请说明去看什么。',
        }
      }, log)
    }
    if (ui.scroll) {
      const scroll = ui.scroll
      wrapApi(api, 'ui.scroll', (args) => {
        const a = asRecord(args[0])
        const to = a.to === 'top' || a.to === 'bottom' ? a.to : undefined
        const by = typeof a.by === 'number' ? Math.max(-20_000, Math.min(20_000, Math.round(a.by))) : undefined
        if (!to && !by) return { error: "要给出方向：ui.scroll({ to: 'top' | 'bottom' }) 或 ui.scroll({ by: 像素，负数往上 })" }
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
          if (!opts.nodes) return { error: '这一轮没有节点能力（宿主未注入节点通道）' }
          const node = opts.nodes.getNode(r.ref.id)
          const isSuperFile =
            node?.kind === 'file' &&
            (node.data as { viewer?: string } | undefined)?.viewer === 'superdoc'
          if (node?.kind !== 'superdoc' && !isSuperFile) {
            return { error: '要给出超级文档的名字：ui.superdoc(宿主文档uuid, name)；或直接 ui.superdoc(超级文档文件节点uuid)' }
          }
          const res = await openSuper({ nodeId: node.id, name: node.title })
          return {
            ok: true,
            opened: res.opened,
            note: res.opened
              ? '已在页签里打开「' + node.title + '」，用户看得到。'
              : '这个宿主下尚未找到「' + node.title + '」对应的超级文档文件。',
          }
        }
        const res = await openSuper({ nodeId: r.ref.id, name })
        return {
          ok: true,
          opened: res.opened,
          note: res.opened
            ? '已在页签里打开「' + name + '」，用户看得到。'
            : '这个节点下尚未找到叫「' + name + '」的超级文档（请确认已通过 api.files.write 写入对应节点的 superdocs/' + name + '.html 文件）。',
        }
      }, log)
    }
    // ui.dom is not registered here: callback functions cannot cross the Worker boundary; the Worker side special-cases it as
    // "build the session first, then operate one by one" (see sandboxRuntime and createExecuteTool's callApi)
  }
}
