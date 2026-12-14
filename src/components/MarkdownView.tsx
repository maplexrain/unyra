import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { Annotation } from '../learn/types'
import {
  endAnnotationPreview,
  setAnnotationActions,
  type AnnotationActions,
} from '../lib/annotation'
import { annotationAnchorKey, annotationAnchorOf, annotationDomKey } from '../learn/annotationModel'
import { serializeStyle } from '../lib/annotationStyle'
import { DOC_TW_CLASS, hydrateDocTailwind } from '../lib/docTailwind'
import { hydrateDocImages, type LocalImageResolver } from '../lib/docImages'
import {
  markLearnLinks,
  markdownPathFromHref,
  tryLearnLinkFromEvent,
  tryMarkdownPathFromEvent,
  tryNodeLinkFromEvent,
  trySuperLinkFromEvent,
} from '../lib/nodeLink'
import { tryVideoLinkFromEvent } from '../lib/videoLink'
import { isExternalHref, openWebLink } from '../lib/externalLink'
import { hydrateChipTokens } from '../lib/docChip'
import { flashHeading } from '../lib/headingFlash'
import { headingJumpTarget, headingSlug, headingsOf } from '../lib/outline'
import { smoothScrollTo } from '../lib/smoothScroll'
import { hydrateDocumentFences } from '../lib/documentFences'
import { hydrateLatexMath } from '../lib/latex/hydrate'
import { hydrateStaticFiles } from '../lib/staticView'
import { normalizeKey } from '../learn/v4/view'
import { bindSurface, mountExtras, patchExtras } from '../lib/contentSurface'
import { countFollowUps } from '../../shared/understandFollowUp'
import { planDocChunks, totalEstimatedHeight, type DocChunk } from '../lib/docChunks'
import { DOC_CONTENT_MOUNTED } from '../lib/docRenderEvents'

interface Props {
  /** renderNote / renderInline 产出的 HTML */
  html: string
  /** 所属知识节点 ID，用于在挂载时将组件（如 AIQA）绑定到具体节点 */
  nodeId?: string
  /** 「了解」/「注解」：渲染后在 DOM 上把术语包成虚线样式（不改动源文） */
  annotations?: Annotation[]
  /**
   * 这份 HTML 对应的 Markdown 源文。文档页传了它，doc anchor 才能用源文区间
   * 精确还原；对话气泡、试卷等没有源文的渲染方不传，旧数据走 term fallback。
   */
  annotationSource?: string
  /**
   * 当前目标内已存在节点的归一化 key 集合。
   * `moji:learn` 链接据此分「已创建（点击跳转）」与「未创建（点击新建）」两种外观。
   */
  knownConceptKeys?: Set<string>
  /** 用户注解的浮层里「修改/删除」按钮的回调（了解浮层不需要） */
  annotationActions?: AnnotationActions
  className?: string
  /**
   * 这片正文此刻是否在眼前。隐藏的常驻页签不建整篇 DOM，也不在 display:none
   * 里排一遍；切回来时只先挂第一片，其余在空闲时补。
   */
  active?: boolean
  /**
   * 是否按分片挂载正文（教学文档页签用）。默认 false：对话气泡、打印预览、
   * 试卷解析这些地方仍然一次性挂完，语义与以前完全一致。
   */
  progressive?: boolean
  /**
   * 就地图片的解析器（见 lib/docImages）：文档里相对路径 / file:/// 的 <img>（图片放在
   * 文档自己的目录旁边）据此读字节贴成 data URL。不传就不管这类引用——对话气泡、
   * 试卷这些没有「文档目录」概念的渲染方不传。
   */
  resolveLocalImage?: LocalImageResolver
}

function sameConceptKeys(a?: Set<string>, b?: Set<string>): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.size !== b.size) return false
  for (const k of a) {
    if (!b.has(k)) return false
  }
  return true
}

function sameAnnotations(a?: Annotation[], b?: Annotation[]): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      annotationDomKey(x) !== annotationDomKey(y) ||
      annotationAnchorKey(annotationAnchorOf(x)) !== annotationAnchorKey(annotationAnchorOf(y)) ||
      x.term !== y.term ||
      x.body !== y.body ||
      x.kind !== y.kind ||
      serializeStyle(x.style) !== serializeStyle(y.style) ||
      (x.thread?.length ?? 0) !== (y.thread?.length ?? 0)
    ) {
      return false
    }
  }
  return true
}

function areMarkdownPropsEqual(prev: Props, next: Props): boolean {
  if (prev.html !== next.html) return false
  if (prev.annotationSource !== next.annotationSource) return false
  if (prev.nodeId !== next.nodeId) return false
  if (prev.className !== next.className) return false
  if (prev.active !== next.active) return false
  if (prev.progressive !== next.progressive) return false
  if (prev.resolveLocalImage !== next.resolveLocalImage) return false
  if (!sameAnnotations(prev.annotations, next.annotations)) return false
  if (!sameConceptKeys(prev.knownConceptKeys, next.knownConceptKeys)) return false
  // 浮层回调更新：只换全局引用，正文 DOM 无需重跑 layout effect
  if (prev.annotationActions !== next.annotationActions && next.annotationActions) {
    setAnnotationActions(next.annotationActions)
  }
  return true
}

interface DocBuild {
  html: string
  el: HTMLDivElement
  chunks: DocChunk[]
  next: number
  finished: boolean
  cleanups: Array<() => void>
}

/** 首片挂完后通知大纲/便签：它们不能只依赖 React 的 html 变化 */
function notifyDocContent(el: HTMLDivElement): void {
  el.dispatchEvent(new CustomEvent(DOC_CONTENT_MOUNTED, { bubbles: true }))
}

const MarkdownView = memo(function MarkdownView({
  html,
  nodeId,
  annotations,
  annotationSource,
  knownConceptKeys,
  annotationActions,
  className,
  active = true,
  progressive = false,
  resolveLocalImage,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null)
  /**
   * 上一轮真正落到 DOM 上的注解：补丁的比较基准。
   *
   * 重建正文/补齐分片时都会重新 hydrate；分片未挂完之前注解不走增量补丁，
   * 免得在只有半篇的 DOM 上把 span 标到错误的位置。
   */
  const appliedRef = useRef<Annotation[]>([])
  const hydratedRef = useRef(false)
  const buildRef = useRef<DocBuild | null>(null)

  // 异步补片、异步 hydrate 都要拿最新值，不能闭包在开始挂载的那一帧
  const annotationsRef = useRef(annotations)
  annotationsRef.current = annotations
  const sourceRef = useRef(annotationSource)
  sourceRef.current = annotationSource
  const actionsRef = useRef(annotationActions)
  actionsRef.current = annotationActions
  const resolverRef = useRef(resolveLocalImage)
  resolverRef.current = resolveLocalImage

  // 按内容比较，避免父组件每次渲染都重挂图像。
  // 必须带上 kind 与 style：只改样式时也要重挂，否则标注不会更新。
  // occurrence（第几次出现）同样要带上：它变了说明标注要挪到另一处，必须重挂。
  const annoKey = useMemo(
    () =>
      annotations?.length
        ? JSON.stringify(
            annotations.map((a) => [
              annotationDomKey(a),
              annotationAnchorKey(annotationAnchorOf(a)),
              a.term,
              a.body,
              a.kind ?? 'understand',
              serializeStyle(a.style),
              countFollowUps(a.thread),
            ]),
          )
        : '',
    [annotations],
  )
  // 已知概念集合的签名：内容变化时重新标注链接外观（不再重建正文）
  const learnSig = useMemo(
    () => (knownConceptKeys?.size ? [...knownConceptKeys].sort().join('\u0001') : ''),
    [knownConceptKeys],
  )
  const learnSigRef = useRef(learnSig)
  learnSigRef.current = learnSig

  /**
   * 浮层回调每次渲染都刷一遍。
   *
   * 回调是父组件每次渲染新造的闭包，不能进补丁的比较（那会让每次渲染都白算一遍 DOM），
   * 也不能只在重建时取一次（会用到过期的 store）。只认「有回调」的实例：
   * 试卷面板里的 MarkdownView 不传回调，别把注解这边的回调清掉。
   */
  useLayoutEffect(() => {
    if (annotationActions) setAnnotationActions(annotationActions)
  })

  const destroyBuild = () => {
    const build = buildRef.current
    buildRef.current = null
    hydratedRef.current = false
    appliedRef.current = []
    if (build) {
      for (let i = build.cleanups.length - 1; i >= 0; i -= 1) {
        try {
          build.cleanups[i]!()
        } catch (err) {
          console.warn('[MarkdownView] cleanup failed', err)
        }
      }
      build.cleanups = []
    }
    const el = ref.current
    if (el) {
      el.replaceChildren()
      el.style.removeProperty('min-height')
    }
  }

  /**
   * 分片先在一个游离容器里 hydrate：此时没有布局、没有宽度，绘图/图表会自己等到
   * 挂进文档后再量；节点连同监听器一起搬进正文，事件不会丢。
   */
  const hydrateChunk = (build: DocBuild, temp: HTMLElement) => {
    hydrateDocTailwind(temp)
    markLearnLinks(temp, knownFrom(learnSigRef.current))
    const add = (fn: (() => void) | void) => {
      if (typeof fn === 'function') build.cleanups.push(fn)
    }
    add(hydrateDocumentFences(temp))
    add(hydrateLatexMath(temp))
    const resolver = resolverRef.current
    if (resolver) add(hydrateDocImages(temp, resolver))
  }

  const mountNextChunk = (build: DocBuild) => {
    const chunk = build.chunks[build.next]
    if (!chunk) {
      finishBuild(build)
      return
    }
    const temp = document.createElement('div')
    for (const node of chunk.nodes) temp.appendChild(node)
    hydrateChunk(build, temp)
    if (buildRef.current !== build) return
    const frag = document.createDocumentFragment()
    while (temp.firstChild) frag.appendChild(temp.firstChild)
    build.el.appendChild(frag)
    build.next += 1
  }

  const finishBuild = (build: DocBuild) => {
    if (build.finished || buildRef.current !== build) return
    build.finished = true
    const el = build.el
    const parsed = annotationsRef.current ?? []
    appliedRef.current = parsed
    const add = (fn: (() => void) | void) => {
      if (typeof fn === 'function') build.cleanups.push(fn)
    }
    // 注解必须等整篇 DOM 到位再套：doc anchor 的源文区间与同一词条的 occurrence
    // 都依赖完整正文。其余围栏/公式在分片挂载时已经处理过。
    add(mountExtras(el, parsed, actionsRef.current, sourceRef.current ?? undefined))
    markLearnLinks(el, knownFrom(learnSigRef.current))
    add(hydrateStaticFiles(el))
    add(hydrateChipTokens(el))
    hydrateDocTailwind(el)
    el.style.removeProperty('min-height')
    // 内容渲染显示层：整篇 DOM 齐了才绑区间（doc anchor 与 occurrence 都依赖完整正文，
    // 注解也在这一步之后挂上去，绑出来的元素既包括正文也包括注解的包裹 span）
    if (sourceRef.current) bindSurface(el, sourceRef.current)
    hydratedRef.current = true
    notifyDocContent(el)
  }

  /**
   * 非分片路径：与改造前完全相同的「一次 innerHTML + 全套 hydrate」。
   * 对话气泡、试卷、打印预览都走这里，不能因为教学文档的性能优化改变语义。
   */
  const hydrateFull = (el: HTMLDivElement): (() => void) => {
    const cleanups: Array<() => void> = []
    const add = (fn: (() => void) | void) => {
      if (typeof fn === 'function') cleanups.push(fn)
    }
    hydrateDocTailwind(el)
    add(mountExtras(el, annotationsRef.current ?? [], actionsRef.current, sourceRef.current ?? undefined))
    markLearnLinks(el, knownFrom(learnSigRef.current))
    add(hydrateDocumentFences(el))
    add(hydrateLatexMath(el))
    add(hydrateStaticFiles(el))
    add(hydrateChipTokens(el))
    appliedRef.current = annotationsRef.current ?? []
    if (sourceRef.current) bindSurface(el, sourceRef.current)
    hydratedRef.current = true
    return () => {
      for (let i = cleanups.length - 1; i >= 0; i -= 1) {
        try {
          cleanups[i]!()
        } catch (err) {
          console.warn('[MarkdownView] cleanup failed', err)
        }
      }
      cleanups.length = 0
      hydratedRef.current = false
      appliedRef.current = []
    }
  }

  /**
   * 正文重建：只同步挂第一片。
   *
   * 以前这里是 el.innerHTML = html，一次性把整篇塞进 DOM；页签从 display:none
   * 切回来时，浏览器要为一个已有上万个布局对象的子树做首次 Layout（trace 里
   * 单次 1.84s）。现在第一片很小，剩下的在空闲时补，滚动条先由估算高度撑住。
   */
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    destroyBuild()

    if (!progressive) {
      el.innerHTML = html
      el.style.removeProperty('min-height')
      return hydrateFull(el)
    }

    const chunks = planDocChunks(html, el.ownerDocument)
    if (!chunks.length) return

    const build: DocBuild = {
      html,
      el,
      chunks,
      next: 0,
      finished: false,
      cleanups: [],
    }
    buildRef.current = build
    el.replaceChildren()
    // 估算总高只负责「分片加载期间滚动条别从整篇缩成一小截」；挂完就撤掉
    el.style.minHeight = `${totalEstimatedHeight(chunks)}px`
    mountNextChunk(build)
    if (build.next >= chunks.length) finishBuild(build)
    else if (active) notifyDocContent(el)

    return () => {
      destroyBuild()
    }
    // active 不进依赖：切页签不能重建正文，只影响下面那个补片 effect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, progressive])

  /**
   * 当前页签可见时才补剩余分片。
   *
   * 不在 display:none 时继续往 DOM 里加东西：加了也没有布局，等切回来时
   * 又变成一次全量排版，等于白做。
   */
  useLayoutEffect(() => {
    const build = buildRef.current
    const el = ref.current
    if (!progressive || !active || !build || !el) return
    if (build.finished || build.next >= build.chunks.length) {
      finishBuild(build)
      notifyDocContent(el)
      return
    }

    notifyDocContent(el)
    let cancelled = false
    let cancel: (() => void) | null = null
    const schedule = () => {
      if (cancelled || buildRef.current !== build) return
      const run = () => {
        if (cancelled || buildRef.current !== build) return
        mountNextChunk(build)
        if (build.next >= build.chunks.length) {
          finishBuild(build)
          return
        }
        schedule()
      }
      const ric = (
        window as unknown as {
          requestIdleCallback?: (cb: () => void, opts: { timeout: number }) => number
          cancelIdleCallback?: (id: number) => void
        }
      )
      if (ric.requestIdleCallback) {
        const id = ric.requestIdleCallback(run, { timeout: 250 })
        cancel = () => ric.cancelIdleCallback?.(id)
      } else {
        const id = window.setTimeout(run, 16)
        cancel = () => window.clearTimeout(id)
      }
    }
    schedule()
    return () => {
      cancelled = true
      cancel?.()
      cancel = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, html, progressive])

  /**
   * ② 注解路径：正文没变，只把变了的那几处补上去（新增/改样式/改文案/删除/挪位置）。
   */
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !hydratedRef.current) return
    const next = annotations ?? []
    // 预览会话先收尾：正文不再重建，预览期临时包出来的 span 与写进内联样式的预览值
    // 会留在文档里，必须先还原，再让补丁写进「保存后的真实样式」。
    endAnnotationPreview()
    patchExtras(el, appliedRef.current, next, annotationSource)
    // 补丁在正文里插了新的包裹 span：区间重绑一遍，新元素才带得上源文索引
    if (annotationSource) bindSurface(el, annotationSource)
    appliedRef.current = next
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annoKey])

  /**
   * ③ 学习集变化：只重标 `moji:learn` 链接的已创建/未创建外观，正文一个字都不动。
   */
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    markLearnLinks(el, knownFrom(learnSig))
  }, [learnSig])

  /**
   * ④ 就地图片：文档旁边（相对路径，或数据树内的 file:///）的 <img> 读字节贴成 data URL
   * （见 lib/docImages 的说明——生产 CSP 不放行 file:，这是「文档资源加载不出来」的修复）。
   * 分片挂载时已经各自 hydrate 过；这里保留一次整根扫描，处理 resolver 身份变化与
   * 已挂分片里的遗漏。函数按元素记进度，重复调用是幂等空转。
   */
  useEffect(() => {
    const el = ref.current
    if (!el || !resolveLocalImage) return
    return hydrateDocImages(el, resolveLocalImage)
  }, [html, resolveLocalImage])

  return (
    <div
      ref={ref}
      data-node-id={nodeId}
      /*
       * 作用域类：文档里的 Tailwind 工具类只在这棵子树里生效（见 lib/docTailwind）。
       * 它跟着每一个渲染正文的地方走，因此对话气泡里引用的组件样式也一并对上。
       */
      className={className ? className + ' ' + DOC_TW_CLASS : DOC_TW_CLASS}
      onClick={(e) => {
        /*
         * 锚点链接（`[文字](#某标题)`）：滚到正文里对应的标题。
         *
         * 为什么不靠浏览器默认行为：marked 不给标题生成 id，正文 DOM 又会被注解层
         * 整体重写，写在标题上的 id 活不长。这里拿 href 现场和每个标题的 slug 比对
         * （见 lib/outline 的 headingSlug），对上了就平滑滚过去；标题里手写了
         * `id="…"` 的先按 id 找，写得动的都认。
         */
        const anchorEl = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null
        if (anchorEl) {
          e.preventDefault()
          jumpToAnchor(ref.current, decodeAnchorHref(anchorEl.getAttribute('href') ?? ''))
          return
        }
        // 四类链接都阻止默认（自定义协议本身无意义），命中哪个执行哪个：
        // unyra:learn 建/跳下级节点、unyra:nodes 开节点页签、unyra:super 跳某份超级文档、unyra:video 开视频
        if (tryVideoLinkFromEvent(e) || trySuperLinkFromEvent(e) || tryLearnLinkFromEvent(e) || tryNodeLinkFromEvent(e)) {
          e.preventDefault()
          return
        }
        /*
         * 指向另一份 markdown 的相对链接（`[docs/README.md](docs/README.md)`）：
         * 拦下来转成「打开对应的标签页」，内/外部文件的分工见 useLinkHandlers。
         */
        const pathAnchor = e.target instanceof Element ? e.target.closest('a[href]') : null
        if (pathAnchor && markdownPathFromHref(pathAnchor.getAttribute('href'))) {
          e.preventDefault()
          tryMarkdownPathFromEvent(e)
          return
        }
        /*
         * 外链（http/https/mailto）：按用户规范，优先在应用内通过浏览器页签打开；
         * 仅特殊协议（如 mailto:）或未注册处理器时交给外部系统浏览器。
         */
        const target = e.target instanceof Element ? e.target.closest('a[href]') : null
        const href = target?.getAttribute('href') ?? ''
        if (href && isExternalHref(href)) {
          e.preventDefault()
          openWebLink(href)
        }
      }}
    />
  )
}, areMarkdownPropsEqual)

export default MarkdownView

/**
 * 「该词条是否已有节点」的判定函数：从签名还原集合，effect 只依赖签名这单一来源
 */
function knownFrom(learnSig: string): (term: string) => boolean {
  const known = learnSig ? new Set(learnSig.split('\u0001')) : null
  return (term) => (known ? known.has(normalizeKey(term)) : false)
}

/** href 的 `#` 后面那一段；写没写百分号编码都认 */
function decodeAnchorHref(raw: string): string {
  const value = raw.replace(/^#/, '')
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** 目标标题落点离容器顶的间距：与大纲跳转（useDocView 的 JUMP_GAP）同一个数 */
const ANCHOR_GAP = 16

/** 离目标标题最近的纵向滚动容器：锚点要滚的是它（正文自己不滚，滚的是外层那一格） */
function scrollParentOf(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement
  while (node) {
    const oy = getComputedStyle(node).overflowY
    if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight) return node
    node = node.parentElement
  }
  return null
}

/**
 * 滚到正文里 slug（或手写 id）对得上的那个标题，到位后把标题高亮一下——
 * 与标题大纲的跳转（useDocView 的 jumpTo）同一套手感：缓动滚动 + flashHeading。
 * 先按 id 找（作者手写 `<h2 id="…">` 的场合），找不到再按标题文字的 slug 比对；
 * 都没有就安静作罢——一个写错的锚点不值得打断阅读。
 */
function jumpToAnchor(container: HTMLElement | null, id: string): void {
  if (!container || !id) return
  let target: HTMLElement | null = null
  try {
    target = container.querySelector<HTMLElement>('#' + CSS.escape(id))
  } catch {
    target = null
  }
  if (!target) {
    for (const head of headingsOf(container)) {
      if (headingSlug(head.textContent ?? '') === id.toLowerCase()) {
        target = head
        break
      }
    }
  }
  if (!target) return
  const box = scrollParentOf(target)
  if (!box) {
    // 没有可滚的祖先（预览直接铺在页面上）：退回浏览器自带的平滑滚动
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    flashHeading(target)
    return
  }
  smoothScrollTo(
    box,
    () => (target ? headingJumpTarget(box, target, ANCHOR_GAP) : box.scrollTop),
    () => flashHeading(target),
  )
}
