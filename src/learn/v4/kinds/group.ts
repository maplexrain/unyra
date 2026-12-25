/**
 * group (grouping node) — **pure visual grouping**, carrying no business semantics.
 *
 * It stores only uuid references to embedded nodes (`data.memberIds`), copies no
 * entities, and records no attachment / connection. At the data level a grouping node
 * and its embedded nodes are siblings under the same parent; when deriving canvas, the
 * referenced nodes' cards are folded into the grouping card's row, and edges still
 * originate from the real nodes. The grouping relationship is not an edge, **the act
 * of grouping does not change members' parent-child relations**; but when a group is
 * connected as an ordinary edge endpoint, its members bind together to that new parent
 * (see `ops.linkNodes`). The grouping relationship still produces no edge.
 *
 * Constraints:
 * - a grouping node hangs under a parent with 'too many child nodes'; members are its
 *   same-parent siblings;
 * - the grouping node itself may have 1 upstream but **no downstream attachment point**:
 *   it is only connected in as a mount target for a parent;
 * - embedded nodes must have no parent, or share the grouping node's parent (see
 *   `ops.addGroupMember`).
 */

import type { GroupData, NodeKindSpec } from '../types'
import { t } from '../../../i18n'
import { GROUP_CARD_W, groupCardHeight } from '../canvasMetrics'
import { isRecord, list } from './shared'

const MAX_MEMBERS = 60

/** Keep pure uuid strings only; de-duplicate, preserve order, drop invalid items */
function toMemberIds(raw: unknown, prev: GroupData | null): string[] {
  const source = raw === undefined ? (prev?.memberIds ?? []) : raw
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of list<unknown>(source)) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= MAX_MEMBERS) break
  }
  return out
}

function toData(raw: unknown, prev: GroupData | null): GroupData {
  const src = isRecord(raw) ? raw : {}
  return { memberIds: toMemberIds(src.memberIds, prev) }
}

export const groupKind: NodeKindSpec<'group'> = {
  kind: 'group',
  label: 'Group node',

  createData(input) {
    return { ok: true, data: toData(input, null) }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'group data must be an object' }
    return { ok: true, data: toData(patch.data, prev.data) }
  },

  agentDoc: {
    summary:
      'Grouping node — attaches under a parent with too many children to collect the parent\'s other children: group and members are siblings under the same parent, only storing uuid references without changing member hierarchy. Grouping is not an edge; group only accepts upstream connections and has no downstream port of its own — when another node connects to group, all members together bind that node as parent (each member\'s previous upstream is replaced, keeping a single upstream).',
    createFields:
      'title, parentId (must be the id of the parent with too many children; group and members share the same parent), tags, data.memberIds[] (leave empty first; after creating, use node.groupAdd to collect sibling members one by one; do not set member parentId)',
    updateFields: 'title, data.memberIds (prefer node.groupAdd / node.groupRemove to maintain, avoiding bypassing same-parent checks)',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      memberIds: node.data.memberIds,
    }
  },

  canvas: {
    width: GROUP_CARD_W,
    measureHeight(node, ctx) {
      const count = node.data.memberIds.filter((uuid) => {
        const kind = ctx.kindOf(uuid)
        return !!kind && kind !== 'group'
      }).length
      return groupCardHeight(count)
    },
    present(node, ctx) {
      // Member order = the array order of data.memberIds = the order the user grouped them in.
      // Do not re-sort by name / type / time: that would move nodes the user just dragged in elsewhere.
      const members = node.data.memberIds.flatMap((uuid) => {
        const kind = ctx.kindOf(uuid)
        if (!kind || kind === 'group') return []
        const summary = ctx.summaryOf?.(uuid)
        const tags = ctx.tagsOf?.(uuid)
        const file = ctx.fileOf?.(uuid)
        const web = ctx.webOf?.(uuid)
        return [{
          uuid,
          title: ctx.titleOf(uuid) || t('Untitled node'),
          kind,
          childCount: ctx.linksOf?.(uuid).length ?? ctx.childCount(uuid),
          ...(file ? { fileUrl: file.url } : {}),
          ...(web?.url ? { web } : {}),
          ...(ctx.createdAtOf?.(uuid) ? { createdAt: ctx.createdAtOf?.(uuid) } : {}),
          ...(summary ? { subtitle: summary } : {}),
          ...(tags?.length ? { tags } : {}),
        }]
      })
      return {
        title: node.title || t('Group'),
        subtitle: members.length
          ? t('Grouped {0} nodes', members.length)
          : t('Drag other nodes in'),
        members,
        blank: members.length === 0,
      }
    },
  },
}
