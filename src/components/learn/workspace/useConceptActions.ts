/*
 * 这个文件负责：正文选区上的全部动作——
 * 「学习」（选中词条或 moji:learn 链接 → 对齐大纲目标项 → port 延伸建文档 → 导师开讲）、
 * 「了解」（词条旁挂一条 AI 注解）、
 * 自己写注解 / 删注解、Vim `:ask` 的就选段提问，以及 AI 写的「点击学习」链接的注册。
 *
 * 这几件事共用同一条原则：**正文渲染层只报告发生了什么，决定权在这里**——
 * 建不建节点、发哪段上下文、没配 Key 时拦不拦，都是与 Agent、store 打交道的活。
 */

import { useCallback, useEffect, useRef } from 'react'
import type { AnnotationAnchor, AnnotationStyle, AnnotationTurn, DocKind, LearnStore } from '../../../learn/types'
import { annotationAnchorKey, annotationAnchorOf, annotationDomKey } from '../../../learn/annotationModel'
import { docOf } from '../../../learn/types'
import {
  addAnnotation,
  ensureConversation,
  nodeById,
  removeAnnotation,
  resolveDisplayedConversation,
  updateAnnotation,
  updateDoc,
} from '../../../learn/v4/view'
import { getNode, getNoteNodesOfDoc } from '../../../learn/v4/selectors'
import { replaceTermWithLink, setLearnLinkHandler } from '../../../lib/nodeLink'
import { offsetToLineCol } from '../../../learn/text'
import type { DocSource } from '../NodeNote'
import type { useAgent } from '../../../learn/useAgent'
import { alignLearnToHostDoc, resolveDeclaredHost, resolveLearnHost } from './learnConceptAlign'
import {
  generateUnderstandExplanation,
  type UnderstandRequest,
  type UnderstandTabContext,
} from '../../../learn/ai/understand'
import { setWebAnnotProvider } from '../web/webAnnotProvider'
import { UNDERSTAND_SELECTION_MAX_CHARS } from '../../../../shared/readingLimits'
import { t } from '../../../i18n'

type AgentApi = ReturnType<typeof useAgent>

/** toast 只放短标签；完整的段落词条仍原样存进 annotation */
function termLabel(term: string): string {
  const flat = term.replace(/\s+/g, ' ').trim()
  return flat.length > 24 ? `${flat.slice(0, 24)}…` : flat
}

/** 选区动作需要的宿主能力与现成的派生值 */
export interface ConceptActionsDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  onOpenSettings: () => void
  /** useAgent 的那一份：autoTeach / runWorkflow / send 都从这里走 */
  agent: AgentApi
  hasKey: boolean
  providerName: string
  /** 焦点格那份文档的派生值（Vim `:ask` 的 path / 上下文按它算，见 askAboutSelection） */
  docSource: DocSource | null
  setCreating: (v: boolean) => void
  /**
   * 打开节点宇宙浮层并对准某个节点（useStructOverlay 的 openGoal）。
   * 概念点击不换页签，落点就是这个浮层——见 openConcept 的说明。
   */
  openOverlay: (goalId: string, focusNodeId?: string | null) => void
}

/** 正文选区上的动作。渲染层（NodeNote 的选区菜单）从返回值里拿回调。 */
export function useConceptActions(deps: ConceptActionsDeps) {
  const { getLatest, set, onToast, onOpenSettings, agent, hasKey, providerName, docSource, setCreating, openOverlay } = deps

  /**
   * 「学习」一条概念：**先落进节点宇宙，再把镜头对准它**。选词「学习」、AI 写的
   * `unyra:learn` 链接、正文下方的概念索引、拓扑卡上的概念列表共用这一条路
   * （对齐的机械活见 learnConceptAlign）：概念对齐宿主文档下的同名子文档——已有就用它，
   * 没有就当场建一张章节子文档。
   *
   * **不打开文档页签**：点概念是「想看看它在知识结构里挂在哪」，不是「要把书翻到另一页」。
   * 旧的 openGroupedDoc + activeNodeId/docArea 那一套会把用户正在读的页签换掉，
   * 关掉浮层回来还得自己找回去；现在一律留在原地，只弹节点宇宙浮层并聚焦这张卡
   * （openOverlay → structFocusStore → 画布的 focusCard）。想读正文就在浮层里点卡上的标题，
   * 走拓扑卡自己的「打开文档」。
   *
   * 宿主按三级定：① `opts.at` 写了的，按标题精确找，找不到回落当前文档并在话术里说明；
   * ② 没写 at 的，先看**上一层路线有没有声明过这个概念**（见 resolveDeclaredHost）——
   * 章节正文里提「下一站」通常不写 at，而路线里的那一节才是它的家；
   * ③ 都没命中才挂当前文档。创建位置因此由结构决定，而不是「点击时恰好开着哪个页签」。
   *
   * 这里**不再预生成描述**：已有同名文档就直接定位过去；否则节点当场建出来、界面当场有反馈，
   * Agent 在自己的那一轮里顺手把标题与描述补上（见内置工作流「开讲」，learn/workflows）。
   *
   * 学习路线只写 `unyra:learn` 入口，不预建章节节点；点击后才走到这里。
   *
   * rewriteLink：是否把宿主文档里该词条改写成指向落地文档的链接（unyra:nodes/<id>）。
   * unyra:learn 链接本身已经是入口，改写反而会把 `[名](unyra:learn "说明")`
   * 替换成 `[名](unyra:nodes/id)`、丢掉说明，因此那种情况传 false。
   */
  const openConcept = (parentId: string, term: string, opts?: { hint?: string; at?: string; rewriteLink?: boolean }) => {
    const latest = getLatest()
    const parent = nodeById(latest, parentId)
    if (!parent) return
    const trimmed = term.trim()
    if (!trimmed) return
    const hint = opts?.hint?.trim() || undefined
    const resolved = resolveLearnHost(latest, parentId, opts?.at)
    /*
     * 没写 at 时的兜底：上一层的路线里声明过这个概念（章节列表里就是这个词），
     * 那才是它的家——章节正文里的「下一站」常常不重复写 at，若不查这一步，
     * 「极限」里的「连续」就会在「极限」下面另开一张，而路线里它其实是「高等数学」的章节。
     */
    const declared = opts?.at?.trim() ? null : resolveDeclaredHost(latest, parentId, trimmed)
    const host = nodeById(latest, declared ?? resolved.hostId) ?? parent
    const atMissed = resolved.atMissed
    const r = alignLearnToHostDoc(latest, host.id, trimmed, hint)
    if ('error' in r) {
      onToast(r.error)
      return
    }

    let store = r.store
    // 选词「学习」的词条改写：宿主文档里这个词换成指向落地文档的链接（unyra:nodes/<id>）
    if (opts?.rewriteLink !== false) {
      const parentDoc = docOf(parent, 'teaching')
      const linkedContent = replaceTermWithLink(parentDoc, trimmed, r.nodeId)
      if (linkedContent !== parentDoc) store = updateDoc(store, parentId, linkedContent)
    }
    /*
     * 只写 store，不动 activeNodeId / activeConversationId / docArea：开了浮层就走的这条路，
     * 页签得留在用户原来读的那份文档上（换掉页签等于替他翻书）。
     */
    if (store !== latest) set(store)
    setCreating(false)

    // at 写了但没找到宿主：流程照走（回落当前文档），话术里说明，AI 下次就会写对
    const fallbackNote = atMissed ? t('；链接指定的宿主「{0}」没找到，已挂在当前文档下', atMissed) : ''
    if (!r.createdDoc) {
      // 同名节点已在宿主文档下：只定位，不重开讲
      onToast(t('已在节点宇宙里定位「{0}」', trimmed) + fallbackNote)
    } else {
      onToast(t('已创建子文档「{0}」，已在节点宇宙里定位', trimmed) + fallbackNote)
    }
    /*
     * 先落定再对镜头：浮层要按**新 store**算卡的位置，顺序反了会去聚焦一张还没进图的卡。
     * 浮层已经开着时这里只是换了个聚焦目标（nonce 递增），不会闪一下再关。
     */
    openOverlay(host.goalId, r.nodeId)

    if (!r.createdDoc) return
    if (!hasKey) return
    /*
     * 开讲走的是外部触发（viaGroup），真正的会话由 runWorkflow 按认领角色重新 ensure；
     * 这里的 conversationId 只要求是「这个目标的一份会话」，所以到这一步才备，
     * 纯定位的点击不会凭空多出一个会话。
     */
    const ensured = ensureConversation(store, parent.goalId)
    if (ensured.store !== store) set(ensured.store)
    // 定位说明（若有）作为额外上下文交给 Agent，其余（标题/描述/正文）由它自己安排
    agent.autoTeach({ goalId: host.goalId, nodeId: r.nodeId, conversationId: ensured.conversationId }, false, hint)
  }

  /**
   * 稳定的外抛入口：页签级动作缓存（LearnWorkspace 的 noteActionsCache）会长期持有
   * 首次创建时的那份闭包；openConcept 每次渲染现造，直接缓存会冻住当时的 hasKey/agent。
   * 走 ref 转发，缓存住的回调仍会落到最新一次渲染的实现上。
   */
  const openConceptRef = useRef(openConcept)
  openConceptRef.current = openConcept
  const stableOpenConcept = useCallback(
    (parentId: string, term: string, opts?: { hint?: string; at?: string; rewriteLink?: boolean }) =>
      openConceptRef.current(parentId, term, opts),
    [],
  )

  // 注册「点击学习」链接：与选词「学习」同一条对齐路径（见 openConcept），at 透传宿主。
  // 不写依赖数组，每次渲染后重挂一次，回调因此始终闭包到最新的 store/agent 状态。
  useEffect(() => {
    setLearnLinkHandler((term, hint, at) => {
      const parentId = getLatest().activeNodeId
      if (parentId) void stableOpenConcept(parentId, term, { hint, at, rewriteLink: false })
    })
    return () => setLearnLinkHandler(null)
  })

  /**
   * 「了解」：一个带工具的小 Agent 把这个词解释清楚，并把追问入口挂在释义上。
   *
   * 与旧的一次性请求不同，模型会先 read_selection 取选段与页签上下文，再
   * write_explanation 落一条释义；页签上下文由 NodeNote 在划词处一并送来。
   * 重新了解同一个词会清空旧追问（thread: []），避免新旧释义混在同一段对话里。
   */
  const understandConcept = (
    nodeId: string,
    term: string,
    occurrence?: number,
    snippet?: string,
    tab?: UnderstandTabContext,
    anchor?: AnnotationAnchor,
  ) => {
    const s = getLatest()
    const node = nodeById(s, nodeId)
    if (!node) return
    if (!hasKey) {
      onToast(t('生成释义需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    onToast(t('正在了解「{0}」…', termLabel(term)))
    const request: UnderstandRequest = {
      term,
      tab: tab ?? {
        kind: 'doc',
        title: node.title,
        surroundings: snippet ? snippet.slice(0, UNDERSTAND_SELECTION_MAX_CHARS) : '',
      },
    }
    void generateUnderstandExplanation({
      request,
      onWrite: () => {
        // 生成期间这一条注解还不存在；正文由下面的 addAnnotation 一次写入
      },
    })
      .then((body) => {
        if (!nodeById(getLatest(), nodeId)) return
        const anchorOf = anchor ?? { type: 'term' as const, term, occurrence }
        const latest = nodeById(getLatest(), nodeId)
        const existing = latest?.annotations.find(
          (a) =>
            annotationAnchorKey(annotationAnchorOf(a)) === annotationAnchorKey(anchorOf) &&
            (a.kind ?? 'understand') === 'understand',
        )
        if (existing) {
          set(
            updateAnnotation(getLatest(), nodeId, annotationDomKey(existing), {
              body,
              thread: [],
            }),
          )
        } else {
          set(
            addAnnotation(getLatest(), nodeId, {
              term,
              body,
              kind: 'understand',
              anchor: anchorOf,
              thread: [],
            }),
          )
        }
        onToast(t('已了解「{0}」', termLabel(term)))
      })
      .catch((err: unknown) => {
        onToast(err instanceof Error ? err.message : t('了解失败，请重试'))
      })
  }

  /* ---------- 选中文字 → 写自己的注解（支持 Markdown，可改可删） ---------- */

  const saveAnnotation = (
    nodeId: string,
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
  ) => {
    const node = nodeById(getLatest(), nodeId)
    if (!node) return
    const existing = existingId ? node.annotations.find((a) => annotationDomKey(a) === existingId) : undefined
    if (existing) {
      set(updateAnnotation(getLatest(), nodeId, annotationDomKey(existing), { body, style: style ?? null }))
    } else {
      set(
        addAnnotation(getLatest(), nodeId, {
          term,
          body,
          kind: 'note',
          anchor: anchor ?? { type: 'term', term, occurrence: occurrence ?? 0 },
          ...(style ? { style } : {}),
        }),
      )
    }
    if (body) {
      onToast(existing ? t('已更新「{0}」的注解', term) : t('已为「{0}」添加注解', term))
    } else {
      onToast(existing ? t('已更新「{0}」的标记', term) : t('已为「{0}」添加标记', term))
    }
  }

  const deleteAnnotation = (nodeId: string, id: string, silent = false, term = '') => {
    set(removeAnnotation(getLatest(), nodeId, id))
    if (!silent) onToast(t('已删除「{0}」的注解', term || t('这一条')))
  }

  /** 追问窗口写回释义 / 追问记录：只动这一条 understand 注解 */
  const updateUnderstand = (
    nodeId: string,
    id: string,
    patch: { body?: string; thread?: AnnotationTurn[] },
  ) => {
    set(updateAnnotation(getLatest(), nodeId, id, patch))
  }

  /**
   * 目标知识库词条没有本地注解：追问前先落一份同词条的本地 understand 副本，
   * thread 才有持久化的落点（目标级知识库本身只读）。
   */
  const ensureUnderstand = (
    nodeId: string,
    term: string,
    body: string,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    id?: string,
  ) => {
    const node = nodeById(getLatest(), nodeId)
    if (!node) return
    const anchorOf = anchor ?? { type: 'term' as const, term, occurrence: occurrence ?? 0 }
    const existing = id
      ? node.annotations.find((a) => annotationDomKey(a) === id)
      : node.annotations.find(
          (a) =>
            (a.kind ?? 'understand') === 'understand' &&
            annotationAnchorKey(annotationAnchorOf(a)) === annotationAnchorKey(anchorOf),
        )
    if (existing) {
      // 旧注解正文可能被清空 / 导入失败：补回一份可用释义，否则追问窗口会没有落点
      if (!existing.body.trim()) set(updateAnnotation(getLatest(), nodeId, annotationDomKey(existing), { body }))
      return
    }
    set(
      addAnnotation(getLatest(), nodeId, {
        term,
        body,
        kind: 'understand',
        anchor: anchorOf,
        thread: [],
        ...(id ? { id } : {}),
      }),
    )
  }

  /**
   * 文档区的节点级动作：了解（释义 / 追问 / 本地副本）与正文概念索引的落点。
   * 打包返回，LearnWorkspace 只摊一行，不再为每个回调各写一条解构。
   */
  const understandActions = (nodeId: string) => ({
    onLearnConcept: (term: string, hint?: string, at?: string) =>
      void stableOpenConcept(nodeId, term, { hint, at, rewriteLink: false }),
    onUnderstand: (
      term: string,
      occurrence: number,
      snippet?: string,
      tab?: UnderstandTabContext,
      anchor?: AnnotationAnchor,
    ) => understandConcept(nodeId, term, occurrence, snippet, tab, anchor),
    onUpdateAnnotation: (id: string, patch: { body?: string; thread?: AnnotationTurn[] }) =>
      updateUnderstand(nodeId, id, patch),
    onSaveUnderstand: (
      term: string,
      body: string,
      occurrence?: number,
      anchor?: AnnotationAnchor,
      id?: string,
    ) => ensureUnderstand(nodeId, term, body, occurrence, anchor, id),
  })

  /* ---------- 选中一段文字 → 就地向 AI 提问 ---------- */

  /**
   * 「询问」：Vim `:ask` 等入口用。位置由 NodeNote 在渲染 DOM 上
   * 映射成源文偏移后一并送来（见 lib/sourceMap），这里只负责组装上下文。
   * 只给位置、不复述选段内容——Agent 用节点对象自取（省 token，且读到的
   * 一定是文档当前的真实内容）。
   */
  const askAboutSelection = (
    nodeId: string,
    payload: { question: string; text: string; start?: number; end?: number },
  ) => {
    const { question, text, start, end } = payload
    if (!hasKey) {
      onToast(t('提问需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    const node = nodeById(getLatest(), nodeId)
    if (!node) return
    /**
     * 选段来自哪一份文档：**由激活的页签决定**（见宿主里的 docSource），不再看节点上那个
     * 「当前文档」字段——一个节点有多份笔记之后，「当前」只有页签说得清。
     * 拿不到（本地文件页签等）时按教学文档算。选段落在笔记上时，直接把那份笔记的
     * 节点 uuid 给模型（笔记是独立的节点对象，不在文档节点的 content 里）。
     */
    const kind: DocKind = docSource?.kind ?? 'teaching'
    const noteName = docSource?.note
    const docText = docSource?.content ?? ''
    const docName = kind === 'note' ? (noteName ? '笔记「' + noteName + '」' : '笔记') : '教学文档'
    const targetUuid = kind === 'note' && noteName ? getNoteNodesOfDoc(getLatest(), nodeId).find((x) => x.title === noteName)?.id : nodeId
    const located = typeof start === 'number' && typeof end === 'number' && end > start
    // quote 存进消息：气泡里作为引文展示，点击可回到文档高亮这段文字
    const quote = located ? { text: text.slice(0, 300), start, end } : { text: text.slice(0, 300) }
    let context: string
    if (located && targetUuid) {
      const line = offsetToLineCol(docText, start).line
      context =
        `【选段位置】我在${docName}里选中了一段文字，它在源文中的字符区间是 ` +
        `[${start}, ${end})（左闭右开，约第 ${line} 行，共 ${end - start} 字）。` +
        `用 api.node.get('${targetUuid}') 取节点、await n.content 读全文，按行号与下面的引文定位这一段；` +
        `如需修改，读改后用 api.node.update(uuid, { data }) 整份写回（先 await api.node.help(kind) 看这份节点的写法）。` +
        `请针对这段内容回答我的疑问。`
    } else {
      context =
        `【选段位置】我在${docName}里选中了一段渲染后的内容，但没能把它映射回源文` +
        `（可能跨了代码块等结构）。请先用节点对象读一读${docName}` +
        (targetUuid ? `（api.node.get('${targetUuid}') 后 await n.content）` : '（api.node.list 找到它，get 后 await n.content）') +
        `再回答我的疑问。`
    }
    const s = getLatest()
    const convId = resolveDisplayedConversation(s, node.goalId)
    agent.send(question, {
      context,
      quote,
      ...(convId ? { target: { goalId: node.goalId, nodeId: node.id, conversationId: convId } } : {}),
    })
    onToast(t('已就选段提问，回复见角色阵容页签'))
  }

  /* ---------- 网页页签上的同一套动作（数据落在网页卡的 annotations 上） ---------- */

  /**
   * 网页版的「注解 / 标记」：与文档页同一条写入口（addAnnotation），
   * body 为空就是标记。词条与出现序号都由页面侧算好传来——网页没有源文可映射，
   * 只能靠「词 + 第几次出现」（见 shared/webMarks）。
   */
  const saveWebAnnotation = (
    nodeId: string,
    input: {
      term: string
      body: string
      occurrence?: number
      anchor: AnnotationAnchor
      id?: string
      existingId?: string
    },
  ) => {
    const node = nodeById(getLatest(), nodeId)
    if (!node) return
    const existing = input.existingId
      ? node.annotations.find((a) => annotationDomKey(a) === input.existingId)
      : undefined
    if (existing) {
      set(updateAnnotation(getLatest(), nodeId, annotationDomKey(existing), { body: input.body }))
      if (input.body) onToast(t('已更新「{0}」的注解', input.term))
      else onToast(t('已更新「{0}」的标记', input.term))
      return
    }
    set(
      addAnnotation(getLatest(), nodeId, {
        term: input.term,
        body: input.body,
        kind: 'note',
        anchor: input.anchor,
        ...(input.id ? { id: input.id } : {}),
      }),
    )
    onToast(input.body ? t('已为「{0}」添加注解', input.term) : t('已标记'))
  }

  /*
   * 网页页签的三项页内标注（标记 / 注解 / 了解）：与文档页同一套动作、同一套数据
   * （见 components/learn/web/useWebMarks 与 learn/types 的 Annotation）。注册在这里而不是
   * 工作区里，是因为这些动作与 toast 本来就归它管；页面侧按 nodeId 取用。
   */
  useEffect(() => {
    setWebAnnotProvider({
      // 网页页签也要把「标题 + 网址」注入了解提示词，不然模型只看到一段孤立的词
      understand: (nodeId, term, occurrence, snippet, anchor) => {
        const node = nodeById(getLatest(), nodeId)
        const rec = getNode(getLatest(), nodeId)
        understandConcept(nodeId, term, occurrence, snippet, {
          kind: 'web',
          title: node?.title ?? '',
          detail: rec?.kind === 'web' ? ((rec.data as { url?: string }).url ?? '') : '',
          surroundings: snippet,
        }, anchor)
      },
      save: saveWebAnnotation,
      remove: (nodeId, id, silent) => deleteAnnotation(nodeId, id, silent),
      warn: onToast,
    })
    return () => setWebAnnotProvider(null)
  })

  return {
    openConcept: stableOpenConcept,
    understandConcept,
    understandActions,
    updateUnderstand,
    ensureUnderstand,
    saveAnnotation,
    deleteAnnotation,
    askAboutSelection,
    saveWebAnnotation,
  }
}
