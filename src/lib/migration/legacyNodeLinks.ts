/**
 * 历史数据迁移：早期落盘的文档里，节点跳转写作 `moji:doc/#<节点id>/teaching`
 * 或 `moji:node/<节点id>`。新协议只认 `unyra:nodes/<节点id>`（见 lib/nodeLink），
 * 点击解析不再兼容旧写法——这里在**读盘时**把旧链接一次性改写掉。
 *
 * 只改文本，不参与点击解析：旧语法仍然打不开，避免新文档继续长成旧格式。
 * 只迁移能一一对应的语义（教学文档 → 节点）；`moji:doc/#<id>/note` 指的是
 * 「某个节点下的笔记」，新协议没有等价的「节点 id」，不在这里硬猜。
 */
import type { LearnStore } from '../../learn/types'
import type { NodeRecord } from '../../learn/v4/types'

/** 旧节点链接：`moji:node/<id>` / `unyra:node/<id>`；旧教学文档链接：`moji:doc/#<id>/teaching` */
const LEGACY_LINK =
  /(?:moji|unyra):node\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})|(?:moji|unyra):doc\/(?:#)?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:\/teaching)?(?![0-9A-Za-z/])/g

/** 把一段正文里的旧节点链接改成 `unyra:nodes/<节点id>`；没有旧链接时原样返回 */
export function migrateLegacyNodeLinksText(text: string): string {
  return text.replace(LEGACY_LINK, (_whole, nodeId: string | undefined, docId: string | undefined) =>
    `unyra:nodes/${nodeId ?? docId}`,
  )
}

/**
 * 遍历节点 data 里的字符串。只克隆真正改过的分支，没改的节点保持原引用。
 * 用泛型递归而不是逐个字段判断：教学文档、笔记、大纲导读、超级文档正文都可能是
 * 旧链接的落点，漏掉一个就还会在界面上留一条打不开的链接。
 */
function rewriteStrings(value: unknown): unknown {
  if (typeof value === 'string') return migrateLegacyNodeLinksText(value)
  if (Array.isArray(value)) {
    let out: unknown[] | null = null
    value.forEach((item, i) => {
      const next = rewriteStrings(item)
      if (next === item) return
      if (!out) out = [...value]
      out[i] = next
    })
    return out ?? value
  }
  if (value && typeof value === 'object') {
    let out: Record<string, unknown> | null = null
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const next = rewriteStrings(item)
      if (next === item) continue
      if (!out) out = { ...(value as Record<string, unknown>) }
      out[key] = next
    }
    return out ?? value
  }
  return value
}

/** 读盘后迁移整份 store 里的旧节点链接；没有任何旧链接时返回原 store */
export function migrateLegacyNodeLinksInStore(store: LearnStore): LearnStore {
  let nodes: LearnStore['nodes'] | null = null
  for (const [id, node] of Object.entries(store.nodes)) {
    const data = rewriteStrings(node.data)
    if (data === node.data) continue
    if (!nodes) nodes = { ...store.nodes }
    nodes[id] = { ...node, data } as NodeRecord
  }
  return nodes ? { ...store, nodes } : store
}
