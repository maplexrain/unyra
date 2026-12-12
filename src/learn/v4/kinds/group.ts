/**
 * group（归纳节点）——**纯视觉归纳**，不承载业务语义。
 *
 * 它只保存被内嵌节点的 uuid 引用（`data.memberIds`），不复制实体、不接管它们的
 * 父子关系，也不记录任何接入 / 连线。数据层面归纳节点与被内嵌节点是同一父级下的
 * 兄弟；派生画布时把被引用节点的卡片收进归纳卡的行里，连线仍从真实节点出发。
 *
 * 约束：
 * - 归纳节点挂在“子节点过多”的父级下，成员与它是同父兄弟；
 * - 只能归纳非大纲节点（大纲有自己的目标项接口，语义完全不同）；
 * - 归纳节点自己不能作为连线端点（连出去 / 接进来都直接找被内嵌节点）；
 * - 被内嵌节点必须无父级，或与归纳节点同父级（见 `ops.addGroupMember`）。
 */

import type { GroupData, NodeKindSpec } from '../types'
import { GROUP_CARD_W, groupCardHeight } from '../canvasMetrics'
import { isRecord, list } from './shared'

const MAX_MEMBERS = 60

/** 中文名按拼音、数字按数值；同名再比类型，最后比创建时间 */
const MEMBER_COLLATOR = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

/** 创建时间可能是毫秒数或 ISO 串；缺失的排最后，不让排序抖动 */
function compareCreatedAt(a: number | string | undefined, b: number | string | undefined): number {
  const at = a === undefined ? Number.POSITIVE_INFINITY : typeof a === 'number' ? a : Date.parse(a)
  const bt = b === undefined ? Number.POSITIVE_INFINITY : typeof b === 'number' ? b : Date.parse(b)
  if (Number.isNaN(at) && Number.isNaN(bt)) return 0
  if (Number.isNaN(at)) return 1
  if (Number.isNaN(bt)) return -1
  return at - bt
}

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
    summary:
      '归纳节点——挂在“子节点过多的父级”下面，收纳该父级的其他子节点：group 与成员是同级兄弟，只保存 uuid 引用，不改变成员的父子关系与连线，也不承载业务语义。',
    createFields:
      'title、parentId（必须是“子节点过多的那个父级”的 id；group 与成员同父）、tags、data.memberIds[]（先留空，建好后用 node.groupAdd 逐个收同父兄弟；不要填成员 parentId）',
    updateFields: 'title、data.memberIds（优先用 node.groupAdd / node.groupRemove 维护，避免绕过同父校验）',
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
          ...(ctx.fileOf?.(uuid) ? { fileUrl: ctx.fileOf(uuid)!.url } : {}),
          ...(ctx.createdAtOf?.(uuid) ? { createdAt: ctx.createdAtOf?.(uuid) } : {}),
        }]
      })
      // 归纳列表是阅读用的目录，顺序必须稳定：名称 → 类型 → 创建时间。
      members.sort(
        (a, b) =>
          MEMBER_COLLATOR.compare(a.title, b.title) ||
          MEMBER_COLLATOR.compare(a.kind, b.kind) ||
          compareCreatedAt(a.createdAt, b.createdAt),
      )
      return {
        title: node.title || '归纳',
        subtitle: members.length ? `归纳了 ${members.length} 个节点` : '把非大纲节点拖进来',
        members,
        blank: members.length === 0,
      }
    },
  },
}
