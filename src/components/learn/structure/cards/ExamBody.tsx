/**
 * 试卷卡与超级文档卡的卡面：作答记录（一行一次）/ 开始考试 / 还没生成内容时的「生成」。
 *
 * 按钮必须是**真按钮**：画布容器在 pointerdown 上捕获指针，非白名单元素的 click 会被吞掉。
 */

import { t } from '../../../../i18n'
import type { LearnStore } from '../../../../learn/types'
import { findUpstreamDoc, getNodeOfKind } from '../../../../learn/v4/selectors'
import type { ExamActions, NodeDocActions } from '../../explorer/types'
import { SLOT_ROW, type CardView } from '../structureView'

export interface ExamBodyProps {
  card: CardView
  store: LearnStore
  docs: NodeDocActions
  exams: ExamActions
  /** exam / superdoc 的宿主文档 uuid（空白卡上「生成」按钮用）；null = 还没挂到文档上 */
  leafOwnerNodeId: string | null
  onToast?: (msg: string) => void
}

export function ExamBody({ card, store, docs, exams, leafOwnerNodeId, onToast }: ExamBodyProps) {
  const startExam = () => {
    const exam = getNodeOfKind(store, card.uuid, 'exam')
    const host = exam ? findUpstreamDoc(store, exam.id) : undefined
    if (exam && !host) {
      onToast?.(t('这份试卷还没绑到文档上：拖线连到某张文档卡之后就能开考'))
      return
    }
    if (exam && host) exams.onStart(host.id, exam.id)
  }

  const attempts = card.attempts ?? []

  if (card.kind === 'exam' && attempts.length > 0) {
    return (
      <div className="flex flex-col pb-2">
        <div className="flex items-center justify-between border-b border-line/40 px-3 pt-0.5 pb-1">
          <span className="text-[10px] text-ink-faint">{t('作答记录 ({0})', attempts.length)}</span>
          <button
            type="button"
            title={t('开始考试（打开独立考试窗口）')}
            onClick={startExam}
            className="topo-btn shrink-0"
          >
            {t('开始考试')}
          </button>
        </div>
        {attempts.map((row) => (
          <button
            key={row.n}
            type="button"
            title={t('打开这一次考试的记录（卷子 + 作答 + 判分 + 错题讲解）')}
            onClick={() => {
              const exam = getNodeOfKind(store, card.uuid, 'exam')
              const host = exam ? findUpstreamDoc(store, exam.id) : undefined
              if (exam && host) exams.onOpenRecord(host.id, exam.id, row.attemptId)
            }}
            className="flex w-full cursor-pointer items-center gap-1.5 px-3 text-left text-[11px] text-ink-soft transition-colors hover:bg-seal/[0.07]"
            style={{ height: SLOT_ROW }}
          >
            <span className="shrink-0 text-ink-faint">第 {row.n} 次</span>
            <span className="min-w-0 flex-1 truncate">{row.label}</span>
          </button>
        ))}
      </div>
    )
  }

  if (card.kind === 'exam' && !card.blank) {
    /* 有内容的试卷（还没有作答记录）：显示考试按钮 */
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        <span title={card.subtitle} className="min-w-0 flex-1 truncate text-[11px] text-ink-soft">
          {card.subtitle}
        </span>
        <button
          type="button"
          title={t('开始考试（打开独立考试窗口）')}
          onClick={startExam}
          className="topo-btn shrink-0"
        >
          {t('开始考试')}
        </button>
      </div>
    )
  }

  if (card.blank && leafOwnerNodeId) {
    /*
      还没生成内容的试卷 / 超级文档：给一颗「生成」——出卷会先问类型与难度，
      超级实验室会先问想做什么实验。**已经生成好的不再显示**（subtitle 就是内容在那里）。
    */
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        <span title={card.subtitle} className="min-w-0 flex-1 truncate text-[11px] text-ink-soft">
          {card.subtitle}
        </span>
        <button
          type="button"
          className="topo-btn shrink-0"
          onClick={() =>
            card.kind === 'exam'
              ? docs.onNewExam(leafOwnerNodeId)
              : docs.onNewSuperDoc(leafOwnerNodeId, card.title)
          }
        >
          {card.kind === 'exam' ? t('生成试卷') : t('生成超级文档')}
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
