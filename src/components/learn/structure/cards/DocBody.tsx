/**
 * 文档卡与互动课堂卡的卡面：两行正文摘要 / 空文档的「生成文档」/ 课堂的生成与副标题。
 *
 * 摘要那一块的高度是**钉死的两行**（DOC_LINES × DOC_LINE_H）：派生层按这个数字算卡高，
 * 碰撞检测与连线锚点都靠它，矮一行或高一行整张图就错位。
 */

import { t } from '../../../../i18n'
import { outlineUuid } from '../../../../learn/outlineId'
import { CARD_PAD_B, DOC_LINES, DOC_LINE_H, type CanvasEdge, type CardView } from '../structureView'

export interface DocBodyProps {
  card: CardView
  /** 整张图按 uuid 查卡（拼「生成文档」的意图时要用上游大纲与它认领的目标项） */
  byId: Map<string, CardView>
  edges: CanvasEdge[]
  onGenerateDoc?: (nodeUuid: string, hint?: string) => void
  onGenerateClassroom?: (classroomId: string) => void
}

export function DocBody({ card, byId, edges, onGenerateDoc, onGenerateClassroom }: DocBodyProps) {
  if (card.kind === 'doc' && card.excerpt) {
    /*
      有正文：**正好两行**摘要。
      外层只负责裁：高度就是两行的行高之和、**不带内边距**（溢出是在 padding box
      上裁的，留了 pb 就等于在第三行上开了一条 8px 的窗口，让它探出来半截）。
      内层留着 line-clamp-2 只为一件事：让第二行末尾出现省略号。
    */
    return (
      <div className="overflow-hidden px-3" style={{ height: DOC_LINES * DOC_LINE_H, marginBottom: CARD_PAD_B }}>
        <div className="line-clamp-2 text-[11px] text-ink-soft" style={{ lineHeight: `${DOC_LINE_H}px` }}>
          {card.excerpt}
        </div>
      </div>
    )
  }

  if (card.kind === 'doc' && card.blank) {
    /*
      空文档：给「生成文档」。实体已就位（点目标项那一刻建的），
      点击把「父大纲 + 所占目标项」作为意图一并交给 agent 的工作流。
    */
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        <span className="text-[11px] text-ink-faint">{t('还没有正文')}</span>
        <button
          type="button"
          className="topo-btn shrink-0"
          onClick={() => {
            // 意图：它挂在哪份大纲的哪条目标项下（按 key 对上号的那条）——树边可能落在它的大纲卡上（嵌套接入）
            const face = byId.has(outlineUuid(card.uuid)) ? outlineUuid(card.uuid) : card.uuid
            const upstream = edges.find((e) => e.to === face)
            const upstreamCard = upstream ? byId.get(upstream.from) : undefined
            const slotTitle = upstreamCard?.slots?.find((s) => s.childId === face)?.title
            const hint =
              upstreamCard && slotTitle
                ? `【本轮是空文档填充】文档节点已就位（uuid ${card.uuid}）：教学文档直接写进它（api.node.get 后用 api.node.update 写 data.teaching），不要创建任何新节点、不要拆下一层大纲。它的定位：大纲「${upstreamCard.title}」里「${slotTitle}」这条目标项的落地文档——正文围绕这条目标项展开，范围与同纲其他目标项错开。`
                : undefined
            onGenerateDoc?.(card.uuid, hint)
          }}
        >
          {t('生成文档')}
        </button>
      </div>
    )
  }

  if (card.kind === 'classroom' && card.blank) {
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        <span className="text-[11px] text-ink-faint">{t('课件尚为空白')}</span>
        <button type="button" className="topo-btn shrink-0" onClick={() => onGenerateClassroom?.(card.uuid)}>
          {t('生成课堂')}
        </button>
      </div>
    )
  }

  return (
    <div title={card.subtitle} className="truncate px-3 pb-2 text-[11px] text-ink-soft">
      {card.subtitle}
    </div>
  )
}
