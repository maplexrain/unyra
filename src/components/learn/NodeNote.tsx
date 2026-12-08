import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Annotation, AnnotationStyle, AnnotationTurn, DocKind, DocNotepadItem, GoalKnowledgeItem, KnowledgeNode } from '../../learn/types'
import type { UnderstandRequest, UnderstandTabContext } from '../../learn/ai/understand'
import UnderstandChatPanel from './understand/UnderstandChatPanel'
import type { NoteFormat } from '../../learn/noteFormat'
import { renderTypst } from '../../lib/typst/render'
import { sanitizeHtml } from '../../lib/sanitize'
import type { LocalImageResolver } from '../../lib/docImages'
import { canAnnotate } from '../../lib/annotation'
import { renderNote } from '../../lib/markdown'
import { maskChipTokens, restoreChipTokens } from '../../lib/chipSyntax'
import type { OutlineHandle } from '../../lib/outline'
import { DocBody } from './note/DocBody'
import type { NotepadPatch } from './note/DocNotepad'
import { DocContextMenu } from './note/docContextMenu'
import { useDocContextMenu, type SourceSpan } from './note/useDocContextMenu'
import { useAnnotationLayer } from './note/useAnnotationLayer'
import { useDocOutline, useDocScrollMemory, useDocZoom } from './note/useDocView'
import { useQuoteHighlight } from './note/useQuoteHighlight'
import { useMemoryMode } from './note/useMemoryMode'
import { memoryDocKey } from '../../lib/memoryMode'
import { useSelectionMenu } from './note/useSelectionMenu'
import { SelectionMenuPopup, type MenuAction } from './note/selectionMenu'
import { t } from '../../i18n'
import { revealAnnotation } from '../../lib/annotation/locate'
import { setAnnotHost, type AnnotHost } from './annotStatsHost'
import { finishAnnotationJump, subscribeAnnotationJump } from './annotationJump'

/**
 * 正在看的那份文档：类型 + 正文（笔记带上它的名字）。
 *
 * 正文由**上层**算好传进来，而不是在这里从 node 上现取：一个节点可以有多份笔记，
 * 「现在看的是哪一份」只有页签知道（见 learn/types 的 LearnTab）；本组件退化成
 * 「把给我的这段 Markdown 渲染出来」，也就能同时服务于教学文档与任意一份笔记。
 */
export interface DocSource {
  kind: DocKind
  /** 笔记名；教学文档没有这一项 */
  note?: string
  /** 笔记格式（未指定默认 markdown） */
  format?: NoteFormat
  content: string
}

interface Props {
  node: KnowledgeNode
  /** 正在看哪一份文档 */
  doc: DocSource
  /** 这份文档还在等 Agent 写：为空时文档区显示等待动画，不给用户一片空白 */
  pending?: boolean
  /** 当前 Agent 是否正在运行 */
  agentRunning?: boolean
  /** 触发生成教学文档。带 node 参数：上层因此能传一份身份稳定的回调（见 LearnWorkspace） */
  onGenerateDoc?: (node: KnowledgeNode) => void
  /** 手动写教学文档（进入源码编辑或填充初始标题） */
  onManualWrite?: () => void
  /** 「了解」：把词条、出现序号、选中的原文与页签上下文交给上层（它走带工具的轻量 Agent） */
  onUnderstand: (
    term: string,
    occurrence: number,
    snippet?: string,
    tab?: UnderstandTabContext,
  ) => void
  /** 更新「了解」的释义 / 追问记录（追问窗口写回时用） */
  onUpdateAnnotation?: (term: string, patch: { body?: string; thread?: AnnotationTurn[] }) => void
  /** 目标知识库里的词条没有本地注解：追问前先落一份本地副本，thread 才有地方存 */
  onSaveUnderstand?: (term: string, body: string, occurrence?: number) => void
  /** 选中一段文字 → 就该段向 AI 提问（带源文位置，便于 Agent 精确定位） */
  onAsk: (payload: {
    question: string
    text: string
    start?: number
    end?: number
  }) => void | Promise<void>
  /** 保存一条自己写的注解（Markdown + 样式）；同一词条再次保存即覆盖 */
  onSaveAnnotation?: (term: string, body: string, style?: AnnotationStyle, occurrence?: number) => void
  /** 删除某词条上的注解 */
  onDeleteAnnotation?: (term: string) => void
  /**
   * 正文被就地改了一段（右键菜单的「粘贴」）：上层把它记进暂存区（见 learn/drafts）。
   * 预览本来是只读的，只有这一条路会写正文——用户自己按的粘贴，不算偷偷改。
   */
  onEditContent?: (next: string) => void
  /**
   * 「定位源码」：把选区在源文里的位置交给上层，由它切到源码视图
   * （切视图是页签上的选择，见 LearnWorkspace 的 setTabView；选中由 lib/docReveal 递过去）。
   */
  onRevealSource?: (loc: SourceSpan) => void
  /** 提示一句话（词条已不在正文里等）；由上层接到全局 toast 上 */
  onWarn?: (message: string) => void
  /** 当前目标内已存在节点的归一化 key 集合：用于区分「已创建/未创建」的学习链接 */
  knownConceptKeys?: Set<string>
  /**
   * 就地图片解析器（见 lib/docImages）：这份文档目录旁边的图片（相对路径引用）据此显示。
   * 由上层按「这一份文档自己的目录」注入——常驻的多片正文各是各的文档，不能共用一个「当前目录」。
   */
  resolveLocalImage?: LocalImageResolver
  /**
   * 这一片正文此刻是不是在眼前（页签常驻之后，非当前页签也挂在那里，只是不显示）。
   *
   * 它只关两件事：目录栏宽度的量法、以及有效阅读的采集。两件事都怕「隐藏」——
   * 隐藏时 clientWidth 是 0（会把目录栏误判成放不下），阅读采集更不该给看不见的文档计时。
   * 其余一切照旧：DOM 留着、滚动位置留着、注解留着，这正是常驻要的。
   */
  active?: boolean
  /**
   * 文档栏是不是在中间主位（导师栏占着主位时为 false）。
   *
   * 不在主位那段时间不做某些事（如目录栏宽度的量法）；这一层能拿到真实几何。
   * 缺省 true：没有这个概念的调用方照旧。
   */
  /**
   * 大纲句柄槽（见 lib/outline 的 OutlineHandle）：本组件把算好的大纲、当前读到哪一节
   * 与跳转能力装进去，文档区右上角悬浮组的「标题大纲」按钮据此弹出浮层（见 DocFloat）。
   * 大纲跟着滚动时时变化，装在 ref 槽里就不必为它重渲染工作区。
   */
  outlineSlot?: { current: OutlineHandle | null }
  /** 上一次读到哪儿（px）：**第一次显示出来**时恢复一次，见 lib/docScroll */
  scrollTop?: number
  /** 滚动到哪儿了的上报（上层节流写盘；不写的话下次打开又从头开始） */
  onScrollTop?: (top: number) => void
  onUpdateNotepads?: (notepads: DocNotepadItem[]) => void
  goalKnowledge?: GoalKnowledgeItem[]
}

/**
 * 取选段在源文里的一小段前后文（±450 字），交给「了解」Agent 当页签上下文。
 * 源文是 Markdown，位置只用于摘录，不要求与渲染后的偏移完全一致。
 */
function excerptAround(content: string, term: string, occurrence = 0): string {
  const src = content ?? ''
  const needle = term.trim()
  if (!src || !needle) return ''
  let at = -1
  let from = 0
  for (let i = 0; i <= occurrence; i++) {
    at = src.indexOf(needle, from)
    if (at < 0) break
    from = at + 1
  }
  if (at < 0) at = src.indexOf(needle)
  if (at < 0) return src.slice(0, Math.min(900, src.length))
  const start = Math.max(0, at - 450)
  const end = Math.min(src.length, at + needle.length + 450)
  return `${start > 0 ? '…' : ''}${src.slice(start, end)}${end < src.length ? '…' : ''}`
}

/**
 * 节点文档区：单向只读的 Markdown 渲染。文档切换的标签在上面的 DocBar 里，
 * 换一份文档由上层换掉本组件的 key 来重挂（见 LearnWorkspace 的 NodeNote key），
 * 于是选中菜单、注解窗口这些「照着某一份文档的选区开的」浮层不会跨文档残留。
 *
 * 一个节点的教学文档与每一份笔记都是平级的：各有各的落盘文件、各自被单独改写，
 * 文档之间用 moji:doc 链接互跳。本组件不区分它们是谁——渲染的就是上层给的那一份。
 *
 * 用解析库（marked + KaTeX + DOMPurify）把源文渲染成静态 HTML，
 * 因此不存在「点击後回落源码」这回事，也没有任何编辑入口。仍支持选中文字：
 * 了解（一次性轻量释义）、注解（自己写批注）、询问（提问）、标记（高亮）。
 */
export default memo(function NodeNote({
  node,
  doc,
  pending = false,
  agentRunning = false,
  onGenerateDoc,
  onManualWrite,
  onUnderstand,
  onAsk,
  onSaveAnnotation,
  onDeleteAnnotation,
  onUpdateAnnotation,
  onSaveUnderstand,
  onEditContent,
  onRevealSource,
  onWarn,
  goalKnowledge = [],
  knownConceptKeys,
  resolveLocalImage,
  active = true,
  scrollTop,
  onScrollTop,
  outlineSlot,
  onUpdateNotepads,
}: Props) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  /** 正文滚动容器：标题定位要滚的是它，而不是整个文档区 */
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  /**
   * 注解统计：入口在文档页已有的左侧工具条（DocFloat）上，数据与「定位 / 修改 / 删除」在这里
   * ——只有本组件拿得到正文 bodyRef 与删除回调。注册走 annotStatsHost。
   * 卸载或换节点时撤掉，免得 tip 挂到别的文档上去。
   */
  const editAnnotationRef = useRef<(a: Annotation) => void>(() => {})
  const annotHost = useMemo<AnnotHost>(
    () => ({
      annotations: node.annotations ?? [],
      onLocate: (a: Annotation) => {
        if (!revealAnnotation(bodyRef.current, a.term, a.occurrence ?? 0)) onWarn?.(t('正文里找不到这一处了'))
      },
      onEdit: (a: Annotation) => editAnnotationRef.current(a),
      onDelete: (a: Annotation) => onDeleteAnnotation?.(a.term),
    }),
    [node.annotations, onDeleteAnnotation, onWarn],
  )
  useEffect(() => {
    setAnnotHost(annotHost)
    return () => setAnnotHost(undefined)
  }, [annotHost])
  /** 当前文档的正文（由上层给：见 DocSource 的说明） */
  const content = doc.content
  const html = useMemo(() => {
    if (doc.format === 'typst') {
      return renderTypst(content)
    }
    if (doc.format === 'text') {
      const escaped = content
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
      return `<pre class="whitespace-pre-wrap font-sans text-ink leading-relaxed text-[13px]">${escaped}</pre>`
    }
    if (doc.format === 'html') {
      return sanitizeHtml(content)
    }
    const { masked, tokens } = maskChipTokens(content)
    return restoreChipTokens(renderNote(masked), tokens)
  }, [content, doc.format])

  /**
   * 词条还注解得了吗。两种不放行的情况：
   * - 词条为空：选区整个落在公式/图形里，一处正文文字都没有；
   * - 在正文里匹配不上：多是把注解窗口开着的这段时间里，正文被 AI 重写了。
   *   这种注解存下去会静静地永远不显示，不如当场说清楚。
   *
   * 判断必须落在**渲染结果**上：词条是跨元素选出来的，源文里根本没有这一段连续文字
   * （中间隔着 **、[](…)、公式），早先拿源文 includes 去判，正常选择也会被误拦。
   */
  const cannotAnnotate = (term: string): boolean => {
    const body = bodyRef.current
    if (!term) {
      onWarn?.(t('选中的内容里没有可注解的文字'))
      return true
    }
    if (!body || !canAnnotate(body, term)) {
      onWarn?.(t('该词已不在正文中，无法注解'))
      return true
    }
    return false
  }

  /*
   * 选词菜单：状态与全部接线（弹出、收起、定位、数字键）见 note/useSelectionMenu；
   * 返回的名字与原地的局部变量一一对应，点下去做什么仍在下面那一个 switch 里。
   */
  const {
    menu,
    menuRef,
    inputRef,
    noteRef,
    asking,
    setAsking,
    question,
    setQuestion,
    noting,
    setNoting,
    note,
    setNote,
    menuMounted,
    menuClosing,
    setMenuOpen,
    dismiss,
  } = useSelectionMenu({ bodyRef, content, html })

  const notepads = useMemo(() => node.notepads ?? [], [node.notepads])

  /** 追问窗口：term 非空即打开；request 在打开时冻结，页签上下文不会中途变 */
  const [understandChat, setUnderstandChat] = useState<{
    term: string
    explanation: string
    request: UnderstandRequest
    anchor?: { x: number; y: number }
  } | null>(null)

  const handleInsertNotepad = useCallback(
    (blockIndex: number) => {
      const newItem: DocNotepadItem = {
        id: 'np_' + Math.random().toString(36).slice(2, 10),
        content: '',
        blockIndex,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      onUpdateNotepads?.([...notepads, newItem])
    },
    [notepads, onUpdateNotepads],
  )

  const handleUpdateNotepad = useCallback(
    (id: string, text: string) => {
      const next = notepads.map((item) =>
        item.id === id ? { ...item, content: text, updatedAt: Date.now() } : item,
      )
      onUpdateNotepads?.(next)
    },
    [notepads, onUpdateNotepads],
  )

  const handleDeleteNotepad = useCallback(
    (id: string) => {
      const next = notepads.filter((item) => item.id !== id)
      onUpdateNotepads?.(next)
    },
    [notepads, onUpdateNotepads],
  )

  const handleMoveNotepad = useCallback(
    (id: string, targetBlockIndex: number) => {
      const next = notepads.map((item) =>
        item.id === id ? { ...item, blockIndex: targetBlockIndex, updatedAt: Date.now() } : item,
      )
      onUpdateNotepads?.(next)
    },
    [notepads, onUpdateNotepads],
  )

  // 形态 / 浮动侧 / 宽度（见 note/DocNotepad 的 NotepadPatch）
  const handlePatchNotepad = useCallback(
    (id: string, patch: NotepadPatch) => {
      const next = notepads.map((item) =>
        item.id === id ? { ...item, ...patch, updatedAt: Date.now() } : item,
      )
      onUpdateNotepads?.(next)
    },
    [notepads, onUpdateNotepads],
  )

  /*
   * 右键菜单（复制 / 粘贴 / 定位源码）：接线与三个动作的落地见 note/useDocContextMenu。
   * 「粘贴」要拼新正文，就在这里拼完再交给上层——上层只管把它记进暂存区（onEditContent）。
   * 定位源码则由上层切视图（那是页签上的选择，本组件不认识页签）。
   */
  const {
    menu: ctxMenu,
    menuRef: ctxMenuRef,
    mounted: ctxMenuMounted,
    closing: ctxMenuClosing,
    close: ctxMenuClose,
    runCopy: ctxCopy,
    runPaste: ctxPaste,
    runReveal: ctxReveal,
  } = useDocContextMenu({
    bodyRef,
    content,
    onInsert: (text, loc) => onEditContent?.(content.slice(0, loc.start) + text + content.slice(loc.end)),
    onRevealSource,
    onError: onWarn,
    onCopied: () => onWarn?.(t('已复制为 Markdown')),
    onInsertNotepad: doc.kind === 'teaching' && onUpdateNotepads ? handleInsertNotepad : undefined,
  })

  /*
   * 文档视图：正文大纲与当前读到哪一节、Ctrl + 滚轮的字号、读到哪儿了。
   * 三件事各交给一只钩子（见 note/useDocView），这里只做接线。
   */
  const { outline, activeIndex, jumpTo } = useDocOutline({ bodyRef, scrollRef, html })
  const { docScale, zoomPct, zoomHud } = useDocZoom({ rootRef, bodyRef, scrollRef })
  useDocScrollMemory({ scrollRef, scrollTop, onScrollTop, active, nodeId: node.id, docKind: doc.kind, docNote: doc.note })

  /*
   * 大纲句柄装进槽里。不设依赖：jumpTo 每次渲染都是新的，每轮渲染重装一次最省心，
   * 反正只是一次对象赋值。卸载时清掉，免得悬浮组弹出一个已经不存在的文档的大纲。
   */
  useEffect(() => {
    if (outlineSlot) outlineSlot.current = outline.length ? { items: outline, activeIndex, jump: jumpTo } : null
  })
  useEffect(() => {
    const slot = outlineSlot
    return () => {
      if (slot) slot.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 引文高亮：点对话气泡里的选段 → 回到正文里把对应文字闪一下（见 note/useQuoteHighlight）
  useQuoteHighlight({ bodyRef, content, html })

  /*
   * 拓扑卡注解统计点进来：等这份教学文档挂载（或正文更新）后，把待定位的注解
   * 闪一下。正文还没到时不消费请求，等 content 变化重试；笔记页签不抢同一节点的
   * teaching 请求。
   */
  useEffect(() => {
    if (doc.kind !== 'teaching') return
    return subscribeAnnotationJump((jump) => {
      if (jump.target !== 'teaching' || jump.nodeId !== node.id) return
      if (jump.action === 'edit') {
        editAnnotationRef.current(jump.annotation)
        finishAnnotationJump(jump)
        return
      }
      const body = bodyRef.current
      if (!body || !content.trim()) return
      if (revealAnnotation(body, jump.annotation.term, jump.annotation.occurrence ?? 0)) {
        finishAnnotationJump(jump)
      } else {
        onWarn?.(t('正文里找不到这一处了'))
        finishAnnotationJump(jump)
      }
    })
  }, [content, doc.kind, node.id, onWarn])

  /*
   * 记忆模式（教学文档专属，按钮在 DocFloat 上）：正文里的块元素按持久化的随机种子
   * 盖上遮罩，悬停揭示——主动回忆的自测。笔记走的是 TyporaLiveEditor（编辑态），
   * 不做遮罩；key 在按钮（GroupBody→DocFloat）与这里各算一次，公式必须一致。
   */
  useMemoryMode({
    bodyRef,
    docKey: doc.kind === 'teaching' ? memoryDocKey(node.id, doc.kind, doc.note) : undefined,
    // Agent 写作中遮罩挂起：正文每几十毫秒被替换一次，反复全量重切会卡死主线程
    suspended: agentRunning === true,
  })

  const doUnderstand = () => {
    if (!menu) return
    const term = menu.term
    // 选段一并交给导师：它不必为了看一眼这个词先读整篇（序号仍以 term 为准）
    const snippet = menu.text
    const tab: UnderstandTabContext = {
      kind: doc.kind === 'note' ? 'note' : 'doc',
      title:
        doc.kind === 'note' ? `${node.title} · 笔记「${doc.note ?? ''}」` : node.title,
      detail: doc.kind === 'note' ? '笔记文档' : '教学文档',
      surroundings: excerptAround(content, term, menu.occurrence),
    }
    dismiss()
    if (cannotAnnotate(term)) return
    onUnderstand(term, menu.occurrence, snippet, tab)
  }

  const submitAsk = () => {
    if (!menu) return
    const q = question.trim()
    if (!q) return
    const { text, loc } = menu
    setAsking(false)
    setQuestion('')
    setMenuOpen(false)
    // 保留选区，便于用户回看自己问的是哪一段
    void onAsk({ question: q, text, start: loc?.start, end: loc?.end })
  }

  /**
   * 一项真正做什么。列表里只放**长相**（名字、图标、提示），动作收在这一个 switch 里：
   * 它们要读 ref（见 cannotAnnotate）、要改状态，散在数组里既不好读，
   * 也会让「渲染」与「做事」两份东西各走各的。
   */
  const runAction = (key: MenuAction['key']): void => {
    if (key === 'understand') return doUnderstand()
    if (key === 'ask') return setAsking(true)
    if (key === 'mark') {
      const term = menu?.term ?? ''
      const at = menu?.occurrence ?? 0
      dismiss()
      if (!term) return

      // 检查当前选区是否包含或相交了既有标记（DOM 级检测 + 词条文本重叠检测）
      const overlappedTerms = new Set<string>()
      const sel = window.getSelection()
      const body = bodyRef.current

      if (body && sel && !sel.isCollapsed && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0)
        const markSpans = body.querySelectorAll<HTMLElement>('.moji-anno.moji-anno-note')
        for (const span of markSpans) {
          const isHit = range.intersectsNode ? range.intersectsNode(span) : sel.containsNode(span, true)
          if (isHit) {
            const t = span.dataset.annoTerm
            if (t) overlappedTerms.add(t)
          }
        }
      }

      // 数据级交叉比对：既有笔记/标记词条是否与选区词条相同或互相包含
      for (const a of node.annotations) {
        if (a.kind === 'note') {
          if (a.term === term || term.includes(a.term) || a.term.includes(term)) {
            overlappedTerms.add(a.term)
          }
        }
      }

      if (overlappedTerms.size > 0) {
        // 如果选择的文字包含了标记，再次标记则是取消原本的标记（杜绝叠层）
        for (const t of overlappedTerms) {
          onDeleteAnnotation?.(t)
        }
        onWarn?.(t('已取消标记'))
      } else {
        // 全新标记：添加马克笔标记
        onSaveAnnotation?.(term, '', undefined, at)
        onWarn?.(t('已标记'))
      }
      return
    }
    // 注解：用 term（按选区 DOM 重取的词条）而不是 text——跨元素选择时 text 里混着
    // 公式的排版字符，存下来永远匹配不上正文；occurrence 一并带上，同一个词出现
    // 好几回时要标的是用户划的那一处
    const term = menu?.term ?? ''
    const at = menu?.occurrence ?? 0
    const anchor = menu ? { x: menu.caretX, y: menu.caretY } : undefined
    dismiss()
    openNote(term, at, anchor)
  }

  // 聚合目标级知识库（整门目标全局共享并在全文引用）与节点私有笔记/标记
  const mergedAnnotations = useMemo(() => {
    const knowledgeAnnos: Annotation[] = (goalKnowledge ?? []).map((k) => ({
      term: k.term,
      body: k.summary,
      kind: 'understand',
    }))
    const userNoteTerms = new Set(node.annotations.filter((a) => a.kind === 'note').map((a) => a.term))
    const filteredKnowledge = knowledgeAnnos.filter((k) => !userNoteTerms.has(k.term))
    return [...node.annotations, ...filteredKnowledge]
  }, [node.annotations, goalKnowledge])

  /**
   * 打开「了解」追问窗口。
   *
   * 目标知识库里的释义没有本地注解：先让上层落一份本地副本（同词条 understand），
   * 追问记录才有地方持久化。页签上下文与首次释义使用同一份构造口径。
   */
  const openUnderstandChat = (term: string, anchor?: { x: number; y: number }) => {
    const local = node.annotations.find(
      (a) => a.term === term && (a.kind ?? 'understand') === 'understand' && a.body.trim(),
    )
    const any = local ?? mergedAnnotations.find(
      (a) => a.term === term && (a.kind ?? 'understand') === 'understand' && a.body.trim(),
    )
    if (!any) return
    const occurrence = any.occurrence ?? 0
    if (!local) onSaveUnderstand?.(term, any.body, occurrence)
    const tab: UnderstandTabContext = {
      kind: doc.kind === 'note' ? 'note' : 'doc',
      title:
        doc.kind === 'note' ? `${node.title} · 笔记「${doc.note ?? ''}」` : node.title,
      detail: doc.kind === 'note' ? '笔记文档' : '教学文档',
      surroundings: excerptAround(content, term, occurrence),
    }
    setUnderstandChat({
      term,
      anchor,
      explanation: any.body,
      request: { term, tab },
    })
  }

  /**
   * 划词菜单里就地写好的注解：与 PDF 页签一样直接保存，不再开底部大弹窗。
   * 已存在同词条的注解时沿用它的出现序号（改注解＝改原来那处）。
   */
  const saveInlineNote = (body: string): boolean => {
    const term = menu?.term ?? ''
    if (!term || !body.trim() || !onSaveAnnotation) return false
    if (cannotAnnotate(term)) return false
    const existing = mergedAnnotations.find((a) => a.term === term && a.kind === 'note' && !!a.body.trim())
    dismiss()
    onSaveAnnotation?.(term, body.trim(), undefined, existing?.occurrence ?? menu?.occurrence ?? 0)
    return true
  }

  /*
   * 注解输入区：开合、保存/删除与它自己的 JSX 都在 note/useAnnotationLayer。
   * 词条校验用上面那个 cannotAnnotate（「了解」那条路也用它，口径只有一份）。
   */
  const { dialog: noteDialogEl, openNote, annotationActions } = useAnnotationLayer({
    annotations: mergedAnnotations,
    cannotAnnotate,
    onSaveAnnotation,
    onDeleteAnnotation,
    onFollowUp: openUnderstandChat,
  })
  // 拓扑卡可能在挂载前就留下一发「直接编辑」请求：这个 ref 必须在订阅 effect 之前就指向真正的开框函数
  editAnnotationRef.current = (a) => annotationActions.onEdit?.(a.term)

  /*
   * 交给 DocBody 的「生成教学文档」零参回调。
   *
   * DocBody 的比较器显式比这个 prop，所以它必须**每轮都是同一个身份**：
   * 上层给的是稳定的 (node) => void，node 在 store 不变时也是同一个对象，
   * 于是这里 useMemo 出来的闭包一直复用；否则每次工作区渲染都会把正文重渲一遍。
   */
  const generateDoc = useMemo(
    () => (onGenerateDoc ? () => onGenerateDoc(node) : undefined),
    [onGenerateDoc, node],
  )

  return (
    <div ref={rootRef} className="print-flat relative flex min-h-0 flex-1 flex-col bg-card">
      {/* 正文。文档切换的标签不在这里——它在文档区顶上的
          DocBar 那一行里，与试卷入口同行（见 LearnWorkspace） */}
      <div className="print-flat flex min-h-0 flex-1 flex-col">
        {/* 正文那一整块（滚动容器、正文、占位、页脚）见 note/DocBody */}
        <DocBody
          scrollRef={scrollRef}
          bodyRef={bodyRef}
          docScale={docScale}
          pending={pending}
          agentRunning={agentRunning}
          onGenerateDoc={generateDoc}
          onManualWrite={onManualWrite}
          kind={doc.kind}
          nodeId={node.id}
          content={content}
          html={html}
          annotations={mergedAnnotations}
          knownConceptKeys={knownConceptKeys}
          annotationActions={annotationActions}
          resolveLocalImage={resolveLocalImage}
          onEditContent={onEditContent}
          notepads={doc.kind === 'teaching' ? notepads : undefined}
          onUpdateNotepad={handleUpdateNotepad}
          onDeleteNotepad={handleDeleteNotepad}
          onMoveNotepad={handleMoveNotepad}
          onPatchNotepad={handlePatchNotepad}
          // 选词菜单浮在正文这一层上：位置与开合仍由本组件管（见 note/useSelectionMenu）
          overlay={
            menuMounted && (
              <SelectionMenuPopup
                menu={menu}
                pending={pending}
                menuRef={menuRef}
                inputRef={inputRef}
                noteRef={noteRef}
                asking={asking}
                question={question}
                setQuestion={setQuestion}
                setAsking={setAsking}
                noting={noting}
                note={note}
                setNote={setNote}
                setNoting={setNoting}
                existingNote={
                  menu
                    ? mergedAnnotations.find(
                        (a) => a.term === menu.term && a.kind === 'note' && !!a.body.trim(),
                      )?.body
                    : ''
                }
                onSaveNote={saveInlineNote}
                menuClosing={menuClosing}
                runAction={runAction}
                submitAsk={submitAsk}
                onClose={dismiss}
              />
            )
          }
        />

        {/* 注解输入区（见 note/useAnnotationLayer）：它占位地待在正文列底部 */}
        {noteDialogEl}
      </div>

      {/* 正文的右键菜单（复制 / 粘贴 / 定位源码）：fixed 定位，挂在根节点上而不是正文里，
          免得被滚动容器的 overflow 裁掉（见 note/useDocContextMenu） */}
      {ctxMenuMounted && (
        <DocContextMenu
          menu={ctxMenu}
          menuRef={ctxMenuRef}
          closing={ctxMenuClosing}
          canPaste={!!onEditContent}
          canReveal={!!onRevealSource}
          onCopy={ctxCopy}
          onPaste={ctxPaste}
          onReveal={ctxReveal}
          onClose={ctxMenuClose}
          onInsertNotepad={doc.kind === 'teaching' && onUpdateNotepads ? handleInsertNotepad : undefined}
        />
      )}

      {/*
        字号比例提示：贴在文档区右下角、页脚之上。
        常挂不卸载、只切透明度，进出都平滑，也省掉一套退场时序。
      */}
      <div
        aria-hidden={!zoomHud}
        className={`no-print pointer-events-none absolute bottom-11 right-4 flex items-baseline gap-1.5 rounded-lg border border-line-strong bg-card/95 px-3 py-1.5 shadow-[0_6px_20px_rgba(31,27,23,0.12)] transition-opacity duration-300 ${
          zoomHud ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <span className="text-[10.5px] text-ink-faint">{t('字号')}</span>
        <span className="text-[13px] font-medium tabular-nums text-ink-strong">{zoomPct}%</span>
      </div>

      {understandChat && (
        <UnderstandChatPanel
          key={understandChat.term}
          term={understandChat.term}
          tabLabel={
            doc.kind === 'note'
              ? `${node.title} · 笔记「${doc.note ?? ''}」`
              : `${node.title} · 教学文档`
          }
          request={understandChat.request}
          explanation={understandChat.explanation}
          initialThread={
            node.annotations.find((a) => a.term === understandChat.term)?.thread ?? []
          }
          anchor={understandChat.anchor}
          onPersist={(patch) => onUpdateAnnotation?.(understandChat.term, patch)}
          onClose={() => setUnderstandChat(null)}
        />
      )}
    </div>
  )
})
