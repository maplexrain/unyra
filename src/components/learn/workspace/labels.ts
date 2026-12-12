/*
 * 这个文件负责：拼接**给用户看的字符串**——
 * 删除试卷前那张「会连带删掉什么」的清单，以及一份文档「已经保存」的正文。
 *
 * 两者的共同点是「读数据算出一段文字」，不碰 DOM、不碰 React，
 * 因此能单独被测试，也能被弹窗与保存流程各自调用。
 */

import type { Exam } from '../../../learn/exam'
import { examMetaLine } from '../../../learn/exam'
import type { LearnStore, TabRef } from '../../../learn/types'
import { docOf } from '../../../learn/types'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { nodeById } from '../../../learn/v4/view'
import { t } from '../../../i18n'

/**
 * 删除一份**考过**的试卷之前，把会连带删掉的东西逐条列出来（第一档确认的正文）。
 *
 * 为什么要写全：试过一次的记录不是一个数字，而是作答、输入顺序、单题耗时、切屏明细、
 * 判分与导师写的错题讲解——用户点「删除」时心里该有个数。数出来的东西跟着数据走，
 * 不写死（「3 份错题讲解」是算出来的，不是一句套话）。
 */
export function examDeleteWarn(exam: Exam): string {
  const attempts = exam.attempts.length
  const graded = exam.attempts.filter((a) => a.status === 'graded').length
  const explained = exam.attempts.filter((a) => a.explanation).length
  const abandoned = exam.attempts.filter((a) => a.status === 'abandoned').length
  return [
    t('《{0}》考过 {1} 次，删除会一并移除：', exam.title, attempts),
    t('· 这 {0} 次考试的作答、输入顺序、单题耗时与切屏记录', attempts),
    graded ? t('· {0} 份判分结果与导师写的错题讲解（{1} 份）', graded, explained) : '',
    abandoned ? t('· {0} 次放弃考试的记录', abandoned) : '',
    t('· 试卷本身（{0} 题，{1}）', exam.questions.length, examMetaLine(exam)),
    '',
    t('这些都无法恢复。点「我了解」之后还会再问你一次。'),
  ]
    .filter((line) => line !== '')
    .join('\n')
}

/**
 * 一份文档**已经保存**的正文（节点文档 / 笔记），用来判断暂存区里那一份是不是真的改了。
 *
 * 本地文件不在 store 里（内容不进数据目录），返回空串——那条路的比较基准是刚从磁盘
 * 读回来的内容，由 LocalDoc 自己拿着（见它的 edit）。
 * 新建文件页签同样返回空串：它还没有落点，磁盘上什么都没有，基准就是**空文档**
 * （改回空串 = 又回到没写过，那条暂存自己消失）。
 */
export function savedTextOf(store: LearnStore, ref: TabRef): string {
  // 网页页签没有暂存正文（没有编辑器），与本地文件同路；工作区内部文件与本地文件同路
  //（基准由 LocalDoc 自己拿着）；守卫上下文、专注报告与系统页（设置/用量/记忆/导师设置/新建目标）
  // 同样没有暂存；新建文件页签的基准是空文档（见上）
  if (
    ref.kind === 'local' ||
    ref.kind === 'ws' ||
    ref.kind === 'web' ||
    ref.kind === 'video' ||
    ref.kind === 'sponsors' ||
    ref.kind === 'vim' ||
    ref.kind === 'settings' ||
    ref.kind === 'pluginPage' ||
    ref.kind === 'user' ||
    ref.kind === 'terminal' ||
    ref.kind === 'classroom' ||
    ref.kind === 'usage' ||
    ref.kind === 'schedule' ||
    ref.kind === 'mind' ||
    ref.kind === 'agentProfile' ||
    ref.kind === 'prompt' ||
    ref.kind === 'agentTeam' ||
    ref.kind === 'knowledge' ||
    ref.kind === 'guide' ||
    ref.kind === 'blank' ||
    ref.kind === 'draft'
  )
    return ''
  if (ref.kind === 'note') {
    const note = getNodeOfKind(store, ref.nodeId, 'note')
    return note ? note.data.content : ''
  }
  if (ref.kind === 'super') {
    const superdoc = getNodeOfKind(store, ref.nodeId, 'superdoc')
    return superdoc?.kind === 'superdoc' ? superdoc.data.html : ''
  }
  const node = nodeById(store, ref.nodeId)
  if (!node) return ''
  return docOf(node, 'teaching')
}
