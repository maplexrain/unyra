/**
 * 网页页签 → 节点的回写分流：页面自己长出来的东西（标题 / logo / 截图 / 正文快照 /
 * 纯净阅读配置）要落到「页签背后那张卡」上，而那张卡现在有两种：
 *
 * - `kind:'file'`：老的本地文件卡 / 老的 fileKind:'web' 卡；
 * - `kind:'web'`：网页卡（2026-12-05 从文件节点里分出来的独立类型）。
 *
 * 两种卡的字段口径不同（网页卡没有 url 写入这一路——url 绑定即定死，见 kinds/web），
 * 所以这里按 kind 分流，把「谁认哪些字段」收在一处，宿主只管把 patch 递进来。
 */
import type { LearnStore } from '../../../learn/types'
import { updateFileNode, updateWebNode } from '../../../learn/v4/view'
import type { BoundWebNode, WebNodeAutoPatch } from '../web/WebPage'

export interface AutoCacheDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
}

/** 把一份 patch 写进页签背后的那张卡；卡已经不在了就静默丢弃 */
export function applyNodeAutoCache(deps: AutoCacheDeps, node: BoundWebNode, patch: WebNodeAutoPatch): void {
  const latest = deps.getLatest()
  const r =
    node.kind === 'web'
      ? updateWebNode(latest, node.id, patch)
      : updateFileNode(latest, node.id, {
          title: patch.title,
          pureMode: patch.pureMode,
          whitelist: patch.whitelist,
          blacklist: patch.blacklist,
          domFilter: patch.domFilter,
          cachedContent: patch.cachedContent,
          cachedAt: patch.cachedAt,
        })
  if (!('error' in r)) deps.set(r.store)
}
