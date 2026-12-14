/**
 * 节点链接：把文档里出现的概念替换成可点击的链接，指回它的知识节点。
 *
 * 链接语法沿用 Markdown 链接，href 用自定义协议：
 * - `unyra:nodes/<nodeId>`：打开这个节点对应的页签（文档节点开教学文档，笔记节点开笔记……）
 * - `unyra:learn`：点击即「跳转已有节点，或创建该概念的下级节点并生成」，见下方交互大纲协议
 * 阅读态（节点笔记 / 超级导师回复）由 marked 渲染成 <a>，点击拦截后处理。
 */

export const NODE_LINK_SCHEME = 'unyra:nodes/'

/**
 * 交互大纲协议：`[概念名](unyra:learn "一句话说明")`，可选 `at` 宿主参数：
 * `[概念名](unyra:learn?at=宿主文档标题 "一句话说明")`。
 *
 * 用户选中词条「学习」是由用户驱动的；这个协议把主导权交给 AI——AI 在目标笔记里
 * 写一份大纲，每个概念都是一条这样的链接，用户点一下即「创建（或跳转）该概念的落地节点」，
 * 于是可以顺着 AI 排好的路径一路学下去，而不必自己在正文里找名词。
 *
 * `at` 指明这条概念该挂在**谁的计划文档**下（那篇文档的标题）。落点三级：
 * 写了 at 就挂 at；没写 at 时先看**上一层路线有没有用 learn 入口声明过这个词**，
 * 声明过就挂回那篇路线（见 workspace/learnConceptAlign 的 resolveDeclaredHost）；
 * 都没命中才挂点击时正打开的那份文档（见 useConceptActions 的 openConcept）。
 *
 * 复用 Markdown 链接的语法与渲染管线（marked 解析、DOMPurify 放行 unyra: / moji: 协议），
 * 链接的 title 作为该节点的初始描述（AI 借此交代「它为什么在这里」）。
 */
export const LEARN_LINK_SCHEME = 'unyra:learn'

export function isLearnHref(href: string | null | undefined): boolean {
  if (!href) return false
  const h = href.trim().toLowerCase()
  return (
    h === 'unyra:learn' ||
    h.startsWith('unyra:learn?') ||
    h === 'moji:learn' ||
    h.startsWith('moji:learn?')
  )
}

/** 生成一条「点击学习」链接；hint 会写进 title 作为新节点的初始描述 */
export function learnLinkMarkdown(title: string, hint?: string): string {
  const h = hint?.trim()
  return h ? `[${title}](${LEARN_LINK_SCHEME} "${h}")` : `[${title}](${LEARN_LINK_SCHEME})`
}

/** 「点击学习」的处理注册表：由学习工作区注入「创建/跳转落地节点」的实现（at = 宿主标题，可空） */
let learnHandler: ((term: string, hint: string, at?: string) => void) | null = null
export function setLearnLinkHandler(fn: ((term: string, hint: string, at?: string) => void) | null): void {
  learnHandler = fn
}
export function handleLearnLink(term: string, hint: string, at?: string): void {
  learnHandler?.(term, hint, at)
}

/**
 * 渲染期的状态标注：`unyra:learn` 链接分「已创建」与「未创建」两种。
 *
 * 未创建：点击会新建下级节点；已创建：该概念在本目标里已有节点，点击只是跳过去。
 * 两者行为不同，外观必须能区分，否则学习者不知道哪些已经开过头。
 * 判定依赖 store，故不在 renderNote（纯函数）里做，而在 DOM 提交后标注类名，
 * 与注解、函数图像同一套做法。旧 `moji:learn` 仍按同一套标注，历史文档不会掉样式。
 */
export const LEARN_NEW_CLASS = 'moji-learn-new'
export const LEARN_KNOWN_CLASS = 'moji-learn-known'

/** 给 root 下所有 unyra:learn（含旧 moji:learn）链接标注 created/not-created；isKnown 返回该词是否已有节点 */
export function markLearnLinks(root: HTMLElement, isKnown: (term: string) => boolean): number {
  const links = root.querySelectorAll('a[href]')
  let marked = 0
  for (const el of links) {
    if (!(el instanceof Element) || !isLearnHref(el.getAttribute('href'))) continue
    const term = learnTermOf(el)
    if (!term) continue
    const known = isKnown(term)
    el.classList.toggle(LEARN_KNOWN_CLASS, known)
    el.classList.toggle(LEARN_NEW_CLASS, !known)
    el.setAttribute('data-learn-state', known ? 'known' : 'new')
    marked++
  }
  return marked
}

/** 链接文字即概念名（去掉渲染用的后缀标记文本；标记由 CSS 生成，不在 textContent 里） */
export function learnTermOf(el: Element): string {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/** 正文里一条「点击学习」入口；count 是同一概念在同一宿主下的出现次数 */
export interface LearnLinkEntry {
  term: string
  /** 链接 title：新建概念文档时的初始描述 */
  hint: string
  /** 链接 ?at= 指定的宿主文档标题；空串表示挂当前文档 */
  at: string
  count: number
}

/** Markdown 链接标签里常见的行内标记，列表按纯文本展示 */
function plainLearnLabel(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\\([\\[\]()])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 从 learn href 的查询串取 at（宿主文档标题） */
function learnAtFromHref(href: string): string {
  const h = href.trim()
  const lower = h.toLowerCase()
  const scheme = lower.startsWith('unyra:learn') ? 'unyra:learn' : 'moji:learn'
  if (!lower.startsWith(scheme)) return ''
  const rest = h.slice(scheme.length)
  if (!rest.startsWith('?')) return ''
  return (new URLSearchParams(rest.slice(1)).get('at') ?? '').trim()
}

/** `[概念](unyra:learn "说明")`；兼容旧 moji:learn，title 支持双引号/单引号/括号 */
const LEARN_LINK_RE =
  /(?<!!)\[([^\]\n]+)\]\(\s*((?:unyra|moji):learn(?:[?#][^\s)]*)?)\s*(?:"([^"]*)"|'([^']*)'|\(([^)]*)\))?\s*\)/gi

/** 同一行里的行内代码区间：代码示例里的 learn 链接不算概念 */
function inlineCodeRanges(line: string): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = []
  const re = /(`+)([\s\S]*?)\1/g
  for (let m = re.exec(line); m; m = re.exec(line)) {
    ranges.push({ from: m.index, to: m.index + m[0].length })
  }
  return ranges
}

/**
 * 统计 Markdown 正文里的「点击学习」链接，按首次出现顺序去重。
 *
 * 跳过围栏代码块与行内代码：AI 常在示例里写协议本身，那些不是给用户点的概念。
 * 同一概念在同一宿主下重复出现时只留一条，count 记录次数。
 */
export function learnLinksInMarkdown(source: string): LearnLinkEntry[] {
  const out: LearnLinkEntry[] = []
  const byKey = new Map<string, LearnLinkEntry>()
  let fence: { char: string; len: number } | null = null

  for (const line of source.split(/\r?\n/)) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fenceMatch) {
      const char = fenceMatch[1][0]
      const len = fenceMatch[1].length
      if (!fence) {
        fence = { char, len }
      } else if (fence.char === char && len >= fence.len && !fenceMatch[2].trim()) {
        fence = null
      }
      continue
    }
    if (fence) continue

    const codeRanges = inlineCodeRanges(line)
    LEARN_LINK_RE.lastIndex = 0
    for (let m = LEARN_LINK_RE.exec(line); m; m = LEARN_LINK_RE.exec(line)) {
      const from = m.index
      const to = from + m[0].length
      if (codeRanges.some((r) => from < r.to && to > r.from)) continue
      const href = m[2]
      if (!isLearnHref(href)) continue
      const term = plainLearnLabel(m[1])
      if (!term) continue
      const hint = (m[3] ?? m[4] ?? m[5] ?? '').trim()
      const at = learnAtFromHref(href)
      const key = `${term.replace(/\s+/g, '').toLowerCase()}\u0000${at.replace(/\s+/g, '').toLowerCase()}`
      const existing = byKey.get(key)
      if (existing) {
        existing.count += 1
        if (!existing.hint && hint) existing.hint = hint
        continue
      }
      const entry: LearnLinkEntry = { term, hint, at, count: 1 }
      byKey.set(key, entry)
      out.push(entry)
    }
  }
  return out
}

/**
 * 从一次点击里解析「点击学习」链接并触发；返回是否命中。
 * 词名取链接文字，说明取 title 属性（没有则为空串），at 取 href 查询串（宿主标题，可空）。
 */
export function tryLearnLinkFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href^="unyra:learn"], a[href^="moji:learn"]')
  if (!anchor) return false
  const href = anchor.getAttribute('href')
  if (!isLearnHref(href)) return false
  const term = learnTermOf(anchor)
  if (!term) return false
  // at：URLSearchParams 顺带解码 %XX（AI 被要求对空格等字符编码；中文裸写也能透传）
  let at = ''
  const scheme = href?.startsWith('unyra:learn') ? 'unyra:learn' : 'moji:learn'
  if (href && href.length > scheme.length && href[scheme.length] === '?') {
    at = new URLSearchParams(href.slice(scheme.length + 1)).get('at')?.trim() ?? ''
  }
  handleLearnLink(term, (anchor.getAttribute('title') ?? '').trim(), at || undefined)
  return true
}

/** 节点链接的可选落点：行号 / 行区间 / 要选中的文字（`#` 后面那一段） */
export interface NodeJump {
  line?: number
  endLine?: number
  select?: string
}

/**
 * 解析 `#` 后面那一段跳转说明：`#L12`、`#L12-L20`、`#L12@选中的文字`、
 * 以及 `#L12-L20@选中的文字`。`L` 可省（`#12` 也认），文字里可以带空格（要 URL 编码）。
 * 节点链接打开页签之后，用这段说明滚到对应行并选中原文。
 */
export function parseNodeJump(raw: string | null | undefined): NodeJump | null {
  if (!raw) return null
  const body = raw.replace(/^#/, '').trim()
  if (!body) return null
  const [rangePart, ...rest] = body.split('@')
  const select = rest.join('@').trim()
  const m = rangePart.trim().match(/^L?(\d+)(?:\s*-\s*L?(\d+))?$/i)
  const jump: NodeJump = {}
  if (m) {
    jump.line = Number(m[1])
    if (m[2]) jump.endLine = Number(m[2])
  }
  if (select) jump.select = decodePart(select)
  return jump.line || jump.select ? jump : null
}

/**
 * 解析节点链接：`unyra:nodes/<nodeId>`，尾巴上可选一段跳转说明
 * （`#L12` / `#L12-L20` / `@选中的文字`）。解析不出来返回 null。
 */
export function parseNodeHref(href: string | null | undefined): ({ nodeId: string } & NodeJump) | null {
  if (!href) return null
  const h = href.trim()
  if (!h.toLowerCase().startsWith(NODE_LINK_SCHEME)) return null

  const raw = h.slice(NODE_LINK_SCHEME.length)
  // 片段在 `#` 之后：先摘下来，剩下的才是节点 id
  const hashAt = raw.indexOf('#')
  const jump = hashAt >= 0 ? parseNodeJump(raw.slice(hashAt)) : null
  const idPart = (hashAt >= 0 ? raw.slice(0, hashAt) : raw).replace(/^\/+/, '').trim()
  if (!idPart) return null
  return { nodeId: decodePart(idPart), ...(jump ?? {}) }
}

export function nodeLinkHref(nodeId: string): string {
  return `${NODE_LINK_SCHEME}${nodeId}`
}

export function nodeIdFromHref(href: string | null | undefined): string | null {
  return parseNodeHref(href)?.nodeId ?? null
}

/** 生成本文中的节点链接 Markdown */
export function nodeLinkMarkdown(title: string, nodeId: string): string {
  return `[${title}](${nodeLinkHref(nodeId)})`
}

/**
 * 节点链接的点击回调注册表（模块级）。
 * 编辑器层与渲染层都通过它跳转，反馈因此与学习领域解耦。
 */
let handler: ((target: { nodeId: string } & NodeJump) => void) | null = null
export function setNodeLinkHandler(fn: ((target: { nodeId: string } & NodeJump) => void) | null): void {
  handler = fn
}
export function handleNodeLink(target: { nodeId: string } & NodeJump): void {
  handler?.(target)
}

/** 从一次点击事件里解析节点链接并触发跳转；返回是否命中 */
export function tryNodeLinkFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href^="unyra:nodes/"]')
  if (!anchor) return false
  const parsed = parseNodeHref(anchor.getAttribute('href'))
  if (!parsed) return false
  handleNodeLink(parsed)
  return true
}

/* ---------- 相对路径的 markdown 文件链接 ---------- */

/**
 * 指向磁盘上另一份 markdown 的普通相对链接：`[docs/README.md](docs/README.md)`。
 *
 * 外部文件（拖进来的 md）互相引用时写的就是这种链接——repo 的 README 尤其如此。
 * 默认行为下 Electron 会把它当成页面导航（然后被主进程拦下，什么也不发生），
 * 所以在渲染层拦下来，转成「打开对应的标签页」：当前文档是外部文件就相对它解析路径，
 * 开一个本地文件页签；内部文档里则按路径的文件名匹配同名笔记。
 *
 * 只认 `.md` 后缀（用户定的）：图片、html、其它资源不在此列，各走各的路。
 */
let mdPathHandler: ((path: string) => void) | null = null
export function setMarkdownPathHandler(fn: ((path: string) => void) | null): void {
  mdPathHandler = fn
}
export function handleMarkdownPath(path: string): void {
  mdPathHandler?.(path)
}

/** 链接的 href 是不是「指向一份 markdown 文件的相对链接」；`#片段` 允许带在尾巴上 */
export function markdownPathFromHref(href: string | null | undefined): string | null {
  if (!href) return null
  const h = href.trim()
  if (!h || h.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('//')) return null
  // 去掉 `#片段`：锚点说明跟着文件走不了（另一份文档的标题对不上这一份），先只管开文件
  const path = (h.split('#')[0] ?? '').trim()
  if (!path || !path.toLowerCase().endsWith('.md')) return null
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** 从一次点击事件里解析 markdown 路径链接并触发；返回是否命中 */
export function tryMarkdownPathFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href]')
  if (!anchor) return false
  const path = markdownPathFromHref(anchor.getAttribute('href'))
  if (!path) return false
  handleMarkdownPath(path)
  return true
}


/* ---------- 超级文档跳转 ---------- */

/**
 * 超级文档链接：`[文字](unyra:super/文档名)` 或 `[文字](unyra:super/<nodeId>/文档名)`；
 * 旧 `moji:super/...` 仍可解析，历史文档不受影响。
 *
 * 一份超级文档要指给用户看「本节点的另一份实验/工具」，靠 ui.superdoc（那是 agent 的
 * api）不行——点击发生在文档里。省略 nodeId 即「当前这份超级文档所在的节点」，
 * 这是常用档：实验说明里写 `[对照组实验](moji:super/对照%E7%BB%84)`，点一下就翻过去；
 * 跨节点时写 nodeId：`[那边的演示](moji:super/3f2a…/演示)`（id 从 api.node.list 拿）。
 * 文档名会 encodeURIComponent（名字里的空格、斜杠都会破坏 markdown 链接）。
 * 渲染在超级文档的沙箱 iframe 里时，点击由 BRIDGE 拦截后转回宿主处理（同一套解析）。
 */
export const SUPER_LINK_SCHEME = 'unyra:super/'

export function superLinkHref(name: string, nodeId?: string | null): string {
  return SUPER_LINK_SCHEME + (nodeId ? encodeURIComponent(nodeId) + '/' : '') + encodeURIComponent(name)
}

export function superLinkMarkdown(title: string, name: string, nodeId?: string | null): string {
  return `[${title}](${superLinkHref(name, nodeId)})`
}

/** href 的一段解码；不是合法的百分号编码就原样返回（手写的中文链接没编码也能用） */
function decodePart(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** 解析超级文档链接；解析不出来返回 null（交给后面的处理器或浏览器默认行为） */
export function parseSuperHref(href: string | null | undefined): { nodeId: string | null; name: string } | null {
  if (!href) return null
  const h = href.trim()
  const lower = h.toLowerCase()
  let prefixLen = 0
  if (lower.startsWith('unyra:super/')) prefixLen = 'unyra:super/'.length
  else if (lower.startsWith('moji:super/')) prefixLen = 'moji:super/'.length
  else return null

  const rest = h.slice(prefixLen)
  const slash = rest.indexOf('/')
  if (slash < 0) return { nodeId: null, name: decodePart(rest).trim() }
  return {
    nodeId: decodePart(rest.slice(0, slash)).trim() || null,
    name: decodePart(rest.slice(slash + 1)).trim(),
  }
}

/** 超级文档链接的点击回调注册表（模块级）；nodeId 为 null 表示「当前这份超级文档所在的节点」 */
let superHandler: ((target: { nodeId: string | null; name: string }) => void) | null = null
export function setSuperLinkHandler(fn: ((target: { nodeId: string | null; name: string }) => void) | null): void {
  superHandler = fn
}
export function handleSuperLink(target: { nodeId: string | null; name: string }): void {
  superHandler?.(target)
}

/** 从一次点击事件里解析超级文档链接并触发；返回是否命中 */
export function trySuperLinkFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href^="unyra:super"], a[href^="moji:super"]')
  if (!anchor) return false
  const parsed = parseSuperHref(anchor.getAttribute('href'))
  if (!parsed) return false
  handleSuperLink(parsed)
  return true
}

/** 匹配 markdown 链接（非图片），用于在文本中定位节点链接 */
export const MARKDOWN_LINK_RE = /(?<!!)\[([^\]\n]*)\]\(([^)\s]*)\)/g

/* ---------- 「了解」注解 ---------- */
/*
 * 注解**不写进 Markdown 源文**：它存在节点数据的 annotations 里，
 * 渲染完成后再在 DOM 上把术语包成虚线样式（见 MarkdownView）。
 * 早期版本往源文插入 `[词](moji:anno/…)` 链接，一旦被注解的词位于
 * 粗体/斜体内部，插入的 `[` 会顶开强调定界符，使 `**` 退化成字面量。
 */

/**
 * 只读文档里选中的词条 → 在 Markdown 源文中把它的首次出现替换成节点链接。
 * 跳过代码块、行内代码与已有链接，避免破坏既有结构。
 * 找不到可替换位置时返回原源文。
 */
export function replaceTermWithLink(source: string, term: string, nodeId: string): string {
  const needle = term.trim()
  if (!needle) return source

  const blocked: Array<{ from: number; to: number }> = []
  const fence = /```[\s\S]*?```|~~~[\s\S]*?~~~/g
  for (let m = fence.exec(source); m; m = fence.exec(source)) blocked.push({ from: m.index, to: m.index + m[0].length })
  const inlineCode = /`[^`\n]*`/g
  for (let m = inlineCode.exec(source); m; m = inlineCode.exec(source)) blocked.push({ from: m.index, to: m.index + m[0].length })
  MARKDOWN_LINK_RE.lastIndex = 0
  for (let m = MARKDOWN_LINK_RE.exec(source); m; m = MARKDOWN_LINK_RE.exec(source)) {
    blocked.push({ from: m.index, to: m.index + m[0].length })
  }
  const isBlocked = (from: number, to: number) => blocked.some((b) => from < b.to && to > b.from)

  let idx = source.indexOf(needle)
  while (idx >= 0) {
    if (!isBlocked(idx, idx + needle.length)) {
      return source.slice(0, idx) + nodeLinkMarkdown(needle, nodeId) + source.slice(idx + needle.length)
    }
    idx = source.indexOf(needle, idx + 1)
  }
  return source
}
