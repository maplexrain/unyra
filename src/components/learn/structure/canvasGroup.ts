/** 归纳卡的指针命中辅助：成员卡不单独渲染，必须从归纳卡的行反查真实节点。 */
import type { CardView } from './structureView'

/** 从归纳卡的行里反查出那个真实节点的最小卡面（成员卡本身不单独渲染） */
export function memberCardOf(cards: CardView[], memberId: string): CardView | null {
  for (const card of cards) {
    if (card.kind !== 'group') continue
    const member = card.members?.find((m) => m.uuid === memberId)
    if (member) return { ...card, uuid: member.uuid, kind: member.kind, members: undefined }
  }
  return null
}

/** 指针压在归纳卡的哪一行上：行 DOM 带 data-group-member，返回对应真实节点 */
export function groupMemberAtPoint(group: CardView, clientX: number, clientY: number): CardView | null {
  if (typeof document === 'undefined') return null
  const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-group-member]')
  const memberId = el?.dataset.groupMember
  if (!memberId) return null
  const member = group.members?.find((m) => m.uuid === memberId)
  return member ? { ...group, uuid: member.uuid, kind: member.kind, members: undefined } : null
}
