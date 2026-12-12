/**
 * group（归纳节点）——**纯视觉归纳**，不承载业务语义。
 *
 * 它只保存被内嵌节点的 uuid 引用（`data.memberIds`），不复制实体、不接管它们的
 * 父子关系，也不记录任何接入 / 连线。数据层面归纳节点与被内嵌节点是同一父级下的
 * 兄弟；派生画布时把被引用节点的卡片收进归纳卡的行里，连线仍从真实节点出发。
 *
 * 约束：
 * - 只能归纳非大纲节点（大纲有自己的目标项接口，语义完全不同）；
 * - 归纳节点自己不能作为连线端点（连出去 / 接进来都直接找被内嵌节点）；
 * - 被内嵌节点必须无父级，或与归纳节点同父级（见 `ops.addGroupMember`）。
 */

import type { GroupData, NodeKindSpec } from '../types'
import { GROUP_CARD_W, groupCardHeight } from '../canvasMetrics'
import { isRecord, list } from './shared'

const MAX_MEMBERS = 60

/** 只收纯 uuid 字符串；去重、保序，非法项丢掉 */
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
  label: '归纳',
  maxParents: 1,
  allowedChildren: [],

  createData(input) {
    return { ok: true, data: toData(input, null) }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'group 的 data 必须是对象' }
    return { ok: true, data: toData(patch.data, prev.data) }
  },

  agentDoc: {
    summary: '归纳节点——纯视觉收纳：只保存若干非大纲节点的 uuid 引用，不改变它们的父子关系与连线；不要用它承载业务语义。',
    createFields: 'title、data.memberIds[]（被内嵌节点的 uuid，可空）',
    updateFields: 'title、data.memberIds（被内嵌节点的 uuid 列表）',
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
        return !!kind && kind !== 'outline' && kind !== 'group'
      }).length
      return groupCardHeight(count)
    },
    present(node, ctx) {
      const members = node.data.memberIds.flatMap((uuid) => {
        const kind = ctx.kindOf(uuid)
        if (!kind || kind === 'outline' || kind === 'group') return []
        return [{
          uuid,
          title: ctx.titleOf(uuid) || '未命名节点',
          kind,
          childCount: ctx.linksOf?.(uuid).length ?? ctx.childCount(uuid),
        }]
      })
      return {
        title: node.title || '归纳',
        subtitle: members.length ? `归纳了 ${members.length} 个节点` : '把非大纲节点拖进来',
        members,
        blank: members.length === 0,
      }
    },
  },
}
