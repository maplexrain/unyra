/**
 * 超级文档文件节点（`.html`）→ 节点摘要的同步器。
 *
 * 超级文档的正文就在 HTML 里，没有单独的解析器；这里只做三件事：
 * 确认 `unyra-viewer=superdoc` 标记、把正文长度写回 `viewerMeta.chars`（空壳判定
 * 依赖它），以及在标题还是「新超级文档」时用 HTML `<title>` 补一个具体名字。
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import { resolveFileUrlRef } from '../pathAliases'
import { userAbsPath } from '../../lib/storage'
import { readLocalFile } from '../../lib/localFiles'
import { updateNodeInStore } from './storeOps'
import { renameFileNodeInStore } from './fileRename'

const PLACEHOLDER_TITLE = /^(未命名(超级文档|文件)?|新超级文档|新建超级文档|untitled(\s|$))/i

function superdocFileNode(store: LearnStore, nodeId: string): NodeRecord<'file'> | null {
  const node = store.nodes[nodeId]
  if (!node || node.kind !== 'file') return null
  const data = (node as NodeRecord<'file'>).data
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'superdoc' || /\.html?$/i.test(data.url ?? '')) {
    return node as NodeRecord<'file'>
  }
  return null
}

function titleOfHtml(html: string): string {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  return m ? m[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : ''
}

/**
 * 正文文字量：只数 `<body>` 里去掉脚本、样式和标签后的可见字符。
 * 不能拿整段 HTML 长度当 chars——空壳也有 `<head>` / `<body>` 标签，会被误判成有内容。
 */
function contentCharsOfHtml(html: string): number {
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html
  const text = body
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .trim()
  if (text.length) return text.length
  // 纯 SVG / 画布型实验可能一个字都没有：body 里只要还有可见结构，就不算空壳。
  const hasVisibleMarkup = /<(?!\/?(?:html|head|meta|link|title|body|script|style)\b)[a-z][^>]*>/i.test(body)
  return hasVisibleMarkup ? 1 : 0
}

export interface SuperdocFileSyncOk {
  ok: true
  store: LearnStore
  changed: boolean
  chars: number
  /** 同步后的权威 url（改名了就已是新路径）；回执直接给 agent，不必再猜 */
  url?: string
  renamed?: boolean
  warnings?: string[]
}

export type SuperdocFileSyncResult = SuperdocFileSyncOk | { ok: false; error: string }

export async function syncSuperdocFileNode(
  store: LearnStore,
  nodeId: string,
): Promise<SuperdocFileSyncResult> {
  const node = superdocFileNode(store, nodeId)
  if (!node) return { ok: false, error: '这个节点不是超级文档文件' }
  const ref = resolveFileUrlRef(node.data.url, { goalId: node.goalId, nodeId: node.id })
  if (!ref) return { ok: false, error: '超级文档路径解析不出来；请重新选择文件' }
  const absPath = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
  if (!absPath) return { ok: false, error: '找不到超级文档在磁盘上的位置' }

  const read = await readLocalFile(absPath)
  if (!read.ok) return { ok: false, error: read.error || '读取超级文档失败' }
  const html = read.content
  const hasMarker = /<meta[^>]+name=["']unyra-viewer["'][^>]*content=["']superdoc["']/i.test(html)
  if (!hasMarker && node.data.viewer !== 'superdoc') {
    return { ok: false, error: '这个 HTML 没有 unyra-viewer=superdoc 标记' }
  }

  const chars = contentCharsOfHtml(html)
  const htmlTitle = titleOfHtml(html)
  const shouldRename = Boolean(htmlTitle) && PLACEHOLDER_TITLE.test(node.title.trim()) && htmlTitle !== node.title.trim()
  const metaOutdated =
    node.data.viewerMeta?.chars !== chars ||
    node.data.contentEmpty !== (chars === 0) ||
    node.data.viewer !== 'superdoc'
  if (!metaOutdated && !shouldRename) return { ok: true, store, changed: false, chars }

  const written = updateNodeInStore(store, node.id, {
    data: {
      viewer: 'superdoc',
      viewerMeta: { ...(node.data.viewerMeta ?? {}), chars },
      contentEmpty: chars === 0,
    },
  })
  if (!written.ok) return { ok: false, error: written.error }

  let nextStore = written.store
  const warnings: string[] = []
  let renamedUrl: string | undefined
  let renamed = false
  if (shouldRename) {
    const r = await renameFileNodeInStore(nextStore, node.id, htmlTitle)
    if (r.ok) {
      nextStore = r.store
      renamed = true
      renamedUrl = r.url
      if (r.warnings?.length) warnings.push(...r.warnings)
    } else {
      // 改名失败不能当作「已同步」：节点还指着旧名，下次打开就是路径找不到
      warnings.push(`超级文档已写入，但改名没成功：${r.error}`)
    }
  }
  const afterUrl = (nextStore.nodes[node.id] as NodeRecord<'file'> | undefined)?.data.url
  return {
    ok: true,
    store: nextStore,
    changed: true,
    chars,
    ...(renamedUrl ?? afterUrl ? { url: renamedUrl ?? afterUrl } : {}),
    renamed,
    ...(warnings.length ? { warnings } : {}),
  }
}
