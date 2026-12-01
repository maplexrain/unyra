/**
 * 文档内置围栏：所有 ` ```lang ` 语法的唯一注册表。
 *
 * 这里**不再有插件扩展点**。原来「Markdown 文档插件」那一类把围栏、正文规则与
 * DOM 水合捆在插件注册表里，结果是文档能力可被外部脚本注册、也可以被关掉。
 * 现在这些能力是应用内置的固定集合：
 * - 解析期：`renderDocumentFence(lang, source, info)` 同步产出 HTML；
 * - 挂载期：`hydrateDocumentFences(root)` 统一跑绘图、图表、视频、代码高亮与复制菜单。
 *
 * 兼容性：历史上写过的 ```plot / ```mermaid / ```videos / ```quote / ```aiqa /
 * ```pisc / ```component 语法全部保留，解析与渲染逐字沿用原来的实现。
 * `component` 围栏里的 `<Plot>` 等内置组件也复用同一批渲染器（见 componentBlock/fenceRenderers）。
 */
import { hydrateCodeBlocks } from './codeHighlight'
import { hydrateCodeRun } from './codeBlockMenu'
import { hydratePlots, plotBlock, PLOT_LANG } from './plot'
import { hydrateMermaid, mermaidBlock, MERMAID_LANG } from './mermaid'
import { hydrateVideos, videosBlock, VIDEOS_LANG } from './videosBlock'
import { hydrateQuotes, quoteBlock, QUOTE_LANG } from './quoteBlock'
import { hydrateAiqa, aiqaBlock, AIQA_LANG } from './aiqaBlock'
import { hydratePisc, piscBlock, PISC_LANG } from './pisc'
import { componentBlock } from './componentBlock'
import { COMPONENT_LANG } from './componentBlock/types'
import { escapeHtml, encodeAttr, type FenceRenderContext } from './fenceContext'

export interface DocumentFenceDef {
  /** 围栏语言标识，大小写不敏感 */
  lang: string
  /** 给人看的名字（设置页/组件目录/测试使用） */
  name: string
  /** 源码 → 占位 HTML，必须同步 */
  render(source: string, ctx: FenceRenderContext, info?: string): string
}

const RENDER_CTX: FenceRenderContext = { escape: escapeHtml, attr: encodeAttr }

/**
 * 围栏表**延迟构建**：plot 为了渲染内联公式会 import `markdown`，而 markdown 又
 * import 这里。若在模块求值期就读取各围栏的 LANG 常量，循环依赖会让其中一个还是
 * undefined（测试里先 import markdown 时就会踩到）。第一次真正渲染/查询时再建表，
 * 那时所有模块都已求值完毕。
 */
let fenceList: DocumentFenceDef[] | null = null
let fenceByLang: Map<string, DocumentFenceDef> | null = null

function fences(): DocumentFenceDef[] {
  if (!fenceList) {
    fenceList = [
      { lang: PLOT_LANG, name: '函数图像', render: (source, ctx) => plotBlock(source, ctx) },
      { lang: MERMAID_LANG, name: '图表', render: (source, ctx) => mermaidBlock(source, ctx) },
      { lang: VIDEOS_LANG, name: '视频选集链路', render: (source, ctx) => videosBlock(source, ctx) },
      { lang: QUOTE_LANG, name: '原文引用', render: (source, ctx) => quoteBlock(source, ctx) },
      { lang: AIQA_LANG, name: 'AI 问答考察', render: (source, ctx) => aiqaBlock(source, ctx) },
      { lang: PISC_LANG, name: '参数化可交互仿真卡片', render: (source, ctx, info) => piscBlock(source, ctx, info) },
      { lang: COMPONENT_LANG, name: '结构化教学排版组件', render: (source, ctx, info) => componentBlock(source, ctx, info) },
    ]
  }
  return fenceList
}

function byLang(): Map<string, DocumentFenceDef> {
  if (!fenceByLang) fenceByLang = new Map(fences().map((f) => [f.lang.toLowerCase(), f]))
  return fenceByLang
}

/** 全部内置围栏（按渲染派发顺序） */
export function documentFences(): readonly DocumentFenceDef[] {
  return fences()
}

/** 某个语言是否有内置围栏；未知语言交回 marked 的普通代码块 */
export function hasDocumentFence(lang: string): boolean {
  return byLang().has(lang.trim().toLowerCase())
}

/**
 * 用内置围栏渲染一段源码。异常在这里接住：一个写坏的块不该让整篇文档渲染失败，
 * 返回 null 时由 marked 退回普通代码块。
 */
export function renderDocumentFence(lang: string, source: string, info = ''): string | null {
  const def = byLang().get(lang.trim().toLowerCase())
  if (!def) return null
  try {
    const html = def.render(source, RENDER_CTX, info)
    return typeof html === 'string' ? html : null
  } catch (err) {
    console.warn(`内置围栏「${def.lang}」渲染失败`, err)
    return null
  }
}

/**
 * 文档挂载后的统一水合：绘图、图表、视频选集、原文引用、AIQA、PISC，
 * 最后给所有代码块补高亮与复制菜单。
 *
 * 返回的清理函数按注册顺序逆序执行，取消观察者与在途渲染。
 */
export function hydrateDocumentFences(root: HTMLElement): () => void {
  const cleanups: Array<() => void> = []
  const add = (fn: (() => void) | void) => {
    if (typeof fn === 'function') cleanups.push(fn)
  }

  add(hydratePlots(root))
  add(hydrateMermaid(root))
  add(hydrateVideos(root))
  add(hydrateQuotes(root))
  add(hydrateAiqa(root))
  add(hydratePisc(root))
  add(hydrateCodeBlocks(root))
  add(hydrateCodeRun(root))

  return () => {
    for (let i = cleanups.length - 1; i >= 0; i -= 1) {
      try {
        cleanups[i]!()
      } catch (err) {
        console.warn('[documentFences] cleanup failed', err)
      }
    }
  }
}
