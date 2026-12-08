/**
 * 网页页内标注的渲染层接线 —— **照文档页那一套**（NodeNote + useConceptActions + Annotation）。
 *
 * 对齐的四件事，每条都能在文档页找到出处：
 * 1. 数据同口径：一条标注就是 `Annotation{term, body, kind:'understand'|'note', occurrence?}`，
 *    「标记」＝`kind:'note'` 且 `body` 为空（见 NodeNote 的 runAction），所以「再次标记」就是
 *    「删掉那一处」，界面上叫「取消标记」。
 * 2. 动作同名同义：了解 → `generateUnderstandExplanation`（useConceptActions.understandConcept）；
 *    注解 → `NoteDialog`（同一个组件，支持 Markdown / 修改 / 删除）；
 *    标记 → 来回切换。
 * 3. 入口同形：文档页是划完词弹出的菜单；网页的选区活在 guest 里，所以菜单画在 guest 页面内
 *    （shared/webMarks 的 watcher：选中就浮在选区上方，Esc 收起），点击仍从同一条回执通道回来。
 *    菜单项 = 三项内置动作 + 「清除样式」（按区间求交清掉划到的那些）。
 * 4. 画法按网页的特性来：不往网页 DOM 里插 span，另挂一层覆盖层（见 shared/webMarks）。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { WebviewTag } from 'electron'
import { native } from '../../../lib/native'
import { buildPaintScript, buildRevealScript, type WebAnnotSpec, type WebMarkTheme, type WebTextAnchor } from '../../../../shared/webMarks'
import type { Annotation, AnnotationAnchor } from '../../../learn/types'
import {
  annotationAnchorKey,
  annotationAnchorOf,
  annotationDomKey,
  isMarkAnnotation,
  textAnchorsOverlap,
} from '../../../learn/annotationModel'
import AnnotRail from '../AnnotRail'
import NoteDialog from '../NoteDialog'
import UnderstandChatPanel from '../understand/UnderstandChatPanel'
import ConfirmDialog from '../../ConfirmDialog'
import type { BoundWebNode } from './WebPage'
import { webAnnotProvider } from './webAnnotProvider'
import type { WebTranslateRail } from './webTranslateProgress'
import { currentAnnotationJump, finishAnnotationJump, subscribeAnnotationJump } from '../annotationJump'
import { t } from '../../../i18n'
import {
  countFollowUps,
  FOLLOW_UP_COUNT_TEXT,
} from '../../../../shared/understandFollowUp'
import type { UnderstandRequest } from '../../../learn/ai/understand'

/** 只有网页卡能存标注（文件卡的字段口径里没有这一项，见 nodeAutoCache） */
export type WebCardNode = Extract<BoundWebNode, { kind: 'web' }>

export interface WebMarksDeps {
  /** 页签 id：换了页签要重挂 dom-ready 监听（webview 元素也跟着换） */
  tabId: string
  webview: () => WebviewTag | null | undefined
  node: () => BoundWebNode | undefined
  /** 标注整批写回节点（走 GroupBody 的 onAutoCache 口径） */
  patch: (node: WebCardNode, annotations: Annotation[]) => void
  /**
   * 这枚网页页签还没有节点时，先给它建一张（右键「生成节点」同一条路）。
   * 标记闸门拿它把「先建节点、再写标记」接在同一动作里；返回 null = 用户放弃 / 建失败。
   */
  ensureNode?: () => Promise<{ nodeId: string } | null>
  /** 左侧工具栏里的整页翻译进度与动作（由 WebPage 从 useWebTranslate 透传） */
  translation?: WebTranslateRail
}

/** 画一遍当前节点的标注（加载完 / 标注变了 / 重新注入都走它） */
/**
 * 画一遍当前节点的标注（加载完 / 标注变了 / 重新注入都走它）。
 *
 * 必须 try/catch：`<webview>` 在**挂到 DOM 且派发 dom-ready 之前**调 executeJavaScript 是
 * **同步抛**（"The WebView must be attached to the DOM..."），不是 reject，`.catch()` 接不住——
 * 那一下会直接把整枚 WebPage 崩掉（React 里就是 Uncaught Error）。此时什么都不画，
 * 等 dom-ready / did-navigate 那条监听再补一次即可。
 */
/** 取主题变量；拿不到就退回浅色默认，绝不让 guest 里的 HUD 变成透明字 */
function cssColor(name: string, fallback: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
  } catch {
    return fallback
  }
}

/** 主题色可能是 #rgb / #rrggbb / rgb(...) / rgba(...)，统一转成 HUD 用的 r,g,b */
function rgbTriplet(raw: string, fallback: string): string {
  const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1]
    return `${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)}`
  }
  const rgb = raw.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (rgb) return `${Math.round(Number(rgb[1]))},${Math.round(Number(rgb[2]))},${Math.round(Number(rgb[3]))}`
  return fallback
}

function webMarkTheme(): WebMarkTheme {
  return {
    card: cssColor('--color-card', '#fffdf9'),
    ink: cssColor('--color-ink', '#1f1b17'),
    soft: cssColor('--color-ink-soft', '#6e665b'),
    line: cssColor('--color-line-strong', '#d0c6b1'),
    accent: cssColor('--color-seal', '#a23a24'),
    mark: rgbTriplet(cssColor('--annot-mark', '#ffd040'), '255,208,64'),
    note: rgbTriplet(cssColor('--color-anno-blue', '#4696eb'), '70,150,235'),
    understand: rgbTriplet(cssColor('--annot-understand', '#3cbe78'), '60,190,120'),
  }
}

function webAnchorOf(a: Annotation): WebTextAnchor | undefined {
  const anchor = annotationAnchorOf(a)
  return anchor.type === 'web' ? anchor : undefined
}

/** 网页选区回执里的 start/end 转成网页 anchor；没有合法区间时返回 undefined */
function anchorFromPayload(term: string, start?: number, end?: number): WebTextAnchor | undefined {
  if (typeof start !== 'number' || typeof end !== 'number') return undefined
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return undefined
  return { type: 'web', start, end, quote: term }
}

/** 按锚点找当前页面上的那一条；旧数据没有 anchor 才退回 term + occurrence */
function findAtAnchor(
  list: Annotation[],
  term: string,
  occurrence: number,
  anchor?: AnnotationAnchor,
): Annotation | undefined {
  if (anchor && (anchor.type === 'web' || anchor.type === 'term')) {
    const exact = list.find((a) => textAnchorsOverlap(annotationAnchorOf(a), anchor))
    if (exact) return exact
  }
  // 旧数据没有 anchor：只在这一条兼容路径上退回 term + occurrence；
  // 新数据一律走上面的区间相交，不会再把同词条的其它位置认错。
  return list.find((a) => !a.anchor && a.term === term && (a.occurrence ?? 0) === occurrence)
}

export function paintMarks(wv: WebviewTag | null | undefined, annotations: Annotation[] | undefined): void {
  if (!wv || typeof wv.executeJavaScript !== 'function') return
  const specs: WebAnnotSpec[] = (annotations ?? []).map((a) => {
    const kind = a.kind === 'note' ? 'note' : 'understand'
    const editable = kind === 'note' && !!a.body.trim()
    const followUps = countFollowUps(a.thread)
    const actions: Array<{ id: string; label: string; text?: string }> = []
    if (editable) actions.push({ id: 'edit', label: t('修改') })
    if (kind === 'understand' && a.body.trim()) {
      actions.push({
        id: 'followup',
        label: t('追问'),
        ...(followUps ? { text: t(FOLLOW_UP_COUNT_TEXT, followUps) } : {}),
      })
    }
    return {
      term: a.term,
      body: a.body,
      kind,
      ...(a.occurrence ? { occurrence: a.occurrence } : {}),
      anchor: webAnchorOf(a),
      // 卡片按钮回传时按 id 找回这一条；同一词条的不同位置绝不混在一起
      id: annotationDomKey(a),
      ...(actions.length ? { card: { actions } } : {}),
    }
  })
  try {
    const run = wv.executeJavaScript(
      buildPaintScript(specs, {
        dark: document.documentElement.classList.contains('dark'),
        theme: webMarkTheme(),
      }),
    ) as Promise<unknown> | undefined
    if (run && typeof run.catch === 'function') void run.catch(() => {})
  } catch {
    // 还没附着 / 已销毁：交给 dom-ready、did-navigate 那两个时机
  }
}

export function useWebMarks(deps: WebMarksDeps): ReactNode {
  const ref = useRef(deps)
  // 渲染期不写 ref（oxlint 会拦），统一在 effect 里跟
  useEffect(() => {
    ref.current = deps
  })

  /** 注解输入区（与文档页同一个 NoteDialog） */
  const [dialog, setDialog] = useState<{
    term: string
    occurrence: number
    editing: boolean
    initial: string
    anchor: AnnotationAnchor
    existingId?: string
  } | null>(null)
  /** 「了解」追问窗口：按标注 id 定位，同一词条的多处不会串 */
  const [understandChat, setUnderstandChat] = useState<{
    id: string
    term: string
    explanation: string
    request: UnderstandRequest
  } | null>(null)
  /** 未绑定节点时点「标记」：先问是否给这枚网页建节点 */
  const [pendingMark, setPendingMark] = useState<{
    term: string
    occurrence: number
    anchor: AnnotationAnchor
  } | null>(null)
  const [creatingNode, setCreatingNode] = useState(false)

  const marksOf = useCallback((): Annotation[] | undefined => {
    const n = ref.current.node()
    return n && n.kind === 'web' ? n.data.annotations : undefined
  }, [])

  /** 往 guest 注入定位脚本；页面还没附着时返回 false，交给 dom-ready / 订阅重试 */
  const revealWebAnnotation = useCallback(async (a: Annotation): Promise<boolean> => {
    const wv = ref.current.webview()
    if (!wv || typeof wv.executeJavaScript !== 'function') return false
    try {
      if (typeof wv.getWebContentsId === 'function' && !wv.getWebContentsId()) return false
      const spec: WebAnnotSpec = {
        term: a.term,
        body: a.body,
        kind: a.kind === 'note' ? 'note' : 'understand',
        ...(a.occurrence ? { occurrence: a.occurrence } : {}),
        ...(webAnchorOf(a) ? { anchor: webAnchorOf(a) } : {}),
        id: annotationDomKey(a),
      }
      await wv.executeJavaScript(buildRevealScript(spec))
      return true
    } catch {
      return false
    }
  }, [])

  /** 拓扑图点注解后留下的待定位 / 待编辑请求：页签与 webview 都准备好才消费 */
  const tryPendingJump = useCallback((): void => {
    const jump = currentAnnotationJump()
    if (!jump || jump.target !== 'web') return
    const node = ref.current.node()
    if (!node || node.kind !== 'web' || node.id !== jump.nodeId) return
    if (jump.action === 'edit') {
      // 节点可能刚挂上、annotations 还没回填：至少用请求里自带的那条把输入框开出来
      const existing =
        node.data.annotations?.find((a) => annotationDomKey(a) === annotationDomKey(jump.annotation)) ??
        jump.annotation
      setDialog({
        term: existing.term,
        occurrence: existing.occurrence ?? 0,
        editing: true,
        initial: existing.body,
        anchor: annotationAnchorOf(existing),
        existingId: existing.id ?? annotationDomKey(existing),
      })
      finishAnnotationJump(jump)
      return
    }
    void revealWebAnnotation(jump.annotation).then((ok) => {
      if (ok) finishAnnotationJump(jump)
    })
  }, [revealWebAnnotation])

  useEffect(() => subscribeAnnotationJump(() => { void tryPendingJump() }), [tryPendingJump])

  // 主进程推来的「某个菜单项被点了」：只认自己这只 guest
  useEffect(() => {
    const off = native().browser.onWebSelection((payload) => {
      const wv = ref.current.webview()
      if (!wv) return
      let wcId = 0
      try {
        wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : 0
      } catch {
        wcId = 0
      }
      if (!wcId || wcId !== payload.wcId) return
      // 插件项（plugin:<uuid>:<id>）由 pluginSurface 的桥接消费；这里不能继续落到
      // 默认的「注解」分支，否则点「加入单词本」会顺带弹出注解编辑框。
      if (payload.action.startsWith('plugin:')) return
      const node = ref.current.node()
      const p = webAnnotProvider()
      const term = payload.term.trim() || payload.text.trim()
      if (!term) return
      const occurrence = Math.max(0, payload.occurrence)
      const anchor: AnnotationAnchor =
        anchorFromPayload(term, payload.start, payload.end) ?? { type: 'term', term, occurrence }
      if (!node || node.kind !== 'web') {
        // 标记必须落在节点上：先在原地问「是否创建节点」，取消就什么都不写
        if (payload.action === 'mark') {
          setPendingMark({ term, occurrence, anchor })
          return
        }
        p?.warn('这张网页还没有节点：先右键「生成节点」，标注才有地方存')
        return
      }
      if (!p) return

      const list = node.data.annotations ?? []
      const existing = findAtAnchor(list, term, occurrence, anchor)

      if (payload.action === 'mark') {
        // 与文档页一致：这一处已有标记 → 取消；有正文注解则先提示，绝不误删
        if (existing && isMarkAnnotation(existing)) {
          p.remove(node.id, annotationDomKey(existing), true)
          p.warn('已取消标记')
          return
        }
        if (existing) {
          p.warn('这里已有注解，请先修改或删除那条注解')
          return
        }
        p.save(node.id, {
          term,
          body: '',
          occurrence,
          anchor,
        })
        p.warn('已标记')
        return
      }
      if (payload.action === 'understand') {
        p.understand(node.id, term, occurrence, payload.text, anchor)
        return
      }
      // 划词菜单里就地写好的注解：直接落盘，不再另开底部大输入框
      if (payload.action === 'note' && payload.body?.trim()) {
        p.save(node.id, {
          term,
          body: payload.body.trim(),
          occurrence,
          anchor,
          ...(existing && existing.kind === 'note'
            ? { existingId: annotationDomKey(existing) }
            : {}),
        })
        return
      }
      // 注解：同一位置已有注解时进编辑态并预填；同一词条的其他出现不碰
      setDialog({
        term,
        occurrence: existing?.occurrence ?? occurrence,
        editing: !!existing && existing.kind === 'note',
        initial: existing?.kind === 'note' ? existing.body : '',
        anchor: existing ? annotationAnchorOf(existing) : anchor,
        ...(existing && existing.kind === 'note' ? { existingId: annotationDomKey(existing) } : {}),
      })
    })
    return off
  }, [])

  // 标注变了就重画（新增 / 删除 / 了解回来的释义）；键只反映「画出来的东西」变了没有
  const currentNode = deps.node()
  const annots = currentNode && currentNode.kind === 'web' ? currentNode.data.annotations : undefined
  const key = (annots ?? [])
    .map(
      (a) =>
        `${annotationDomKey(a)}#${annotationAnchorKey(annotationAnchorOf(a))}#${a.kind}#${a.body}#${countFollowUps(a.thread)}`,
    )
    .join('|')
  useEffect(() => {
    paintMarks(ref.current.webview(), annots)
    // 依赖只认 key：deps 里的取数函数每次渲染都是新箭头，进依赖就等于每渲染重画一遍。
    // annots 由 key 完全代表（同一个 key = 同一批标注）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // 页面（重新）加载完：旧页面的覆盖层随文档一起没了，按节点数据重画
  useEffect(() => {
    const wv = deps.webview()
    if (!wv) return
    const onReady = (): void => {
      paintMarks(wv, marksOf())
      void tryPendingJump()
    }
    wv.addEventListener('dom-ready', onReady)
    wv.addEventListener('did-navigate', onReady)
    // 已经附着过的（切回这枚页签、重挂组件）dom-ready 早就过去了，这里补画一次；
    // getWebContentsId 在未附着时同样是**同步抛**，一并接到 try 里
    try {
      if (typeof wv.getWebContentsId === 'function' && wv.getWebContentsId()) onReady()
    } catch {
      // 还没附着：等 dom-ready
    }
    return () => {
      wv.removeEventListener('dom-ready', onReady)
      wv.removeEventListener('did-navigate', onReady)
    }
  }, [deps.tabId, deps, marksOf, tryPendingJump])

  const closeDialog = (): void => setDialog(null)

  /** 未绑定网页的标记闸门：建完节点再写标记；取消 / 失败就什么都不写 */
  const confirmMarkWithNode = async (): Promise<void> => {
    if (!pendingMark || creatingNode) return
    const target = pendingMark
    setCreatingNode(true)
    let nodeId: string | null = null
    try {
      nodeId = (await ref.current.ensureNode?.())?.nodeId ?? null
    } catch {
      nodeId = null
    }
    setCreatingNode(false)
    setPendingMark(null)
    const p = webAnnotProvider()
    if (!nodeId) {
      p?.warn('没有创建节点，标记没有保存')
      return
    }
    p?.save(nodeId, {
      term: target.term,
      body: '',
      occurrence: target.occurrence,
      anchor: target.anchor,
    })
    p?.warn('已标记')
  }

  /**
   * 注解统计栏的「定位」：往 guest 注入一段脚本，滚到那一处并闪一下
   * （与文档页 revealAnnotation 同一套手感，只是那边直接在正文 DOM 上找 span）。
   */
  const locateMark = (a: Annotation): void => {
    void revealWebAnnotation(a)
  }

  /** 注解统计栏的「修改」：预填这一条，打开同一个输入框 */
  const editMark = (a: Annotation): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    // 以节点里的最新正文为准；节点还没回填时退回工具栏拿到的这一条
    const existing =
      node.data.annotations?.find((x) => annotationDomKey(x) === annotationDomKey(a)) ?? a
    setDialog({
      term: existing.term,
      occurrence: existing.occurrence ?? 0,
      editing: true,
      initial: existing.body,
      anchor: annotationAnchorOf(existing),
      existingId: annotationDomKey(existing),
    })
  }

  /** 注解统计栏的「删除」 */
  const deleteMark = (a: Annotation): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    webAnnotProvider()?.remove(node.id, annotationDomKey(a))
  }

  /** 打开「了解」追问窗口：页签上下文用网页标题 + 当前网址，按 id 取那一条 */
  const openUnderstandChat = (id: string): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    const a = node.data.annotations?.find((x) => annotationDomKey(x) === id)
    if (!a) return
    setUnderstandChat({
      id: annotationDomKey(a),
      term: a.term,
      explanation: a.body,
      request: {
        term: a.term,
        tab: { kind: 'web', title: node.title, detail: node.data.url },
      },
    })
  }

  /** 追问窗口写回：只改这一条标注，同一词条的其他出现保持不动 */
  const persistUnderstand = (
    id: string,
    patch: { body?: string; thread?: Annotation['thread'] },
  ): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    const list = node.data.annotations ?? []
    const next = list.map((a) =>
      annotationDomKey(a) === id
        ? {
            ...a,
            ...(patch.body !== undefined ? { body: patch.body } : {}),
            ...(patch.thread !== undefined ? { thread: patch.thread } : {}),
          }
        : a,
    )
    ref.current.patch(node, next)
  }

  /**
   * 页内注解卡片上的「修改」：按钮在 guest 的 HUD 里，只能经 preload 回传；
   * 按 wcId 认出自己这枚页签，再按 markId（现在是稳定 id）找回那条注解。
   */
  useEffect(() => {
    return native().browser.onMarkAction((p) => {
      if (p.owner !== 'builtin') return
      if (p.actionId !== 'edit' && p.actionId !== 'followup') return
      const wv = ref.current.webview()
      if (!wv || typeof wv.getWebContentsId !== 'function') return
      let wcId = 0
      try {
        wcId = wv.getWebContentsId()
      } catch {
        return
      }
      if (!wcId || p.wcId !== wcId) return
      const node = ref.current.node()
      if (!node || node.kind !== 'web') return
      const a = node.data.annotations?.find(
        (x) =>
          annotationDomKey(x) === p.markId ||
          // 旧页面里已经画出去的卡片仍带 term#occurrence；只作为兼容入口
          `${x.term}#${x.occurrence ?? 0}` === p.markId,
      )
      if (!a) return
      if (p.actionId === 'followup') {
        openUnderstandChat(annotationDomKey(a))
        return
      }
      setDialog({
        term: a.term,
        occurrence: a.occurrence ?? 0,
        editing: true,
        initial: a.body,
        anchor: annotationAnchorOf(a),
        existingId: annotationDomKey(a),
      })
    })
  }, [])

  return (
    <>
      {pendingMark && (
        <ConfirmDialog
          title={t('这张网页还没有节点')}
          message={t(
            '标记和注解要存在网页节点上。是否为当前网页创建节点？\n创建后会把这枚页签接到新节点上，标记随即可用。',
          )}
          confirmLabel={creatingNode ? t('正在创建…') : t('创建节点并标记')}
          onConfirm={() => {
            if (!creatingNode) void confirmMarkWithNode()
          }}
          onCancel={() => {
            if (creatingNode) return
            setPendingMark(null)
            webAnnotProvider()?.warn('没有创建节点，标记没有保存')
          }}
        />
      )}
      {/* 左侧工具栏 + 注解统计栏：这一页上所有标注统一管理（定位 / 修改 / 删除） */}
      <AnnotRail
        annotations={annots ?? []}
        onLocate={locateMark}
        onEdit={editMark}
        onDelete={deleteMark}
        translation={deps.translation}
      />
      {dialog && (
        <NoteDialog
          term={dialog.term}
          initial={dialog.initial}
          editing={dialog.editing}
          onSubmit={(body, style) => {
            const node = ref.current.node()
            setDialog(null)
            if (!node || node.kind !== 'web') return
            webAnnotProvider()?.save(node.id, {
              term: dialog.term,
              body,
              occurrence: dialog.occurrence,
              anchor: dialog.anchor,
              ...(dialog.existingId ? { existingId: dialog.existingId } : {}),
            })
            void style
          }}
          onCancel={closeDialog}
          onDelete={() => {
            const node = ref.current.node()
            setDialog(null)
            if (!node || node.kind !== 'web') return
            if (dialog.existingId) {
              webAnnotProvider()?.remove(node.id, dialog.existingId)
            }
          }}
        />
      )}
      {understandChat && (
        <UnderstandChatPanel
          key={understandChat.id}
          term={understandChat.term}
          tabLabel={`${currentNode?.title ?? ''} · 网页`}
          request={understandChat.request}
          explanation={understandChat.explanation}
          initialThread={
            (annots ?? []).find((a) => annotationDomKey(a) === understandChat.id)?.thread ?? []
          }
          onPersist={(patch) => persistUnderstand(understandChat.id, patch)}
          onClose={() => setUnderstandChat(null)}
        />
      )}
    </>
  )
}
