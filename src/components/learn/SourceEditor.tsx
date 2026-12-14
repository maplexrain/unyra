import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Annotation, Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { AlignLeft, Loader2, RefreshCw } from 'lucide-react'
import {
  createRestoredEditorState,
  debouncedSaveEditorHistory,
  flushEditorHistory,
  loadEditorHistory,
} from '../../lib/cmHistoryPersistence'
import {
  syntaxHighlighting,
  indentOnInput,
  indentUnit,
  bracketMatching,
  LanguageDescription,
  foldGutter,
  foldKeymap,
  foldEffect,
  unfoldEffect,
} from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages as codeLanguages } from '@codemirror/language-data'
import { countSourceWords } from '../../lib/wordCount'
import { useSourceFormat } from './useSourceFormat'
import { installVimPromptBridge } from '../../lib/commandBarFocus'
import { getAppearance, setAppearance, clampEditorScale, SCALE_ZOOM_STEP, SCALE_HUD_MS } from '../../lib/appearance'
import { markdownEditorTheme, markdownHighlight } from '../../lib/cmMarkdown'
import { smoothCursor } from '../../lib/cmSmoothCursor'
import { scopeHighlight } from '../../lib/cmScopeHighlight'
import { bracketPairGuides } from '../../lib/cmBracketGuides'
import { vimActiveSearchMatchHighlight } from '../../lib/cmSearchHighlight'
import { vim, Vim } from '@replit/codemirror-vim'
import { isVimEnabled, subscribeVimEnabled } from '../../lib/vimSettings'
import { onVimModeChanged } from '../../lib/imeSwitch'
import { loadAndApplyVimrc } from '../../lib/vimConfig'
import { registerVimExCommands, setVimEditorBridge, type SyncResult } from '../../lib/vimCommands'
import { foldCurrentScope, unfoldCurrentScope } from '../../lib/cmFoldScope'
import { bindingOf, comboFromEvent, formatCombo } from '../../lib/shortcuts'
import { takeSourceReveal, subscribeSourceReveal, type SourceReveal } from '../../lib/docReveal'
import { useDocScroll } from '../../lib/docScroll'
import { sameEditorText } from '../../lib/editorText'
import { EditorCursorBindingContext } from './editor/LiveSplitPreview'
import { PreviewSelectionLinkContext } from './editor/selectionLink'
import { t } from '../../i18n'

/**
 * 源码视图：直接编辑文档源文。编辑器是 **CodeMirror 6**——轻量（按模块打包，
 * 用到的语言解析器才进包）、完全本地（没有一行代码走网络）、markdown 与几十门
 * 语言的开箱高亮全都是现成的。上一版手写的 contenteditable 在「换行该是什么
 * 节点」这类浏览器细节上反复反弹，这类问题正是成熟编辑器的立身之本，不再自造。
 *
 * 颜色全部落在 `--color-code-*` 这组 CSS 变量上（与正文代码块同一份配色，
 * 见 styles/code.css）：切主题只是换变量，编辑器里那段文档不必重新解析。
 *
 * 组件本身**不存内容**：value 由上层给、onChange 交回上层（上层把它记进暂存区，
 * 见 learn/drafts）。value 与编辑器不一致才是外部改动（暂存被撤、外部文件变了），
 * 那时才整段替换。Ctrl+S 不在这里处理：它是一条登记在快捷键注册表里的动作
 * （见 lib/shortcuts 的 learn.save）。
 */

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error'

/** 用于标记真实提交折叠、跳过收起动画拦截的事务标记 */
const skipFoldAnim = Annotation.define<boolean>()

/**
 * 上层把 `value` 同步进编辑器时的标记。
 *
 * `updateListener` 里的 `docChanged` 分不清「用户敲了字」和「上层把新正文推下来」；
 * 外部同步（读盘、外部文件变更、保存后基准更新）如果没有这个标记，就会被当成一次
 * 用户编辑交回 `onChange`，凭空生成一条暂存——CRLF 文件一打开就显示「未保存」正是
 * 这条路径。只跳过带这个标记的事务；格式化、Vim 命令等程序化但由用户发起的改动
 * 不带标记，照旧算编辑。
 */
const externalDocSync = Annotation.define<boolean>()

const STATE_TEXT: Record<SaveState, string> = {
  saved: '已保存',
  dirty: '未保存',
  saving: '保存中…',
  error: '保存失败',
}

const STATE_TONE: Record<SaveState, string> = {
  saved: 'text-ink-faint',
  dirty: 'text-warn-deep',
  saving: 'text-ink-faint',
  error: 'text-seal-deep',
}

/**
 * 配色与主题在 lib/cmMarkdown：代码正文与行号分隔线保持 14px 舒适内边距。
 * 左侧悬浮工具条（DocFloat）的避让**不在编辑器里做**——旧做法用 gutterLeft:50
 * 给 gutter 加宽，分栏对调（编辑在右）后就成了一条无主的空列；现在让位统一长在
 * GroupBody 的正文盒上（pl-[50px]，画不画工具条同一个条件），编辑器只管正文。
 */
const editorTheme = markdownEditorTheme({ top: 14, bottom: 24, left: 14, right: 24 })

/** 语言按扩展名现配（markdown 内嵌代码块也各自高亮）；其余扩展名交给 language-data 的表 */
const langComp = new Compartment()
const readOnlyComp = new Compartment()
const vimComp = new Compartment()
const wrapComp = new Compartment()

function getVimExtensions(enabled: boolean): Extension[] {
  if (!enabled) return []
  return [vim(), vimActiveSearchMatchHighlight()]
}

function getInitialLanguageExtensions(ext?: string): Extension[] {
  if (!ext || /\.(md|markdown)$/i.test(ext)) return [markdown({ base: markdownLanguage, codeLanguages })]
  const desc = LanguageDescription.matchFilename(codeLanguages, 'x' + ext)
  if (desc?.support) return [desc.support]
  return []
}

async function languageExtensions(ext?: string): Promise<Extension[]> {
  if (!ext || /\.(md|markdown)$/i.test(ext)) return [markdown({ base: markdownLanguage, codeLanguages })]
  const desc = LanguageDescription.matchFilename(codeLanguages, 'x' + ext)
  if (!desc) return []
  const support = await desc.load().catch(() => null)
  return support ? [support] : []
}

interface Props {
  value: string
  onChange: (next: string) => void
  /** 保存状态（由上层维护：它才知道内容去哪、存成了没有） */
  state: SaveState
  /** 保存失败的原因（state 为 error 时显示） */
  error?: string
  /** 左下角那句说明：这是哪一份文件 */
  label: string
  /** 扩展名（带点，如 '.py'）：按它选语法高亮的语言；认不出就是纯文本 */
  ext?: string
  /** 只读（比如正在等超级导师写这一节） */
  readOnly?: boolean
  placeholder?: string
  /** 正文字号系数，与预览视图共用同一个（见 lib/appearance 的 docScale） */
  scale?: number
  /** 上一次编辑到哪儿（px）：挂载时恢复一次，见 lib/docScroll */
  scrollTop?: number
  /** 滚动到哪儿了的上报（与预览各记各的：编辑位置与阅读位置是两回事） */
  onScrollTop?: (top: number) => void
  /**
   * 「定位源码」的取件凭证（见 lib/docReveal）：预览里右键选了「定位源码」时，
   * 上层先放下「选中哪一段」再切到这个视图，编辑器挂载时凭它取走并选中。
   * 手动点「源码」按钮进来时槽里没有请求，取到 null，行为与从前一模一样。
   */
  revealKey?: string
  /** 允许由 Vim 冒号命令触发的页签关闭、分屏等宿主操作 */
  onCloseTab?: (force?: boolean) => void
  onCloseOtherTabs?: (force?: boolean, opts?: { skipDirty?: boolean }) => void
  onNewTab?: () => void
  onSplitView?: (direction: 'horizontal' | 'vertical') => void
  onCustomSave?: (force?: boolean) => Promise<boolean | void> | boolean | void
  /**
   * 手动把当前文件与磁盘对齐（重新读盘）。没有草稿时直接载入磁盘版本；
   * 有草稿时默认拒绝，force=true（:sync!）才丢弃草稿。
   */
  onSync?: (force?: boolean) => Promise<SyncResult> | SyncResult
  /** 持久化撤销历史的专属 key（例如文件绝对路径或 tabKey） */
  historyKey?: string
}

/**
 * 折叠 / 展开当前代码块的快捷键**不在 CodeMirror 里写死**：设置面板改键后，
 * 这里每次按键都读注册表当前组合（bindingOf），旧组合立刻失效。
 *
 * 为什么不用全局 useShortcut：分屏可以同时开多个 SourceEditor，而 lib/shortcuts
 * 的 handlers 每个 id 只留一个订阅；放在每个 EditorView 的 DOM handler 上才能
 * 让焦点所在的那一屏自己折叠，也不和别的编辑器抢注册。
 */
const foldShortcutHandler = EditorView.domEventHandlers({
  keydown: (event, view) => {
    if (event.defaultPrevented || event.isComposing) return false
    // 只接管带 Ctrl / Alt / Meta 的组合：裸键与 Shift+键是编辑器输入，不能抢。
    if (!event.ctrlKey && !event.altKey && !event.metaKey) return false
    const combo = comboFromEvent(event)
    if (!combo) return false
    const comboText = formatCombo(combo)
    if (comboText === bindingOf('source.foldCurrent')) {
      event.preventDefault()
      foldCurrentScope(view)
      return true
    }
    if (comboText === bindingOf('source.unfoldCurrent')) {
      event.preventDefault()
      unfoldCurrentScope(view)
      return true
    }
    return false
  },
})

export default function SourceEditor({
  value,
  onChange,
  state,
  error,
  label,
  ext,
  readOnly = false,
  placeholder,
  scale = 1,
  scrollTop,
  onScrollTop,
  revealKey,
  onCloseTab,
  onCloseOtherTabs,
  onNewTab,
  onSplitView,
  onCustomSave,
  onSync,
  historyKey,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  /** 分栏预览的选区通道（见 editor/selectionLink）；单栏编辑时为 null */
  const previewSelectionLink = useContext(PreviewSelectionLinkContext)
  const [vimActive, setVimActive] = useState<boolean>(() => isVimEnabled())
  const [syncing, setSyncing] = useState(false)
  const bridgeActionsRef = useRef({ onCloseTab, onCloseOtherTabs, onNewTab, onSplitView, onCustomSave, onSync })
  useEffect(() => {
    bridgeActionsRef.current = { onCloseTab, onCloseOtherTabs, onNewTab, onSplitView, onCustomSave, onSync }
  }, [onCloseTab, onCloseOtherTabs, onNewTab, onSplitView, onCustomSave, onSync])

  /*
   * 分栏预览里选完字 → 编辑栏滚到同一段并选中它。
   * 只 dispatch 选区 + scrollIntoView，**不 focus**：用户还在阅读栏里划词，
   * 焦点被抢走的话下一次拖选就断了；编辑栏自己选自己的字不会走这条通道。
   */
  useEffect(() => {
    if (!previewSelectionLink) return
    return previewSelectionLink.subscribe((span) => {
      const view = viewRef.current
      if (!view) return
      const len = view.state.doc.length
      const anchor = Math.max(0, Math.min(span.start, len))
      const head = Math.max(0, Math.min(span.end, len))
      if (head <= anchor) return
      view.dispatch({ selection: { anchor, head }, scrollIntoView: true })
    })
  }, [previewSelectionLink])
  /** 上层给进来的最新 value：updateListener 里只把「用户真的改了」交出去 */
  const valueRef = useRef(value)
  const changeRef = useRef(onChange)
  const labelRef = useRef(label)
  const extRef = useRef(ext)
  const readOnlyRef = useRef(readOnly)
  const { formatting, formatNote, canFormat, handleFormat, formatActionRef } = useSourceFormat({
    viewRef,
    ext,
    label,
    readOnly,
    extRef,
    labelRef,
    readOnlyRef,
  })
  useEffect(() => {
    changeRef.current = onChange
  }, [onChange])
  useEffect(() => {
    labelRef.current = label
    extRef.current = ext
    readOnlyRef.current = readOnly
  }, [label, ext, readOnly])

  /**
   * 手动同步的唯一入口（按钮与 :sync 共用）。桥接对象在编辑器挂载时只登记一次，
   * 所以这里用 ref 保存最新回调，避免挂载时捕获到 undefined 的 onSync。
   */
  const runSync = useCallback(
    async (force = false): Promise<SyncResult> => {
      if (!bridgeActionsRef.current.onSync) {
        return { ok: false, message: t('当前文件不支持同步') }
      }
      setSyncing(true)
      try {
        return await bridgeActionsRef.current.onSync(force)
      } catch {
        return { ok: false, message: t('同步失败') }
      } finally {
        setSyncing(false)
      }
    },
    [],
  )
  const runSyncRef = useRef(runSync)
  useEffect(() => {
    runSyncRef.current = runSync
  }, [runSync])

  // 双栏实时预览光标位置绑定
  const onCursorRatio = useContext(EditorCursorBindingContext)
  const cursorRatioRef = useRef(onCursorRatio)
  useEffect(() => {
    cursorRatioRef.current = onCursorRatio
  }, [onCursorRatio])

  /**
   * 「定位源码」的那一次请求（见 lib/docReveal）：**挂载时取一次，之后一直用这一份**。
   *
   * 为什么在渲染期取、还配一个 done 哨兵：
   * - 要在 useDocScroll 之前知道「这一次是被定位过来的」——那一次**不能**恢复上次的
   *   编辑位置，否则下一帧就把刚滚到眼前的选区拽回老地方；
   * - 而 StrictMode 下 effect 会跑两遍（卸载重建一次编辑器），槽里的请求取走就没了，
   *   第二遍会取到 null、选区当场丢掉。哨兵让两遍拿到同一份。
   */
  const revealRef = useRef<{ taken: boolean; value: SourceReveal | null }>({ taken: false, value: null })
  if (!revealRef.current.taken) {
    revealRef.current.taken = true
    revealRef.current.value = revealKey ? takeSourceReveal(revealKey) : null
  }
  const reveal = revealRef.current.value

  /**
   * 取滚动元素的那只回调必须是**稳定**的：useDocScroll 拿它当 effect 依赖，每轮渲染
   * 现写的箭头会让滚动监听被反复拆掉重挂——而拆的时候还要补发一次位置上报，等于白写盘。
   * view 常驻到卸载（语言变化走 compartment 重配，不重建实例），scrollDOM 一直是同一个。
   */
  const getScrollEl = useCallback((): HTMLElement | null => viewRef.current?.scrollDOM ?? null, [])
  // 编辑位置与阅读位置各记各的（键由上层分开）：共用一格的话，切换视图会互相拽。
  // 「定位源码」过来的那一次不恢复旧位置——落点由下面那个 effect 选中并滚过去
  useDocScroll(getScrollEl, reveal ? undefined : scrollTop, onScrollTop, true)

  // 挂载：创建 view；卸载：销毁
  useEffect(() => {
    const foldingKeys = new Set<string>()
    const effectiveHistKey = historyKey || label || ''
    const savedHistory = effectiveHistKey ? loadEditorHistory(effectiveHistKey) : null

    const editorExtensions = [
      history(),
      foldShortcutHandler,
      keymap.of([
            indentWithTab,
            {
              key: 'Shift-Alt-f',
              run: () => {
                formatActionRef.current()
                return true
              },
            },
            ...closeBracketsKeymap,
            ...foldKeymap,
            ...defaultKeymap,
            // 剔除 CodeMirror 历史扩展自带的非标 Mod-u (undoSelection) 键位映射，
            // 彻底防止 Ctrl+U 与 Vim 标准翻半页产生重叠冲突并将翻页误作为撤销执行
            ...historyKeymap.filter((k) => k.key !== 'Mod-u' && k.key !== 'Alt-u'),
          ]),
          // 左侧代码行号与光标当前行背景突出高亮
          lineNumbers(),
          highlightActiveLineGutter(),
          // 代码块折叠：支持 HTML 标签、JS/TS 函数、类、对象、Markdown 节等多语言代码块折叠，并注入平滑过渡动效
          foldGutter({
            markerDOM(open) {
              const el = document.createElement('span')
              el.className = `cm-fold-marker ${open ? 'cm-fold-marker-open' : 'cm-fold-marker-folded'}`
              el.setAttribute('aria-hidden', 'true')
              el.setAttribute('title', open ? '折叠代码块' : '展开代码块')
              el.innerHTML =
                '<svg class="cm-fold-chevron" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4l4 4-4 4" /></svg>'
              return el
            },
          }),
          // 拦截代码块折叠动作，在移除代码行前先执行平滑向上收起消散动效，消除瞬间收起突变感
          EditorState.transactionFilter.of((tr) => {
            if (tr.annotation(skipFoldAnim) || tr.docChanged) return tr
            const foldEff = tr.effects.find((e) => e.is(foldEffect))
            if (!foldEff) return tr

            const { from, to } = foldEff.value
            const key = `${from}:${to}`
            if (foldingKeys.has(key)) return []

            const view = viewRef.current
            if (!view) return tr

            const doc = tr.startState.doc
            if (from >= doc.length) return tr

            foldingKeys.add(key)
            const startLine = doc.lineAt(from).number
            const endLine = doc.lineAt(to).number

            // 对可视视口内即将折叠的行执行平滑向上收缩渐隐动画
            let maxDuration = 160
            try {
              const totalLines = Math.min(endLine, startLine + 35)
              for (let l = startLine + 1; l <= totalLines; l++) {
                try {
                  const line = doc.line(l)
                  const dom = view.domAtPos(line.from)
                  const el = ((dom.node.nodeType === 1 ? dom.node : dom.node.parentElement) as HTMLElement | null)?.closest?.('.cm-line') as HTMLElement | null
                  if (el) {
                    el.animate(
                      [
                        { opacity: 1, transform: 'translateY(0) scaleY(1)', transformOrigin: 'top center' },
                        { opacity: 0, transform: 'translateY(-8px) scaleY(0.9)', transformOrigin: 'top center' },
                      ],
                      {
                        duration: 160,
                        delay: Math.min((l - startLine - 1) * 6, 60),
                        easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
                        fill: 'forwards',
                      },
                    )
                  }
                } catch {
                  // 视口外节点跳过
                }
              }
            } catch {
              maxDuration = 0
            }

            // 收起动画播完后，正式提交带有跳过动效标记的折叠事务
            window.setTimeout(() => {
              foldingKeys.delete(key)
              const v = viewRef.current
              if (!v) return
              if (from <= v.state.doc.length && to <= v.state.doc.length) {
                v.dispatch({
                  effects: foldEffect.of({ from, to }),
                  annotations: skipFoldAnim.of(true),
                })
              }
            }, maxDuration)

            return []
          }),
          // 专业选区绘制图层：在文本下层渲染平滑发光选区，完好保留各 Token 语法高亮
          drawSelection(),
          // 代码块（当前作用域）与当前光标行背景层次突出高亮
          scopeHighlight(),
          highlightActiveLine(),
          // 平滑移动的虚拟光标动画
          smoothCursor(),
          // 符号自动补全（输入 ( [ { " ' ` 自动带出另一半、跳过与删除成对）与括号配对高亮
          closeBrackets(),
          bracketMatching(),
          // 为不同行的配对符号（{}、[]、()）绘制连贯美观的辅助连接线，同行配对自动剔除
          bracketPairGuides(),
          // 自动缩进：换行继承上一行的缩进，语言有语法的话按语法缩进；缩进单位是两个空格
          indentOnInput(),
          indentUnit.of('  '),
          // 文本文件默认**自动换行**（2026-12-14 用户口径：长行不该被水平滚动藏起来）；
          // 仍可 :nowrap / :wrap 实时切换，两个方向都不改文件内容
          wrapComp.of(EditorView.lineWrapping),
          vimComp.of(getVimExtensions(isVimEnabled())),
          readOnlyComp.of([]),
          langComp.of(getInitialLanguageExtensions(ext)),
          cmPlaceholder(placeholder ?? ''),
          syntaxHighlighting(markdownHighlight),
          editorTheme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const next = update.state.doc.toString()
              valueRef.current = next
              // 只有「不是上层同步进来的」文档变更才是用户编辑。否则一次读盘同步
              // 就会写出一条暂存，页签上冒出「未保存」。
              const fromUser = update.transactions.some(
                (tr) => tr.docChanged && !tr.annotation(externalDocSync),
              )
              if (fromUser) {
                changeRef.current(next)
                if (effectiveHistKey) {
                  debouncedSaveEditorHistory(effectiveHistKey, update.state)
                }
                // 若当前编辑的文件即为 .vimrc，实时热应用最新配置
                if (label.endsWith('.vimrc') || label.endsWith('_vimrc') || ext === '.vimrc') {
                  loadAndApplyVimrc(next).catch(() => {})
                }
              }
            }
            // 实时光标位置与预览画面绑定联动
            if (update.selectionSet || update.docChanged) {
              if (cursorRatioRef.current) {
                const pos = update.state.selection.main.head
                const line = update.state.doc.lineAt(pos)
                const totalLines = update.state.doc.lines
                const ratio = (line.number - 1) / Math.max(1, totalLines - 1)
                let text = line.text
                if (!text.trim() && line.number > 1) {
                  for (let prev = line.number - 1; prev >= Math.max(1, line.number - 5); prev--) {
                    const pl = update.state.doc.line(prev)
                    if (pl.text.trim()) {
                      text = pl.text
                      break
                    }
                  }
                }
                cursorRatioRef.current(ratio, {
                  lineNumber: line.number,
                  lineText: text,
                  totalLines,
                })
              }
            }
            // 监听代码块展开动作，为新展示的代码行注入瀑布级平滑渐显与位移下移动画
            for (const tr of update.transactions) {
              for (const effect of tr.effects) {
                if (effect.is(unfoldEffect)) {
                  const { from, to } = effect.value
                  requestAnimationFrame(() => {
                    const view = viewRef.current
                    if (!view) return
                    const startLine = view.state.doc.lineAt(from).number
                    const endLine = view.state.doc.lineAt(to).number
                    for (let l = startLine + 1; l <= Math.min(endLine, startLine + 35); l++) {
                      try {
                        const line = view.state.doc.line(l)
                        const dom = view.domAtPos(line.from)
                        const el = ((dom.node.nodeType === 1 ? dom.node : dom.node.parentElement) as HTMLElement | null)?.closest?.('.cm-line') as HTMLElement | null
                        if (el) {
                          el.animate(
                            [
                              { opacity: 0, transform: 'translateY(-6px)' },
                              { opacity: 1, transform: 'translateY(0)' },
                            ],
                            {
                              duration: 220,
                              delay: Math.min((l - startLine - 1) * 12, 100),
                              easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                              fill: 'both',
                            },
                          )
                        }
                      } catch {
                        // 视口外行节点静默跳过
                      }
                    }
                  })
                }
              }
            }
          }),
        ]

    const initState = createRestoredEditorState(valueRef.current, editorExtensions, savedHistory)

    const view = new EditorView({
      parent: hostRef.current ?? undefined,
      state: initState,
    })
    viewRef.current = view
    view.focus()
    // 编辑器里的 : 走全局命令栏（唯一命令输入框）；'/' 搜索提示照旧是原生面板
    installVimPromptBridge(view)

    /*
     * 输入法自动切换（见 lib/imeSwitch）：vim 模式一动就跟着切——进普通/可视模式
     * 切回英文直通，回插入模式恢复原输入法。监听挂在这份编辑器的 cm 适配器上；
     * vim 半路才开（compartment 重配）时 cm 可能是后建的那份，所以每次开关都重新认一遍。
     */
    type VimCm = {
      on?: (event: string, fn: (ev?: unknown) => void) => void
      off?: (event: string, fn: (ev?: unknown) => void) => void
      state?: { vim?: { insertMode?: boolean } }
    }
    let imeCm: VimCm | null = null
    const imeModeHandler = (rawEv?: unknown) => {
      const ev = rawEv as { mode?: string } | undefined
      const mode = ev?.mode
      // 输入法自动切换：进普通/可视模式切英文直通、回插入模式恢复原输入法（lib/imeSwitch）。
      // 注意这里**绝不 dispatch**——模式事件在 CM update 中途发出，嵌套 dispatch 会炸掉插件
      // （血案教训，见 lib/imeSwitch 的说明）
      const typing = mode
        ? mode === 'insert' || mode === 'replace'
        : !!imeCm?.state?.vim?.insertMode
      onVimModeChanged(typing)
    }
    const attachImeModeListener = () => {
      const cm = (viewRef.current as unknown as { cm?: VimCm } | null)?.cm ?? null
      if (!cm || typeof cm.on !== 'function' || cm === imeCm) return
      if (imeCm && typeof imeCm.off === 'function') {
        try {
          imeCm.off('vim-mode-change', imeModeHandler)
        } catch {
          // 安全容错
        }
      }
      imeCm = cm
      try {
        cm.on('vim-mode-change', imeModeHandler)
      } catch {
        // 安全容错
      }
    }
    attachImeModeListener()
    /*
     * 「定位源码」：选中那段源文并滚到眼前。之后用户可能立刻开始打字，
     * 光标该落在他要改的那一段上（取件规矩见上面 revealRef 的说明）。
     */
    if (reveal) {
      const len = view.state.doc.length
      const from = Math.max(0, Math.min(reveal.start, len))
      const to = Math.max(from, Math.min(reveal.end, len))
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
      view.focus()
    }
    // 增强 Vim 翻页滚动为丝滑过渡动画 (Ctrl+U / Ctrl+D / Ctrl+F / Ctrl+B)
    const patchSmoothVimScroll = (v: EditorView) => {
      const cm = (v as any).cm
      if (cm && !cm.__smoothScrollPatched) {
        cm.__smoothScrollPatched = true
        let smoothTimer: number | null = null

        // 抑制平滑翻页过程中的瞬间同步 scrollIntoView 突跳
        const origScrollIntoView = cm.scrollIntoView?.bind(cm)
        cm.scrollIntoView = (pos?: any, margin?: any) => {
          if (cm.__isSmoothScrolling) {
            return
          }
          origScrollIntoView?.(pos, margin)
        }

        const origScrollTo = cm.scrollTo?.bind(cm)
        cm.scrollTo = (x: number | null, y: number | null) => {
          const scroller = v.scrollDOM
          if (!scroller) {
            origScrollTo?.(x, y)
            return
          }

          if (y != null) {
            cm.__isSmoothScrolling = true
            if (smoothTimer !== null) window.clearTimeout(smoothTimer)
            smoothTimer = window.setTimeout(() => {
              cm.__isSmoothScrolling = false
              smoothTimer = null
            }, 300)

            const startY = scroller.scrollTop
            const diff = y - startY
            if (Math.abs(diff) > 2) {
              const startTime = performance.now()
              const duration = 240
              const animStep = (now: number) => {
                const elapsed = now - startTime
                const progress = Math.min(elapsed / duration, 1)
                // cubic-bezier easeOut: 1 - (1 - progress)^3
                const ease = 1 - Math.pow(1 - progress, 3)
                scroller.scrollTop = startY + diff * ease
                if (progress < 1) {
                  requestAnimationFrame(animStep)
                }
              }
              requestAnimationFrame(animStep)
            } else {
              scroller.scrollTop = y
            }
          }

          if (x != null) {
            scroller.scrollLeft = x
          }
        }
      }
    }

    patchSmoothVimScroll(view)

    // 注册应用级 Vim 冒号命令并挂载当前编辑器的动作桥接
    // 默认换行（见协议里的 wrapComp），Vim 的 j/k 跟屏幕行走：gj/gk
    let isWrapped = true
    registerVimExCommands()
    /**
     * 换行状态与 Vim 的 j/k 是绑在一起的：换行时「下一行」= 屏幕下一行（gj/gk），
     * 不换行时回到真行号。挂载与 :wrap / :nowrap 共用这一份，避免两处各写一遍。
     */
    const mapVimWrapKeys = (enable: boolean) => {
      if (!isVimEnabled()) return
      if (enable) {
        Vim.noremap('j', 'gj', 'normal')
        Vim.noremap('k', 'gk', 'normal')
        Vim.noremap('j', 'gj', 'visual')
        Vim.noremap('k', 'gk', 'visual')
      } else {
        try {
          Vim.unmap('j', 'normal')
          Vim.unmap('k', 'normal')
          Vim.unmap('j', 'visual')
          Vim.unmap('k', 'visual')
        } catch {}
      }
    }
    // 默认换行：先挂上 gj/gk，用户开 Vim 时也是「跟屏幕行」
    mapVimWrapKeys(true)

    setVimEditorBridge({
      getView: () => viewRef.current,
      onSave: (force) => bridgeActionsRef.current.onCustomSave?.(force),
      onSync: (force) => runSyncRef.current(force),
      onClose: (force) => bridgeActionsRef.current.onCloseTab?.(force),
      onCloseOthers: (force, opts) => bridgeActionsRef.current.onCloseOtherTabs?.(force, opts),
      onNewTab: () => bridgeActionsRef.current.onNewTab?.(),
      onSplit: (direction) => bridgeActionsRef.current.onSplitView?.(direction),
      onSetWrap: (enable) => {
        isWrapped = enable
        const v = viewRef.current
        if (v) {
          v.dispatch({
            effects: wrapComp.reconfigure(enable ? EditorView.lineWrapping : []),
          })
          mapVimWrapKeys(enable)
        }
      },
      isWrapEnabled: () => isWrapped,
    })

    // 初始化挂载时若已开启 Vim，立即加载并执行 ~/.vimrc
    if (isVimEnabled()) {
      patchSmoothVimScroll(view)
      loadAndApplyVimrc().catch(() => {})
    }

    const unsubVim = subscribeVimEnabled((enabled) => {
      setVimActive(enabled)
      const v = viewRef.current
      if (!v) return
      v.dispatch({
        effects: vimComp.reconfigure(getVimExtensions(enabled)),
      })
      if (enabled) {
        patchSmoothVimScroll(v)
        loadAndApplyVimrc().catch(() => {})
      }
      // vim 半路才开时 cm 是后建的那份：重新认一遍输入法监听
      attachImeModeListener()
    })

    return () => {
      if (effectiveHistKey) {
        flushEditorHistory(effectiveHistKey)
      }
      if (imeCm && typeof imeCm.off === 'function') {
        try {
          imeCm.off('vim-mode-change', imeModeHandler)
        } catch {
          // 安全容错
        }
      }
      if (isWrapped && isVimEnabled()) {
        try {
          Vim.unmap('j', 'normal')
          Vim.unmap('k', 'normal')
          Vim.unmap('j', 'visual')
          Vim.unmap('k', 'visual')
        } catch {
          // 容错
        }
      }
      setVimEditorBridge(null)
      unsubVim()
      view.destroy()
      viewRef.current = null
    }
    // value / onChange / placeholder 都走 ref 或按初值：这只 effect 一辈子只跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 监听实时定位广播（支持已挂载实例再次跳转）
  useEffect(() => {
    return subscribeSourceReveal((key, rev) => {
      if (revealKey && key === revealKey && viewRef.current) {
        const view = viewRef.current
        const len = view.state.doc.length
        const from = Math.max(0, Math.min(rev.start, len))
        const to = Math.max(from, Math.min(rev.end, len))
        view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
        view.focus()
      }
    })
  }, [revealKey])

  // 外部改动（暂存被撤、外部文件被换）：与编辑器当前内容不一致才整段替换。
  // 只差 CRLF / LF 不算不一致：CodeMirror 内部已经是 LF，重放一遍既会污染撤销栈，
  // 还会被 updateListener 误当成用户输入（见 externalDocSync）。
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (sameEditorText(value, view.state.doc.toString())) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: externalDocSync.of(true),
    })
  }, [value])

  // 只读：走 compartment 重配，不重建实例
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: readOnlyComp.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
    })
  }, [readOnly])

  // 语言：按扩展名加载（异步——语言解析器是本地按需的 ESM 包）
  useEffect(() => {
    let alive = true
    void languageExtensions(ext).then((extensions) => {
      if (!alive) return
      viewRef.current?.dispatch({ effects: langComp.reconfigure(extensions) })
    })
    return () => {
      alive = false
    }
  }, [ext])

  // 字号系数：直接写在根元素上，与预览共用同一个设置
  useEffect(() => {
    const view = viewRef.current
    if (view) view.dom.style.fontSize = Math.round(14.04 * scale * 10) / 10 + 'px'
  }, [scale])

  const [zoomPct, setZoomPct] = useState(() => Math.round((scale ?? 1) * 100))
  const [zoomHud, setZoomHud] = useState(false)
  const zoomTimer = useRef<number | null>(null)

  useEffect(() => {
    setZoomPct(Math.round((scale ?? 1) * 100))
  }, [scale])

  // Ctrl + 滚轮调节编辑模式源码字号
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 3 : 100
      const notches = Math.max(-3, Math.min(3, -e.deltaY / unit))
      if (!notches) return
      const prev = getAppearance().editorScale
      const next = clampEditorScale(prev * SCALE_ZOOM_STEP ** notches)
      if (next !== prev) {
        setAppearance({ ...getAppearance(), editorScale: next })
      }
      setZoomPct(Math.round(next * 100))
      setZoomHud(true)
      if (zoomTimer.current !== null) window.clearTimeout(zoomTimer.current)
      zoomTimer.current = window.setTimeout(() => {
        zoomTimer.current = null
        setZoomHud(false)
      }, SCALE_HUD_MS)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      if (zoomTimer.current !== null) window.clearTimeout(zoomTimer.current)
    }
  }, [])

  const chars = countSourceWords(value)

  return (
    <div className="print-flat relative flex min-h-0 flex-1 flex-col bg-card moji-tab-transition">
      {/*
        字数、VIM 指示与保存状态：绝对定位钉在**编辑器底部独占一行**（原右上角，
        用户口径 2026-11-14 挪到下面）。编辑器的 cm-content 底部内边距 24px 恰好让出
        这一行——正文滚到底，最后一行也在它上面，永远压不住字。保存状态跟着字数一起
        搬——它俩本来就是同一条读数（「这份文档现在多大、存了没」），拆两处更难找。
        编辑模式统计的是源码字符，不是渲染后的可视字数。
      */}
      <div
        title={label}
        className="no-print pointer-events-none absolute inset-x-0 bottom-0 z-20 flex h-6 items-center justify-end gap-1.5 border-t border-line/40 bg-card/85 px-3 text-[11px] text-ink-faint backdrop-blur-xs select-none"
      >
        {canFormat && (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void handleFormat()}
            disabled={formatting}
            title={t('格式化源码 (Shift+Alt+F)')}
            className="pointer-events-auto mr-auto flex h-[18px] items-center gap-1 rounded border border-line/60 bg-paper/60 px-1.5 text-[10.5px] text-ink-soft transition hover:border-line-strong hover:bg-line/30 hover:text-ink disabled:opacity-50"
          >
            {formatting ? <Loader2 size={10} className="animate-spin" /> : <AlignLeft size={10} />}
            {formatting ? t('格式化中…') : t('格式化')}
          </button>
        )}
        {formatNote && (
          <span className={formatNote.tone === 'warn' ? 'mr-1 text-warn-deep' : 'mr-1 text-ink-faint'}>
            {formatNote.text}
          </span>
        )}
        {onSync && (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void runSync(false)}
            disabled={syncing}
            title={t('从磁盘重新载入当前文件（:sync；:sync! 丢弃未保存改动）')}
            aria-label={t('同步当前文件')}
            className="pointer-events-auto flex h-[18px] items-center gap-1 rounded border border-line/60 bg-paper/60 px-1.5 text-[10.5px] text-ink-soft transition hover:border-line-strong hover:bg-line/30 hover:text-ink disabled:opacity-50"
          >
            {syncing ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
            {syncing ? t('同步中…') : t('同步')}
          </button>
        )}
        {vimActive && (
          <>
            <span className="font-mono text-[11px] font-bold text-seal select-none">VIM</span>
            <span className="h-3 w-px bg-line-strong/60" />
          </>
        )}
        <span className="tabular-nums">{t('{0} 字', chars)}</span>
        <span className="h-3 w-px bg-line-strong/60" />
        <span
          className={STATE_TONE[state]}
          title={state === 'error' ? error : t(STATE_TEXT[state])}
        >
          {t(STATE_TEXT[state])}
        </span>
      </div>

      {/*
        正文内边距走 .cm-content（见 editorTheme）：上下与左右同一尺度。
        右上那排悬浮按钮压着首行就压着——它平时是透明的，不占版面。
      */}
      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden" />
      {/* 右下角字号比例提示（底部状态行上面一层，别跟它叠在一起） */}
      <div
        aria-hidden={!zoomHud}
        className={
          'pointer-events-none absolute bottom-7 right-5 z-20 flex items-center gap-1.5 rounded-full border border-line-strong/80 bg-card/90 px-3 py-1 shadow-md backdrop-blur transition-opacity duration-200 select-none ' +
          (zoomHud ? 'opacity-100' : 'opacity-0')
        }
      >
        <span className="text-[13px] font-medium tabular-nums text-ink-strong">{zoomPct}%</span>
      </div>

    </div>
  )
}
