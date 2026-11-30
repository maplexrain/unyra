/**
 * 消息列表那一段 JSX：空状态、摘要分界线、每条消息（含隐藏指令的分界条）、
 * 流式内容与思考中的波浪条。
 *
 * 从 AgentPanel 的 return 里整段搬出来，只把「谁调用了它」换成 props：编辑 / 删除 /
 * 打开大图依旧回调上去，编辑框与操作按钮仍旧在原本的位置。
 * 定位条那一份 DOM 不在这里——它是挂在整块面板上的，见 MsgRail.tsx。
 *
 * 拆成 hook（而不是直接写成组件）是为了满足 oxlint 的 fast-refresh 规则：
 * 一个 .tsx 只导出组件，别的东西（这里是 MessageListProps）另放 MessageList.tsx。
 *
 * 每条消息本身（画法与 memo）在 MessageBubble.tsx 的 MessageRow 里，这里只把它们排成一列。
 */

import { useMemo, useRef } from 'react'
import { Sparkles } from 'lucide-react'
import WaveBars from '../../WaveBars'
import { CompactionDivider } from './CompactionDivider'
import { HiddenDivider, MessageRow, Parts } from './MessageBubble'
import { MindMessageRow } from './MindMessageRow'
import { useRecentWindow } from './useRecentWindow'
import type { MessageListProps, WorkTimelineMessage } from './MessageList'
import type { InjectItem } from './partGroups'
import type { ConversationMessage } from '../../../agent/types'
import { isPromptInject } from '../../../agent/messageKind'
import { t } from '../../../i18n'

/**
 * 把消息列切成渲染段。
 *
 * 两类隐藏消息在界面上**去向不同**（判据见 agent/messageKind）：
 * - **工作流指令**（出卷 / 阅卷 / 开讲 / 压缩…）：按**相邻**归成一段，画一条分界条。
 *   相邻的融成一条——工作流连着触发两下，各画各的就是两条紧贴的横线。
 * - **提示词注入**（人格 / 文档格式 / 技能库 / 提示词模块）：不画分界条，攒起来交给
 *   **紧接着的那条导师回复**，排在最前面逐项平铺。它们与思考、工具调用是同一层的
 *   东西（这一轮凭什么这么答），从前挤在分界条上会把那行字挤爆。
 *
 * 攒着的那几条若碰上一条**用户自己发的**消息，就继续往下带：它们是为「这一轮的回答」
 * 注入的，跟着回答走才说得通。整段消息里都没有回复（用户刚发出去、导师还没开口）时
 * 由调用方交给正在流式的那一段（见返回的 pending）。
 */
type Segment =
  | { kind: 'marks'; msgs: ConversationMessage[]; start: number }
  | { kind: 'row'; m: ConversationMessage; at: number; prelude?: InjectItem[] }

/** 思维列表的展示顺序：role 的分段与 work 消息按时间戳混排，后者不参与上下文 */
type TimelineItem =
  | { kind: 'segment'; key: string; ts: number; seq: number; seg: Segment }
  | {
      kind: 'work'
      key: string
      ts: number
      seq: number
      item: WorkTimelineMessage
      /** 稳定的 work 标识对象：免得每次渲染都新建，把 memo 过的 MindMessageRow 整棵打掉 */
      work: { id: string; name: string }
    }

/** 隐藏消息 → 过程行里那一条（标签取 mark，正文取它进上下文的原文） */
function toInjectItem(m: ConversationMessage): InjectItem {
  return {
    type: 'inject',
    id: m.id,
    label: t(m.mark ?? '提示词注入'),
    text: m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n').trim(),
  }
}

function toSegments(messages: ConversationMessage[]): { segments: Segment[]; pending: InjectItem[] } {
  const segments: Segment[] = []
  /** 已经攒下、还没交给任何一条回复的提示词注入 */
  let pending: InjectItem[] = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.hidden) {
      if (isPromptInject(m)) {
        pending.push(toInjectItem(m))
        continue
      }
      const last = segments[segments.length - 1]
      if (last && last.kind === 'marks') last.msgs.push(m)
      else segments.push({ kind: 'marks', msgs: [m], start: i })
      continue
    }
    if (m.role === 'assistant' && pending.length) {
      segments.push({ kind: 'row', m, at: i, prelude: pending })
      pending = []
      continue
    }
    segments.push({ kind: 'row', m, at: i })
  }
  return { segments, pending }
}

/**
 * 空态文案表（键 = role id）：标题、一句话职责、可选的「可以这样对我说」建议。
 * 可交流 role 给建议（用户能直接输入）；工作流驱动的 role 不给建议（输入区是锁着的）。
 */
const EMPTY_COPY: Record<string, { ready: string; body: string; suggestions?: string[] }> = {
  tutor: {
    ready: '导师龟已就绪',
    body: '针对当前知识点随思提问、拆解推导或生成笔记',
    suggestions: ['用直白的例子解释这个概念', '帮我梳理要点并整理进笔记', '针对难点出一道随堂小测验'],
  },
  dispatcher: {
    ready: '经理龟已就绪',
    body: '我只做调度：把需求说给我，我分派给合适的 Agent 或 work，并跟踪到交付；具体任务不由我处理。',
    suggestions: ['把我的需求分派出去', '现在有哪些 work 在跑？', '查一下做题龟现在的进度'],
  },
  examiner: {
    ready: '做题龟已就绪',
    body: '承接出卷与阅卷任务（工作流与 role 派单触发），照规程交付试卷与错题讲解',
  },
  designer: {
    ready: '设计龟已就绪',
    body: '承接互动课堂课件与超级实验室（工作流与 role 派单触发），画面与交互按规程交付',
  },
  researcher: {
    ready: '调研龟已就绪',
    body: '承接联网调研与内置浏览器操作（会话由工作流与 role 派单触发）',
  },
  fixer: {
    ready: '维修龟已就绪',
    body: '承接函数图像语法修复（由文档里的报错卡片触发）',
  },
}

export function useMessageList({
  messages,
  summaryStart,
  summary,
  summaryOpen,
  setSummaryOpen,
  streaming,
  running,
  loopLabel,
  flashId,
  msgRefs,
  onResumeNotice,
  setBubblePreview,
  onOpenFile,
  onSelectPrompt,
  goalId,
  /** 空态随 role：voice id（role id）与显示名；不给 = 导师口径（老调用方零改动） */
  emptyVoice,
  emptyName,
  mind = false,
  agentName = '',
  workMessages = [],
  resetKey = '',
}: MessageListProps) {
  /*
   * work 标识对象按 workId 缓存：work 的 task 一更新，上游会重建整个 workMessages /
   * timeline 数组；如果每条都新建 `{id,name}`，memo 过的 MindMessageRow 会被整片打掉。
   */
  const workMetaRef = useRef<Map<string, { id: string; name: string }>>(new Map())
  /*
   * 分段只在 messages 变了之后重算：流式写作时 messages 身份不变（正在长的那一段
   * 走 streaming，见 AgentPanel），于是 prelude 数组的身份也稳定——memo 过的消息行
   * 不会因为每个 chunk 重渲染一次而被打掉。
   */
  const { segments, pending } = useMemo(() => toSegments(messages), [messages])
  /** work 消息只做展示：过滤隐藏项，按时间戳插进 role 消息之间，绝不写回 messages。 */
  const workRows = useMemo(
    () => (mind ? workMessages.filter(({ m }) => !m.hidden) : []),
    [mind, workMessages],
  )
  const timeline = useMemo(() => {
    const workMetaOf = (id: string, name: string): { id: string; name: string } => {
      const cached = workMetaRef.current.get(id)
      if (cached && cached.name === name) return cached
      const next = { id, name }
      workMetaRef.current.set(id, next)
      return next
    }
    /*
     * 严格按原始 ts 混排：work 与 role 共用一条时间线，不按 work 分组、也不为保持
     * 某个 work 的会话顺序而改写排序值。同 ts 时按进入时间线的先后稳定排。
     */
    const items: TimelineItem[] = []
    segments.forEach((seg, index) => {
      items.push({
        kind: 'segment',
        key: seg.kind === 'marks' ? 'marks:' + seg.msgs[0].id : 'row:' + seg.m.id,
        ts: (seg.kind === 'marks' ? seg.msgs[0]?.ts : seg.m.ts) ?? 0,
        seq: index,
        seg,
      })
    })
    workRows.forEach((item, index) => {
      items.push({
        kind: 'work',
        key: 'work:' + item.workId + ':' + item.m.id,
        ts: item.ts,
        seq: segments.length + index,
        item,
        work: workMetaOf(item.workId, item.workName),
      })
    })
    return items.sort((a, b) => a.ts - b.ts || a.seq - b.seq)
  }, [segments, workRows])
  /*
   * 只挂最近一屏：完整 messages / workMessages 仍在 store 里（搜索/定位/导出照旧），
   * 但 DOM 里不再一次铺几万条。思维列表与群聊共用同一套窗口策略，窗口单位是
   * 「已经混排好的时间线条目」——这样 work 消息再多也只会挂最近一页。
   */
  const { start, hasOlder, sentinelRef } = useRecentWindow(timeline.length, resetKey)
  const visibleTimeline = timeline.slice(start)
  const emptyCopy = EMPTY_COPY[emptyVoice ?? 'tutor'] ?? EMPTY_COPY.tutor
  const suggestions = useMemo(() => emptyCopy.suggestions ?? [], [emptyCopy])

  return (
    <>
      {messages.length === 0 && !streaming && (
        <div className="my-auto flex flex-col items-center justify-center px-4 py-8 text-center select-none animate-in fade-in duration-300">
          <div className="flex h-11 w-11 items-center justify-center text-seal/80">
            <Sparkles size={26} className="stroke-[1.6]" />
          </div>
          <h4 className="mt-2 text-[14.5px] font-medium tracking-wide text-ink-strong">
            {emptyName?.trim() ? emptyName.trim() + ' · ' + t(emptyCopy.ready) : t('导师龟已就绪')}
          </h4>
          <p className="mt-1 max-w-[280px] text-[12px] leading-relaxed text-ink-soft">
            {t(emptyCopy.body)}
          </p>
          {suggestions.length > 0 && (
          <div className="mt-5 flex flex-col items-center gap-2 text-[11.5px] text-ink-faint">
            <span className="text-[11px] text-ink-faint/70">{t('可以这样对我说：')}</span>
            <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-[340px]">
              {suggestions.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => onSelectPrompt?.(item)}
                  className="rounded-full px-2.5 py-1 text-[11.5px] text-ink-soft transition-colors duration-150 hover:text-seal cursor-pointer"
                >
                  “{item}”
                </button>
              ))}
            </div>
          </div>
          )}
        </div>
      )}

      {/* 顶部哨兵：进入视口前 120px 就补上一页；真源仍在 store，滚回去还能继续加载 */}
      {hasOlder ? (
        <div className="mb-2 flex items-center justify-center text-[10.5px] text-ink-faint">
          向上滚动加载更早的消息…
        </div>
      ) : null}
      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />

      {/* 摘要卡永远在最上面：压缩之后它就是第一条消息（旧消息全部失活、只作显示） */}
      {summary && (
        <CompactionDivider summary={summary} open={summaryOpen} onToggle={() => setSummaryOpen((v) => !v)} />
      )}

      {visibleTimeline.map((item) => {
        if (item.kind === 'work') {
          return (
            <MindMessageRow
              key={item.key}
              m={item.item.m}
              agentName={agentName}
              faded={false}
              flash={flashId === item.item.m.id}
              msgRefs={msgRefs}
              onResumeNotice={onResumeNotice}
              setBubblePreview={setBubblePreview}
              onOpenFile={onOpenFile}
              goalId={goalId}
              work={item.work}
            />
          )
        }

        const seg = item.seg
        /*
         * 一条消息一行，行自己 memo 过（见 MessageBubble 的 MessageRow）：
         * 能变的东西（消息本体、是否失活、是否在闪、是否待确认删除、正在编辑的文本、
         * 以及并进过程组的那几条提示词注入）都在 props 里，流式逐跳重渲染时
         * 没变过的那些就整棵子树跳过。
         */
        if (seg.kind === 'marks') {
          return (
            <HiddenDivider
              key={item.key}
              msgs={seg.msgs}
              faded={seg.start < summaryStart}
              flash={seg.msgs.some((m) => m.id === flashId)}
              msgRefs={msgRefs}
            />
          )
        }
        const m = seg.m
        const rowProps = {
          m,
          prelude: seg.prelude,
          faded: seg.at < summaryStart,
          flash: flashId === m.id,
          msgRefs,
          onResumeNotice,
          setBubblePreview,
          onOpenFile,
          goalId,
        }
        return mind ? (
          <MindMessageRow key={item.key} {...rowProps} agentName={agentName} />
        ) : (
          <MessageRow key={item.key} {...rowProps} />
        )
      })}

      {streaming && streaming.length > 0 &&
        (mind ? (
          <MindMessageRow
            m={{
              id: 'live:role',
              role: 'assistant',
              ts: 0,
              parts: streaming,
            }}
            hideTime
            agentName={agentName}
            faded={false}
            flash={false}
            setBubblePreview={setBubblePreview}
            onOpenFile={onOpenFile}
            goalId={goalId}
            prelude={pending.length ? pending : undefined}
            streaming
          />
        ) : (
          <div className="mb-4">
            {/*
              还没落库的那一轮：攒下的提示词注入交给它——与落库之后并进回复是同一个位置，
              用户不会在这一轮收口时看到那几行「跳」一下。
            */}
            <Parts parts={streaming} prelude={pending.length ? pending : undefined} streaming={true} />
          </div>
        ))}

      {/* 没有流式内容、也没有回复可挂的注入（极少见：用户刚发出、导师还没开口）：自己成一组 */}
      {pending.length > 0 && !(streaming && streaming.length > 0) && (
        <div className="mb-4">
          <Parts parts={[]} prelude={pending} />
        </div>
      )}

      {/*
        loop 进行中的波浪条：挂在最后一条消息（或正在流式输出的那段）下方。
        这里的意义是「证明没卡」——思考与工具执行都可能安静十几秒，
        没有这个反馈，用户会以为坏了。running 一结束就随之卸载。
      */}
        {running && (
          <div className="moji-in-soft mb-4 flex items-center gap-2.5 text-[12.5px] text-ink-faint">
            <WaveBars className="text-seal" />
            {/*
              moji-sheen：文字上有一道循环掠过的高光（见 styles/motion.css）。
              它自己带字色（渐变裁进字里），所以这里不必再给 text-* 类；
              关掉动效偏好时那一条会把颜色退回 ink-faint。
            */}
            <span className="moji-sheen">{loopLabel}</span>
          </div>
        )}
    </>
  )
}
