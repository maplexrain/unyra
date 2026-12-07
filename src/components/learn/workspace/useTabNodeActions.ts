/**
 * 页签 / PDF 页面共用的「放进节点宇宙」与「就 PDF 选段提问」两条宿主动作。
 *
 * 从 LearnWorkspace 抽出来，不只是为了体积门禁：这两件事都属于「当前页签如何落到
 * 目标/导师」，与工作区渲染无关；集中在一处后，页签右键和 PDF 右键不会各写一套。
 */
import { useCallback } from 'react'
import type { Annotation, LearnStore, LearnTab, TabRef } from '../../../learn/types'
import type { FileOcrCache } from '../../../learn/v4/model'
import { updateFileNode } from '../../../learn/v4/view'
import type { useAgent } from '../../../learn/useAgent'
import { useWebNodeFromTab } from './useWebNodeFromTab'
import { useFileNodeFromTab } from './useFileNodeFromTab'
import { t } from '../../../i18n'

type AgentApi = ReturnType<typeof useAgent>

export interface TabNodeActionsDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  openOverlay: (goalId: string) => void
  openTab: (ref: TabRef) => void
  closeTab: (
    groupId: string,
    tabId: string,
    target: 'self' | 'others' | 'right' | 'all',
    opts?: { confirm?: boolean; skipDirty?: boolean },
  ) => void
  agent: AgentApi
}

export function useTabNodeActions({ getLatest, set, onToast, openOverlay, openTab, closeTab, agent }: TabNodeActionsDeps) {
  const makeWebNode = useWebNodeFromTab({ getLatest, set, onToast, openOverlay })
  const makeFileNode = useFileNodeFromTab({ getLatest, set, onToast, openTab, closeTab })

  /**
   * 未绑定网页页签点「标记」前的建节点：quiet 建卡，不弹拓扑浮层——用户还在原页上，
   * 只是要把这次标记存进节点。返回 nodeId 供调用方立刻写入。
   */
  const ensureWebNode = useCallback(
    (tab: LearnTab) => {
      const r = makeWebNode(tab, '', { quiet: true })
      return Promise.resolve(r ? { nodeId: r.nodeId } : null)
    },
    [makeWebNode],
  )

  /** PDF 阅览产生的标注 / OCR 缓存都写回文件节点（不再依赖 localStorage / caps 全局缓存） */
  const patchFileNode = useCallback(
    (nodeId: string, patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => {
      const r = updateFileNode(getLatest(), nodeId, patch)
      if ('error' in r) return
      set(r.store)
    },
    [getLatest, set],
  )

  /**
   * PDF 划词「询问」：PDF 是外部文件，不挂在任何节点上——把「哪份 PDF / 哪一页 /
   * 选段」写进上下文，交给当前显示的导师会话；引文进气泡，用户在聊天里能看到问了什么。
   */
  const askPdfSelection = useCallback(
    (payload: { question: string; text: string; pageNum: number; path: string; title: string }) => {
      const question = payload.question.trim()
      if (!question) return
      const s = getLatest()
      if (!s.activeGoalId) {
        onToast(t('先建一个学习目标，才有可以提问的导师'))
        return
      }
      const text = payload.text.trim()
      agent.send(question, {
        context:
          `【选段位置】我在 PDF「${payload.title}」（${payload.path}）第 ${payload.pageNum} 页选中了一段文字。` +
          `PDF 是外部文件，不在节点数据里；需要看原文时请让用户重新打开这一页或再贴上下文。` +
          `\n\n选段：\n${text.slice(0, 2000)}\n\n请针对这段内容回答我的疑问。`,
        quote: { text: text.slice(0, 300) },
      })
      onToast(t('已就选段提问，回复见角色阵容页签'))
    },
    [agent, getLatest, onToast],
  )

  return { makeWebNode, makeFileNode, ensureWebNode, patchFileNode, askPdfSelection }
}
