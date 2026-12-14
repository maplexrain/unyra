/**
 * 文档卡与互动课堂卡的卡面：两行正文摘要 / 空文档的「生成文档」/ 课堂的生成与副标题。
 *
 * 摘要那一块的高度是**钉死的两行**（DOC_LINES × DOC_LINE_H）：派生层按这个数字算卡高，
 * 碰撞检测与连线锚点都靠它，矮一行或高一行整张图就错位。
 */

import { t } from '../../../../i18n'
import { CARD_PAD_B, DOC_LINES, DOC_LINE_H, type CardView } from '../structureView'
import { LearnConceptIndex } from '../../note/LearnConceptIndex'

export interface DocBodyProps {
  card: CardView
  /** 当前目标内已存在节点的 key 集合：给概念列表标「已创建 / 待创建」 */
  knownConceptKeys?: Set<string>
  /** 点拓扑卡上的概念：固定挂这张文档卡，走正文 learn 链接同一条入口 */
  onLearnConcept?: (nodeId: string, term: string, hint?: string, at?: string) => void
  onGenerateDoc?: (nodeUuid: string) => void
  onGenerateClassroom?: (classroomId: string) => void
}

export function DocBody({ card, knownConceptKeys, onLearnConcept, onGenerateDoc, onGenerateClassroom }: DocBodyProps) {
  if (card.kind === 'doc' && card.excerpt) {
    const learn = card.learn ?? []
    /*
      有正文：**正好两行**摘要。
      外层只负责裁：高度就是两行的行高之和、**不带内边距**（溢出是在 padding box
      上裁的，留了 pb 就等于在第三行上开了一条 8px 的窗口，让它探出来半截）。
      内层留着 line-clamp-2 只为一件事：让第二行末尾出现省略号。
    */
    return (
      <>
        <div
          className="overflow-hidden px-3"
          style={{ height: DOC_LINES * DOC_LINE_H, marginBottom: learn.length ? 0 : CARD_PAD_B }}
        >
          <div className="line-clamp-2 text-[11px] text-ink-soft" style={{ lineHeight: `${DOC_LINE_H}px` }}>
            {card.excerpt}
          </div>
        </div>
        {learn.length > 0 && (
          <LearnConceptIndex
            entries={learn}
            knownConceptKeys={knownConceptKeys}
            variant="topo"
            onOpen={(entry) => onLearnConcept?.(card.uuid, entry.term, entry.hint || undefined, entry.at || undefined)}
          />
        )}
      </>
    )
  }

  if (card.kind === 'doc' && card.blank) {
    /*
      空文档：给「生成文档」。实体已就位（点目标项那一刻建的），
      点击把这份文档交给 agent 的工作流填充正文。
    */
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        <span className="text-[11px] text-ink-faint">{t('还没有正文')}</span>
        <button
          type="button"
          className="topo-btn shrink-0"
          onClick={() => {
            onGenerateDoc?.(card.uuid)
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
