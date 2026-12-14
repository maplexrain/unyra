import { useEffect, useMemo, useRef, useState } from 'react'
import { TriangleAlert as FileWarning, Loader2 } from 'lucide-react'
import type { DocView } from '../../learn/types'
import type { Annotation } from '../../learn/types'
import type { FileOcrCache } from '../../learn/v4/model'
import { extOf, fileNameOf, isMediaFile, isPdfFile, isPreviewable } from '../../learn/tabs'
import { readLocalFile, readLocalMediaFile } from '../../lib/localFiles'
import { renderNoteGfm } from '../../lib/markdown'
import { renderTypst } from '../../lib/typst/render'
import { renderLatex } from '../../lib/latex/render'
import { maskChipTokens, restoreChipTokens } from '../../lib/chipSyntax'
import { createLocalDocImageResolver } from '../../lib/docImages'
import { normalizeEditorText, sameEditorText } from '../../lib/editorText'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { copySelectionAsMarkdown } from '../../lib/copySource'
import { fadeMask, useScrollEdges } from '../../lib/scrollFade'
import { readUserImage, readUserText, userAbsPrefix } from '../../lib/storage'
import type { OutlineHandle } from '../../lib/outline'
import type { SyncResult } from '../../lib/vimCommands'
import { localRevealKey, subscribeSourceReveal } from '../../lib/docReveal'
import MarkdownView from '../MarkdownView'
import SourceEditor, { type SaveState } from './SourceEditor'
import LiveSplitPreview from './editor/LiveSplitPreview'
import { toggleEditorPreview } from './editor/previewBus'
import { DocContextMenu } from './note/docContextMenu'
import { useDocContextMenu, type SourceSpan } from './note/useDocContextMenu'
import { useSelectionMenu } from './note/useSelectionMenu'
import { SelectionMenuPopup, type MenuAction } from './note/selectionMenu'
import { useAnnotationLayer } from './note/useAnnotationLayer'
import { useLocalDocAnnotations } from './localDocAnnotations'
import { canAnnotate } from '../../lib/annotation'
import { annotationDomKey } from '../../learn/annotationModel'
import { excerptAround } from '../../lib/contentSurface'
import { generateUnderstandExplanation, type UnderstandRequest } from '../../learn/ai/understand'
import ZenResizeHandles from './workspace/ZenResizeHandles'
import { useDocOutline, useDocZoom } from './note/useDocView'
import { DocZoomHud } from './DocZoomHud'
import PdfDocView from './pdf/PdfDocView'
import { t } from '../../i18n'

/**
 * 本地文件（拖进来的 txt / markdown / html）的文档视图。
 *
 * 与节点文档最大的不同：**它不在数据目录里**，内容不进 store 的文档树，也不参与差异比对，
 * 而是打开时现读、保存时写回原文件（见 lib/localFiles）。
 *
 * 「现读」这个词在这一版里更准确了：编辑器里的正文来自**暂存区**（改了没保存的那一份，
 * 见 learn/drafts），落盘只发生在 Ctrl+S。以前这里是自己管防抖写盘的（停手 0.7 秒就存），
 * 那意味着「改了一半」也会被写进用户磁盘上的那个文件——而它可能是别的程序正在用的文件。
 *
 * 预览支持 markdown、html、typst 与 LaTeX 源码（见 learn/tabs 的 isPreviewable），
 * 其余纯文本给只读原文预览；要编辑必须手动切到源码视图。
 */

interface Props {
  path: string
  view: DocView
  /** 正文字号系数（与节点文档共用同一个设置） */
  scale: number
  editorScale?: number
  /** 暂存区里这一份的正文（没改过就是 undefined，编辑器显示磁盘上的那一份） */
  draft?: string
  /**
   * 刚保存成功的那一版正文：它比「打开时读到的那一份」新。
   *
   * 少了它，保存完暂存被撤掉、编辑器回落到打开时读到的那一份，正文会**当场跳回旧版**
   * ——看起来就像保存没成功（甚至像被谁改回去了）。上层写盘成功时把那一份交下来。
   */
  savedText?: string
  /** 改动写进暂存区；传 null 表示「又改回和磁盘上一样了」，撤掉这一条 */
  onDraft: (text: string | null) => void
  /** 正在保存：底栏显示「保存中…」（写盘由上层做，见 LearnWorkspace 的 saveDocNow） */
  saving: boolean
  /** 保存失败的原因 */
  saveError?: string
  /** 文件读不到了（被删/被移走）：上层据此把它从列表里摘掉并关掉页签 */
  onMissing: () => void
  /** 大纲句柄槽（见 lib/outline 的 OutlineHandle）：外部 md 同样挂标题大纲（见 DocFloat） */
  outlineSlot?: { current: OutlineHandle | null }
  /**
   * 正文右键菜单的「定位源码」：把选区在源文里的位置交给上层，由它把这个页签切到源码视图
   * （切视图是页签上的选择，本组件只负责把请求递出去，见 lib/docReveal）。
   */
  onRevealSource?: (loc: SourceSpan) => void
  onCloseTab?: (force?: boolean) => void
  onCloseOtherTabs?: (force?: boolean, opts?: { skipDirty?: boolean }) => void
  onNewTab?: () => void
  /** 外部修改通知版本号（仅真实外部变动时递增触发平滑回读，不销毁组件树） */
  tick?: number
  /** 说一句话（读不到剪贴板、复制成功这类）：接到全局 toast 上 */
  onToast?: (message: string) => void
  /** 手动与磁盘同步文本文件（读盘；有草稿默认拒绝，force 才丢弃） */
  onSync?: (force?: boolean) => Promise<SyncResult> | SyncResult
  /** PDF 右键「创建节点」：把这份外部 PDF 复制进目标 files/ 并建卡，返回节点供标记闸门续写 */
  onPdfCreateNode?: (
    path: string,
    title: string,
    seed?: { annotations: Annotation[]; ocrCache?: FileOcrCache },
  ) => Promise<{ nodeId: string } | null> | void
  /** 这枚页签背后的文件节点（缺省 = 未绑定，标注只能暂存本地） */
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  nodeOcrCache?: FileOcrCache
  /** 写回文件节点：PDF 标注 / OCR 缓存都存这里 */
  onPdfUpdateNode?: (patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
}

export default function LocalDoc({
  path,
  view,
  scale,
  editorScale,
  draft,
  savedText,
  onDraft,
  saving,
  saveError,
  onMissing,
  outlineSlot,
  onRevealSource,
  onCloseTab,
  onCloseOtherTabs,
  onNewTab,
  tick,
  onToast,
  onSync,
  onPdfCreateNode,
  fileNodeId,
  nodeAnnotations,
  nodeOcrCache,
  onPdfUpdateNode,
}: Props) {
  const name = fileNameOf(path)
  const previewable = isPreviewable(path)
  const media = isMediaFile(path)
  /** 媒体文件读到的 data URL（mime 由后缀定，见 electron/storage/local 的 readLocalMedia） */
  const [mediaSrc, setMediaSrc] = useState<{ mime: string; dataUrl: string } | null>(null)
  /** 打开时从磁盘读到的那一份（基准的初值，见下面 base 的说明） */
  const [content, setContent] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>(undefined)
  /** 「文件读不到」的回调放进 ref：见下面那个 effect 的说明（依赖数组里不能有它） */
  const missingRef = useRef(onMissing)
  useEffect(() => {
    missingRef.current = onMissing
  }, [onMissing])
  /** onDraft 在 FileTabLayer 里每轮新建；清理 effect 只该认 draft/base 变化，不该每轮重跑 */
  const onDraftRef = useRef(onDraft)
  useEffect(() => {
    onDraftRef.current = onDraft
  }, [onDraft])

  /*
   * 打开时读一次盘。
   *
   * 依赖里只有 path：上层给本组件绑了 key={路径}，换文件是重挂，初始态本来就是
   * 「载入中、未保存、没有错误」，因此这里不必（也不该）再同步 setState 一遍——
   * 那会白跑一轮渲染。更要紧的是 onMissing 这类回调用 ref 拿：它在父组件里是每次
   * 渲染都新建的箭头函数，写进依赖数组会让这个 effect 每渲染一次就重读一遍文件，
   * 边改边被读回来的内容覆盖掉。
   */
  useEffect(() => {
    // 媒体文件不走文本读取（白名单也会拒它）：下面专门有一个 effect 读它
    if (media) return
    let alive = true
    void (async () => {
      let r = await readLocalFile(path)
      if (!r.ok) {
        const prefix = userAbsPrefix()
        let rel: string | null = null
        if (prefix && path.startsWith(prefix)) {
          rel = path.slice(prefix.length).replace(/^[/\\]+/, '').replace(/\\/g, '/')
        } else if (!/^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(path)) {
          rel = path.replace(/\\/g, '/')
        }
        if (rel) {
          const userContent = await readUserText(rel)
          if (userContent !== null) {
            r = { ok: true, content: userContent }
          }
        }
      }
      if (!alive) return
      setLoading(false)
      if (!r.ok) {
        setError(r.error ?? t('读取失败'))
        missingRef.current()
        return
      }
      // 编辑器内部只有 LF；基准也统一成 LF，CRLF 文件不会一打开就被比出「改动」。
      // 原始换行风格在保存时由 useDocSaveFlow 从磁盘现读、再还原（见 editorText）。
      setContent(normalizeEditorText(r.content))
    })()
    return () => {
      alive = false
    }
  }, [path, media, tick])

  // 媒体文件：读一次二进制（data URL），图片 / 音频 / 视频各按 mime 渲染（PDF 独立由 PdfDocView 自行管理加载与视口懒渲染）
  useEffect(() => {
    if (!media || isPdfFile(path)) return
    let alive = true
    void (async () => {
      let r = await readLocalMediaFile(path)
      if (!r.ok) {
        const prefix = userAbsPrefix()
        let rel: string | null = null
        if (prefix && path.startsWith(prefix)) {
          rel = path.slice(prefix.length).replace(/^[/\\]+/, '').replace(/\\/g, '/')
        } else if (!/^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(path)) {
          rel = path.replace(/\\/g, '/')
        }
        if (rel) {
          const dataUrl = await readUserImage(rel)
          if (dataUrl) {
            const ext = extOf(path).toLowerCase()
            const mime =
              ext === '.png'
                ? 'image/png'
                : ext === '.jpg' || ext === '.jpeg'
                  ? 'image/jpeg'
                  : ext === '.webp'
                    ? 'image/webp'
                    : ext === '.gif'
                      ? 'image/gif'
                      : 'image/png'
            r = { ok: true, mime, dataUrl }
          }
        }
      }
      if (!alive) return
      setLoading(false)
      if (!r.ok) {
        setError(r.error ?? t('读取失败'))
        return
      }
      setMediaSrc({ mime: r.mime ?? '', dataUrl: r.dataUrl ?? '' })
    })()
    return () => {
      alive = false
    }
  }, [path, media, tick])

  /*
   * 编辑器的基准与暂存（见下面 text / edit）。
   */

  /**
   * 编辑器里的正文：暂存区里有就用它。
   *
   * 磁盘上那一份只作基准，不参与显示——否则用户改了两行再切走又切回来，看到的是
   * 「改之前的」，会以为自己的改动丢了（其实它在暂存区里，页签上那颗圆点也在）。
   */
  const base = savedText ?? content
  const text = draft ?? base
  /** 改回原样时把暂存撤掉：那颗「未保存」的圆点该跟着消失 */
  const edit = (next: string) => onDraft(sameEditorText(next, base) ? null : next)
  /** 同步结果统一走 toast：按钮和 :sync 共用同一条回调 */
  const handleSync = onSync
    ? async (force?: boolean): Promise<SyncResult> => {
        const result = await onSync(force)
        if (result.message) onToast?.(result.message)
        return result
      }
    : undefined

  /*
   * 旧版本把 CRLF 文件打开时的「编辑器规范化」误当成了用户输入，可能在暂存区里留下
   * 一条只差换行风格的假改动。开页时先把这种假暂存清掉，否则修好写入路径之后，
   * 这枚页签仍然会顶着「未保存」。
   */
  useEffect(() => {
    if (loading || error || draft === undefined) return
    if (!sameEditorText(draft, base)) return
    onDraftRef.current(null)
  }, [loading, error, draft, base])

  const state: SaveState = saving
    ? 'saving'
    : saveError
      ? 'error'
      : draft === undefined
        ? 'saved'
        : 'dirty'

  // 预览也读暂存区那一份：改了正文切到预览却还是旧的，是最容易让人以为「没生效」的一种。
  // 外部 md 走 GFM 严格语义（软换行不折行）：徽章这类「一行一个」的写法在预览里
  // 要像 GitHub 那样并排流开，而不是被 <br> 摞成一列（见 lib/markdown 的 renderNoteGfm）
  /*
   * 排版整份 Typst / LaTeX 是重活，编辑栏却每敲一个字就会把这份正文送下来一次。
   * 停手 220ms 再排：这一格在分栏编辑时是**藏着的阅读视图**，早排没有任何意义；
   * 切到阅读视图时若正文刚变过，最多慢一拍出现，换来的是打字不顿。
   */
  const isTypesetSource = /\.(typ|typst|tex)$/i.test(path)
  const typesetText = useDebouncedValue(text, 220, isTypesetSource)
  const html = useMemo(() => {
    if (!previewable) return ''
    if (/\.(typ|typst)$/i.test(path)) {
      return renderTypst(typesetText)
    }
    if (/\.tex$/i.test(path)) {
      return renderLatex(typesetText)
    }
    if (!path.toLowerCase().endsWith('.md')) return ''
    const { masked, tokens } = maskChipTokens(typesetText)
    return restoreChipTokens(renderNoteGfm(masked), tokens)
  }, [typesetText, previewable, path])
  const isHtml = /\.html?$/i.test(path)
  /**
   * 文档旁边的图片（相对路径引用，如 `![图](hero.png)`）：按这份外部文件**自己的目录**
   * 解析并读成 data URL（见 lib/docImages）。生产 CSP 不放行 file:，这条水合通道是
   * 外地文档的图能显示出来的唯一一条路。path 变了（换了文件）解析器跟着换。
   */
  const resolveLocalImage = useMemo(() => createLocalDocImageResolver(path), [path])

  /*
   * 外部 md 的大纲（悬浮大纲按钮用，见 DocFloat）。与 NodeNote 同一套钩子：
   * 源码视图或非 md 文件时正文那两块根本不渲染，ref 是 null，抽出来自然是空数组。
   * 句柄装进槽的规矩与 NodeNote 一致——不设依赖、每轮渲染重装、卸载时清掉。
   */
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const { outline, activeIndex, jumpTo } = useDocOutline({ bodyRef, scrollRef, html })

  /*
   * 预览态的 Ctrl + 滚轮字号缩放：与节点文档共用同一个外观设置与同一只钩子。
   * 监听挂在预览区（含滚动容器），不挂在 iframe / 源码编辑器上——那两处各有自己的缩放。
   * .tex / .typ 的预览也是这条路径，因此它们和 markdown 一样能缩放。
   */
  const zoomRootRef = useRef<HTMLDivElement | null>(null)
  const {
    zoomPct,
    zoomHud,
  } = useDocZoom({
    rootRef: zoomRootRef,
    bodyRef,
    scrollRef,
    scale,
    ready: view === 'preview' && !isHtml && previewable && !loading && !!html,
    enabled: view === 'preview' && !isHtml,
  })

  /*
   * 正文右键菜单（复制 / 粘贴 / 定位源码）：接线与三个动作的落地见 note/useDocContextMenu。
   * 粘贴落进**暂存区**（edit），与在源码视图里直接改是同一套；定位源码交给上层切视图
   * （那是页签上的选择，本组件不认识页签，只把「选中哪一段」递出去，见 lib/docReveal）。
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
    content: text,
    onInsert: (snippet, loc) => edit(text.slice(0, loc.start) + snippet + text.slice(loc.end)),
    onRevealSource,
    onError: onToast,
    onCopied: () => onToast?.(t('已复制为 Markdown')),
  })

  /*
   * 注解层：文件浏览页的标记 / 注解 /「了解」都落在这里（见 localDocAnnotations）。
   * 绑定到文件节点时写节点，未绑定的外部文件退回本地存储——与 PDF 的本地回落同一思路。
   * 选词菜单本身仍是 note/useSelectionMenu 的那一套：这一层只提供「选区是哪儿」的数据。
   */
  const { annotations, saveAnnotation, deleteAnnotation, upsertUnderstand } = useLocalDocAnnotations({
    path,
    fileNodeId,
    nodeAnnotations,
    onUpdateNode: onPdfUpdateNode,
  })
  /** 「了解」在途：菜单项先禁用，避免连点两下打两次模型 */
  const [understanding, setUnderstanding] = useState(false)

  /*
   * 词条还注解得了吗：与节点文档页同一个口径（term 为空 / 在渲染结果里已经匹配不上）。
   * 判断落在渲染结果上——词条是跨元素选出来的，源文里没有这段连续文字是正常的。
   */
  const cannotAnnotate = (term: string): boolean => {
    if (!term) {
      onToast?.(t('选中的内容里没有可注解的文字'))
      return true
    }
    const body = bodyRef.current
    if (!body || !canAnnotate(body, term)) {
      onToast?.(t('该词已不在正文中，无法注解'))
      return true
    }
    return false
  }

  const {
    menu,
    menuRef,
    noteRef,
    noting,
    setNoting,
    note,
    setNote,
    menuMounted,
    menuClosing,
    dismiss,
  } = useSelectionMenu({ bodyRef, content: text, html })

  const { dialog: noteDialogEl, openNote, annotationActions } = useAnnotationLayer({
    annotations,
    cannotAnnotate,
    onSaveAnnotation: saveAnnotation,
    onDeleteAnnotation: deleteAnnotation,
  })

  /**
   * 「了解」：直接用理解 Agent 生成释义，落到同锚点的一条 understand 注解上。
   * 没有追问面板（本地文件没有页签聊天上下文），释义本身仍然可悬停查看。
   */
  const doUnderstand = async (): Promise<void> => {
    if (!menu) return
    const picked = menu
    const term = picked.term
    const snippet = picked.text
    const anchor = picked.anchor
    const occurrence = picked.occurrence
    dismiss()
    if (cannotAnnotate(term)) return
    const request: UnderstandRequest = {
      term,
      tab: {
        kind: 'doc',
        title: name,
        detail: path,
        surroundings: excerptAround(text, term, occurrence),
      },
    }
    setUnderstanding(true)
    try {
      await generateUnderstandExplanation({
        request,
        onWrite: (body) => upsertUnderstand(term, anchor, body),
      })
      onToast?.(t('已了解「{0}」', snippet.length > 24 ? `${snippet.slice(0, 24)}…` : snippet))
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : t('了解失败，请重试'))
    } finally {
      setUnderstanding(false)
    }
  }

  /** 菜单里「注解」输入框的直接保存：命中既有注解就改那一条，否则按精确 anchor 新建 */
  const saveInlineNote = (body: string): boolean => {
    if (!menu) return false
    const term = menu.term ?? ''
    const occurrence = menu.occurrence ?? 0
    const hit = [...(menu.targets ?? [])].reverse().find(
      (target) => annotations.some((a) => annotationDomKey(a) === target.id),
    )
    dismiss()
    saveAnnotation(
      term,
      body.trim(),
      undefined,
      hit?.occurrence ?? occurrence,
      menu.anchor ?? { type: 'term', term, occurrence },
      hit?.id,
    )
    onToast?.(hit ? t('已更新「{0}」的注解', term) : t('已为「{0}」添加注解', term))
    return true
  }

  /**
   * 一项真正做什么：与节点文档页的 runAction 同一套语义（标记 toggle、注解开框、了解）。
   * 动作收在这一个 switch 里，菜单只负责长相与数字键。
   */
  const runAction = (key: MenuAction['key']): void => {
    if (!menu) return
    if (key === 'understand') {
      void doUnderstand()
      return
    }
    if (key === 'mark') {
      const term = menu.term ?? ''
      const occurrence = menu.occurrence ?? 0
      const anchor = menu.anchor ?? { type: 'term' as const, term, occurrence }
      const targets = menu.targets ?? []
      dismiss()
      if (!term) return
      const markTarget = [...targets].reverse().find((target) => target.mark)
      if (markTarget) {
        deleteAnnotation(markTarget.id)
        onToast?.(t('已取消标记'))
        return
      }
      if (targets.some((target) => target.hasBody)) {
        onToast?.(t('这里已有注解，请先修改或删除那条注解'))
        return
      }
      saveAnnotation(term, '', undefined, occurrence, anchor)
      onToast?.(t('已标记'))
      return
    }
    // 注解：用 term（按选区 DOM 重取的词条），精确位置用 menu.anchor
    const term = menu.term ?? ''
    const occurrence = menu.occurrence ?? 0
    const screenAnchor = { x: menu.caretX, y: menu.caretY }
    const hit = [...(menu.targets ?? [])].reverse().find(
      (target) => annotations.some((a) => annotationDomKey(a) === target.id),
    )
    dismiss()
    openNote(term, occurrence, screenAnchor, menu.anchor ?? { type: 'term', term, occurrence }, hit?.id)
  }

  // 监听定位请求（在预览视图中平滑滚动到对应段落）
  useEffect(() => {
    return subscribeSourceReveal((key, rev) => {
      if (key !== localRevealKey(path)) return
      if (view === 'preview' && bodyRef.current) {
        const targetSnippet = text.slice(rev.start, rev.end).trim()
        if (!targetSnippet) return

        const firstLineSnippet = targetSnippet.split(/\r?\n/)[0].trim().slice(0, 30)
        if (!firstLineSnippet) return

        const elements = bodyRef.current.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, h5, h6, li, pre, blockquote')
        for (const el of elements) {
          if (el.textContent && el.textContent.includes(firstLineSnippet)) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' })
            el.classList.add('moji-reveal-flash')
            setTimeout(() => el.classList.remove('moji-reveal-flash'), 1800)
            break
          }
        }
      }
    })
  }, [path, view, text])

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

  /*
   * 两端渐隐（与笔记正文同一套，见 lib/scrollFade）。挂在这里而不是最后的 return 里：
   * 下面几条早返回（加载 / 出错 / 媒体 / 源码 / html）都不渲染滚动容器，钩子必须无条件调用；
   * 容器晚一拍挂上这件事由钩子自己接住。
   */
  const scrollEdges = useScrollEdges(scrollRef)
  const mask = fadeMask(scrollEdges)

  const editorContainerRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (view === 'source') {
      const tryFocus = () => {
        const cm = editorContainerRef.current?.querySelector<HTMLElement>('.cm-content')
        if (cm && document.activeElement !== cm) {
          cm.focus()
          return true
        }
        return false
      }
      if (!tryFocus()) {
        const id1 = requestAnimationFrame(() => {
          if (!tryFocus()) setTimeout(tryFocus, 60)
        })
        return () => cancelAnimationFrame(id1)
      }
    }
  }, [view])

  // PDF 文件：直接交由专用 PdfDocView 渲染（内含自己的独立加载态、分页与高清矢量渲染）
  if (isPdfFile(path)) {
    return (
      <PdfDocView
        path={path}
        scale={scale}
        onToast={onToast}
        onCreateNode={onPdfCreateNode}
        fileNodeId={fileNodeId}
        nodeAnnotations={nodeAnnotations}
        nodeOcrCache={nodeOcrCache}
        onUpdateNode={onPdfUpdateNode}
      />
    )
  }

  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-faint">
        <Loader2 size={14} className="animate-spin" />
        {t('正在读取 {0}…', name)}
      </div>
    )
  }

  // 读不到文件时给一页说明——但暂存区里有改动就仍然进编辑器：那是用户的东西，得让他看得见
  if (error && draft === undefined) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <FileWarning size={22} className="text-ink-faint" />
        <p className="text-[13px] text-ink">{error}</p>
        <p className="max-w-[380px] text-[11.5px] leading-relaxed text-ink-faint">
          {t('归一只记录了这个文件的路径，不会把内容复制进数据目录。文件被移走或改名之后， 这里就再也读不到它了——它已经从这个列表里移除。')}
        </p>
      </div>
    )
  }

  // 媒体文件：图片 / 音频 / 视频各按 mime 渲染，居中展示（没有「源码」这种东西可看）
  if (media) {
    if (loading) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-faint">
          <Loader2 size={14} className="animate-spin" />
          {t('正在读取 {0}…', name)}
        </div>
      )
    }
    if (error || !mediaSrc) {
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <FileWarning size={22} className="text-ink-faint" />
          <p className="text-[13px] text-ink">{error ?? t('读取失败')}</p>
        </div>
      )
    }
    const mime = mediaSrc.mime
    const controls =
      mime.startsWith('video/') ? (
        <video src={mediaSrc.dataUrl} controls className="max-h-full max-w-full" />
      ) : mime.startsWith('audio/') ? (
        <div className="flex w-full max-w-[520px] flex-col items-center gap-3">
          <span className="text-[12px] text-ink-faint">{name}</span>
          <audio src={mediaSrc.dataUrl} controls className="w-full" />
        </div>
      ) : (
        <img src={mediaSrc.dataUrl} alt={name} className="max-h-full max-w-full object-contain" />
      )
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-card p-4">
        {controls}
      </div>
    )
  }

  /*
   * 编辑体与阅读体**都常驻**（合并页面后的模式切换只翻 hidden，不重建）：
   * CodeMirror 与分栏预览的开合比例、阅读态的滚动位置与大纲都原样保留。
   * 不能渲染 Markdown / HTML 的纯文本也有只读预览（按原文显示）；默认视图由
   * tabs 的 viewOf 决定：txt/json 这类直接进编辑，要只读时再手动切。
   */
  if (!previewable) {
    return (
      <>
        <div
          ref={editorContainerRef}
          className={view === 'source' ? 'relative flex min-h-0 flex-1 flex-col' : 'hidden'}
          {...(view !== 'source' ? { hidden: true } : {})}
        >
          <SourceEditor
            value={text}
            onChange={edit}
            state={state}
            error={saveError ?? error}
            label={path}
            historyKey={'local:' + path}
            scale={editorScale ?? scale}
            ext={extOf(path)}
            revealKey={localRevealKey(path)}
            onCloseTab={onCloseTab}
            onCloseOtherTabs={onCloseOtherTabs}
            onNewTab={onNewTab}
            onSync={handleSync}
          />
        </div>
        <div
          className={view !== 'source' ? 'print-flat relative min-h-0 flex-1 overflow-auto bg-card' : 'hidden'}
          {...(view === 'source' ? { hidden: true } : {})}
        >
          <pre className="doc-plain-preview">{text}</pre>
        </div>
      </>
    )
  }

  const safeHtml = isHtml
    ? // 预览 html 用 iframe + 空 sandbox：剔除脚本与 modulepreload 外链，避免在沙箱 iframe 中触发脚本执行拦截或 CORS 跨域报错
      text
        .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
        .replace(/<link\b[^>]*\brel=["']?(?:modulepreload|preload)["']?[^>]*>/gi, '')
    : ''

  return (
    <>
      {/*
        编辑态：双栏实时预览（分栏的开合、比例与对调都在 LiveSplitPreview 里保活）。
        藏着时也保持挂载——光标、撤销栈与分栏几何不因切去阅读态而丢。
      */}
      <div
        ref={editorContainerRef}
        className={view === 'source' ? 'relative flex min-h-0 flex-1 flex-col' : 'hidden'}
        {...(view !== 'source' ? { hidden: true } : {})}
      >
        <LiveSplitPreview
          value={text}
          ext={extOf(path)}
          storageKey={'local:' + path}
          resolveLocalImage={resolveLocalImage}
        >
          <SourceEditor
            value={text}
            onChange={edit}
            state={state}
            error={saveError ?? error}
            label={path}
            historyKey={'local:' + path}
            scale={editorScale ?? scale}
            ext={extOf(path)}
            revealKey={localRevealKey(path)}
            onCloseTab={onCloseTab}
            onCloseOtherTabs={onCloseOtherTabs}
            onNewTab={onNewTab}
            onSplitView={() => toggleEditorPreview(true, 'local:' + path)}
            onSync={handleSync}
          />
        </LiveSplitPreview>
      </div>

      {isHtml ? (
        /*
          阅读态（html）：iframe + 空 sandbox，而不是把内容塞进 DOM——本地 html 里可能有
          自己的样式与脚本，塞进宿主 DOM 会污染整个应用的样式，脚本更不该跑。
          藏着时摘掉 srcDoc（undefined）：逐字编辑不再触发 iframe 反复导航，切回来才装载。
        */
        <div
          className={view !== 'source' ? 'print-flat flex min-h-0 flex-1 flex-col bg-white' : 'hidden'}
          {...(view === 'source' ? { hidden: true } : {})}
        >
          <iframe
            title={name}
            sandbox=""
            srcDoc={view !== 'source' ? safeHtml : undefined}
            className="h-full w-full border-0 bg-white"
          />
        </div>
      ) : (
        <div
          ref={zoomRootRef}
          className={view !== 'source' ? 'print-flat relative min-h-0 flex-1 flex flex-col bg-card' : 'hidden'}
          {...(view === 'source' ? { hidden: true } : {})}
        >
          {/* 两端渐隐的 mask 挂在滚动容器外面一层：两者落在同一层时，滚动合成层与遮罩层
              套在一起，边缘有抖出一像素缝的先例（理由与笔记正文那边一致，见 note/DocBody） */}
          <div className="flex min-h-0 flex-1 flex-col" style={{ maskImage: mask, WebkitMaskImage: mask }}>
            <div ref={scrollRef} className="doc-reader-scroll min-h-0 flex-1 overflow-y-auto overflow-x-auto">
              {/* 复制同样走源文：预览里选的这一段，进剪贴板的该是它 Markdown 的样子（见 lib/copySource） */}
              <div
                ref={bodyRef}
                className="note-preview moji-node-note doc-measure doc-reader relative px-7 pt-2.5 pb-6"
                onCopy={(e) => copySelectionAsMarkdown(e, e.currentTarget, text)}
              >
                <ZenResizeHandles />
                {/* annotationSource 让渲染完成的正文带上源文区间（内容渲染显示层），
                    选中 / 右键「定位源码」都按这份区间走，不必再全文匹配 */}
                <MarkdownView
                  html={html}
                  resolveLocalImage={resolveLocalImage}
                  annotations={annotations}
                  annotationActions={annotationActions}
                  annotationSource={text}
                />
              </div>
            </div>
          </div>

          {/* 字号比例提示：与节点文档一致（Ctrl + 滚轮缩放时亮一下） */}
          <DocZoomHud visible={zoomHud} pct={zoomPct} />

          {/* 正文右键菜单（复制 / 粘贴 / 定位源码）：fixed 定位，挂在预览这一层的外面，
              免得被滚动容器裁掉（见 note/useDocContextMenu） */}
          {ctxMenuMounted && (
            <DocContextMenu
              menu={ctxMenu}
              menuRef={ctxMenuRef}
              closing={ctxMenuClosing}
              canPaste
              canReveal={!!onRevealSource}
              onCopy={ctxCopy}
              onPaste={ctxPaste}
              onReveal={ctxReveal}
              onClose={ctxMenuClose}
            />
          )}

          {/* 划词菜单（与节点文档页同一份卡片）：位置由 note/useSelectionMenu 量好 */}
          {menuMounted && (
            <SelectionMenuPopup
              menu={menu}
              pending={understanding}
              menuRef={menuRef}
              noteRef={noteRef}
              noting={noting}
              note={note}
              setNote={setNote}
              setNoting={setNoting}
              existingNote={
                menu
                  ? annotations.find(
                      (a) =>
                        a.kind === 'note' &&
                        !!a.body.trim() &&
                        !!menu.targets?.some((target) => target.id === annotationDomKey(a)),
                    )?.body
                  : ''
              }
              onSaveNote={saveInlineNote}
              menuClosing={menuClosing}
              runAction={runAction}
              onClose={dismiss}
            />
          )}

          {/* 注解输入区（见 note/useAnnotationLayer） */}
          {noteDialogEl}
        </div>
      )}
    </>
  )
}
