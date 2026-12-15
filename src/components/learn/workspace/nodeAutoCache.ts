/**
 * Write-back split for web tab → node: things the page itself produces (title / logo /
 * screenshot / body snapshot / clean-reading config) must land on 'the card behind the tab',
 * and that card now comes in two kinds:
 *
 * - `kind:'file'`: legacy local file cards / legacy fileKind:'web' cards;
 * - `kind:'web'`: web cards (a standalone type split out of file nodes on 2026-12-05).
 *
 * The two kinds have different field conventions (web cards have no url write path —
 * binding a url fixes it once and for all, see kinds/web), so split by kind here and
 * collect 'which side owns which fields' in one place; the host just passes the patch in.
 */
import type { LearnStore } from '../../../learn/types'
import { updateFileNode, updateWebNode } from '../../../learn/v4/view'
import type { BoundWebNode, WebNodeAutoPatch } from '../web/WebPage'

export interface AutoCacheDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
}

/** Write a patch into the card behind the tab; if the card no longer exists, drop it silently */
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
