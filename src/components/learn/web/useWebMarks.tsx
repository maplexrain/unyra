/**
 * 网页页内标注的渲染层接线 —— **照文档页那一套**（NodeNote + useConceptActions + Annotation）。
 *
 * 对齐的四件事，每条都能在文档页找到出处：
 * 1. 数据同口径：一条标注就是 `Annotation{term, body, kind:'understand'|'note', occurrence?}`，
 *    「标记」＝`kind:'note'` 且 `body` 为空（见 NodeNote 的 runAction），所以「再次标记」就是
 *    「删掉那一处」，界面上叫「取消标记」。
 * 2. 动作同名同义：了解 → `generateShortAnnotation`（useConceptActions.understandConcept）；
 *    注解 → `NoteDialog`（同一个组件，支持 Markdown / 样式 / 修改 / 删除）；
 *    询问 → 输入框里写一句话交给导师（askAboutSelection 的网页版）；
 *    标记 → 来回切换。
 * 3. 入口同形：文档页是划完词弹出的菜单；网页的选区活在 guest 里，所以菜单画在 guest 页面内
 *    （shared/webMarks 的 watcher：选中就浮在选区上方，Esc 收起），点击仍从同一条回执通道回来。
 *    五项 = 四项内置动作 + 「清除样式」（按区间求交清掉划到的那些）。
 * 4. 画法按网页的特性来：不往网页 DOM 里插 span，另挂一层覆盖层（见 shared/webMarks）。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { WebviewTag } from 'electron'
import { native } from '../../../lib/native'
import { buildPaintScript, buildRevealScript, type WebAnnotSpec } from '../../../../shared/webMarks'
import type { Annotation } from '../../../learn/types'
import AnnotRail from '../AnnotRail'
import NoteDialog from '../NoteDialog'
import type { BoundWebNode } from './WebPage'
import { webAnnotProvider } from './webAnnotProvider'
import type { WebTranslateRail } from './webTranslateProgress'
import { currentAnnotationJump, finishAnnotationJump, subscribeAnnotationJump } from '../annotationJump'

/** 只有网页卡能存标注（文件卡的字段口径里没有这一项，见 nodeAutoCache） */
export type WebCardNode = Extract<BoundWebNode, { kind: 'web' }>

export interface WebMarksDeps {
  /** 页签 id：换了页签要重挂 dom-ready 监听（webview 元素也跟着换） */
  tabId: string
  webview: () => WebviewTag | null | undefined
  node: () => BoundWebNode | undefined
  /** 标注整批写回节点（走 GroupBody 的 onAutoCache 口径） */
  patch: (node: WebCardNode, annotations: Annotation[]) => void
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
export function paintMarks(wv: WebviewTag | null | undefined, annotations: Annotation[] | undefined): void {
  if (!wv || typeof wv.executeJavaScript !== 'function') return
  const specs: WebAnnotSpec[] = (annotations ?? []).map((a) => ({
    term: a.term,
    body: a.body,
    kind: a.kind === 'note' ? 'note' : 'understand',
    ...(a.occurrence ? { occurrence: a.occurrence } : {}),
  }))
  try {
    const run = wv.executeJavaScript(
      buildPaintScript(specs, { dark: document.documentElement.classList.contains('dark') }),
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
  const [dialog, setDialog] = useState<{ term: string; occurrence: number; editing: boolean; initial: string } | null>(null)
  /** 询问输入框：文档页里它是划词菜单的另一态，网页没有那枚菜单，就在页面下方摆一条 */
  const [asking, setAsking] = useState<{ term: string; occurrence: number; text: string } | null>(null)
  const [question, setQuestion] = useState('')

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
      }
      await wv.executeJavaScript(buildRevealScript(spec))
      return true
    } catch {
      return false
    }
  }, [])

  /** 拓扑图点注解后留下的待定位请求：页签与 webview 都准备好才消费 */
  const tryPendingJump = useCallback((): void => {
    const jump = currentAnnotationJump()
    if (!jump || jump.target !== 'web') return
    const node = ref.current.node()
    if (!node || node.kind !== 'web' || node.id !== jump.nodeId) return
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
      if (!node || node.kind !== 'web') {
        p?.warn('这张网页还没有节点：先右键「生成节点」，标注才有地方存')
        return
      }
      if (!p) return

      const term = payload.term.trim() || payload.text.trim()
      if (!term) return
      const occurrence = Math.max(0, payload.occurrence)
      const list = node.data.annotations ?? []
      const existing = list.find((a) => a.term === term)

      if (payload.action === 'mark') {
        // 与文档页一致：这一处已经有标记 → 取消；否则新加一条只有 term 的注解
        if (existing && existing.kind === 'note' && !existing.body) {
          p.remove(node.id, term, true)
          p.warn('已取消标记')
        } else {
          p.save(node.id, term, '', occurrence)
          p.warn('已标记')
        }
        return
      }
      if (payload.action === 'understand') {
        p.understand(node.id, term, occurrence, payload.text)
        return
      }
      if (payload.action === 'ask') {
        setQuestion('')
        setAsking({ term, occurrence, text: payload.text })
        return
      }
      // 注解：已存在同词条的注解时进编辑态并预填（与文档页的 openNote 同一条规则）
      setDialog({
        term,
        occurrence: existing?.occurrence ?? occurrence,
        editing: !!existing,
        initial: existing?.kind === 'note' ? existing.body : '',
      })
    })
    return off
  }, [])

  // 标注变了就重画（新增 / 删除 / 了解回来的释义）；键只反映「画出来的东西」变了没有
  const currentNode = deps.node()
  const annots = currentNode && currentNode.kind === 'web' ? currentNode.data.annotations : undefined
  const key = (annots ?? []).map((a) => `${a.term}#${a.occurrence ?? 0}${a.kind}${a.body.length}`).join('|')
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

  /**
   * 注解统计栏的「定位」：往 guest 注入一段脚本，滚到那一处并闪一下
   * （与文档页 revealAnnotation 同一套手感，只是那边直接在正文 DOM 上找 span）。
   */
  const locateMark = (a: Annotation): void => {
    void revealWebAnnotation(a)
  }

  /** 注解统计栏的「删除」 */
  const deleteMark = (a: Annotation): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    webAnnotProvider()?.remove(node.id, a.term)
  }

  return (
    <>
      {/* 左侧工具栏 + 注解统计栏：这一页上所有标注统一管理（定位 / 删除） */}
      <AnnotRail
        annotations={annots ?? []}
        onLocate={locateMark}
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
            webAnnotProvider()?.save(node.id, dialog.term, body, dialog.occurrence)
            void style
          }}
          onCancel={closeDialog}
          onDelete={() => {
            const node = ref.current.node()
            setDialog(null)
            if (!node || node.kind !== 'web') return
            webAnnotProvider()?.remove(node.id, dialog.term)
          }}
        />
      )}
      {asking && (
        <div className="fixed bottom-6 left-1/2 z-40 flex w-[min(560px,calc(100vw-32px))] -translate-x-1/2 items-center gap-1 rounded-lg border border-line-strong bg-card p-1.5 shadow-[0_12px_32px_rgba(31,27,23,0.18)]">
          <input
            autoFocus
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                const q = question.trim()
                if (!q) return
                const node = ref.current.node()
                const target = asking
                setAsking(null)
                setQuestion('')
                if (!node || node.kind !== 'web') return
                webAnnotProvider()?.ask(node.id, { question: q, text: target.text, term: target.term })
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setAsking(null)
                setQuestion('')
              }
            }}
            placeholder="就选中的这段内容提问，回车发送"
            className="min-w-0 flex-1 rounded-md border border-line bg-paper-deep/50 px-2.5 py-1.5 text-[12px] text-ink outline-none transition placeholder:text-ink-faint focus:border-seal/50"
          />
          <button
            type="button"
            onClick={() => setAsking(null)}
            className="shrink-0 rounded-md px-2 py-1 text-[11.5px] text-ink-soft transition hover:bg-seal/10 hover:text-seal-deep"
          >
            取消
          </button>
        </div>
      )}
    </>
  )
}
