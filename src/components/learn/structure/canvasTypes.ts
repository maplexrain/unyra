/**
 * Shared types and constants for the structure canvas: the common conventions every split
 * module (pointer hook, camera hook, renderers) must recognize. Only cross-module shared
 * types (gesture, context menu, unified-channel receipt) and constants for
 * pointer/camera/edge coarse filtering live here; renderer-private constants (icon strokes,
 * thumbnail window size) travel with their renderer.
 */

import type { NodeKind } from '../../../learn/v4/types'

/** Receipt shape of the unified channel (isomorphic to NodeResult; rejection must carry a human-readable message) */
export type ChannelResult = { ok: true; note?: string } | { error: string }

/** Channel actions that touch disk (file rename) return a Promise; pure store actions still return synchronously. */
export type ChannelReply = ChannelResult | Promise<ChannelResult>

/**
 * Left floating node list (palette): top-level items grouped by entity class; the file group
 * expands to concrete carriers. Entity-first: dropping onto empty space creates a real empty
 * entity via the unified channel, and the card derives from the store the moment it lands.
 *
 * Docs / videos are now top-level items (docs first); the file group holds only real file
 * entries: dropping on the canvas first creates the corresponding file under the goal
 * `files/` (Markdown / TXT / Tex / Word / super-doc HTML / classroom XML / exam XML), then
 * attaches the node to that URL; super docs / classroom / exams land in the file viewer via
 * `data.viewer`.
 */
export type PalettePreset =
  | 'superdoc'
  | 'classroom'
  | 'exam'
  | 'openbook'
  | 'markdown'
  | 'txt'
  | 'tex'
  | 'word'

export interface PaletteTopItem {
  key: string
  label: string
  kind: NodeKind
  /** One line in the hover tip: what this node is for (pops on the right when the pointer passes the list item) */
  hint: string
  /** Has sub-items: the row itself still drags out a plain node; the arrow toggles open/close */
  expandable?: boolean
}

export interface PaletteFileItem {
  key: string
  label: string
  kind: NodeKind
  preset?: PalettePreset
  /** One line in the hover tip: what this file type is for */
  hint: string
}

export const PALETTE_TOP: PaletteTopItem[] = [
  {
    key: 'doc',
    label: '文档',
    kind: 'doc',
    hint: '写讲解、笔记、总结这类长文本。拖到画布上就新建一份空文档，Agent 的写作与讲解都落在这里，可以逐段标注。',
  },
  {
    key: 'file',
    label: '文件',
    kind: 'file',
    expandable: true,
    hint: '真实文件的节点：卡面直接对应磁盘上的那个文件，编辑即改盘。展开后可以挑具体承载（试卷 / 超级文档 / 课堂 / Markdown / TXT / Tex / Word）。',
  },
  {
    key: 'video',
    label: '视频',
    kind: 'video',
    hint: '放视频与时间轴笔记。导入本地视频后边看边记，笔记跟着时间点走，回头点笔记能跳回原处。',
  },
  {
    key: 'directory',
    label: '目录',
    kind: 'directory',
    hint: '给节点分组的目录卡。把同一主题的节点收在一处，图上按目录成片展开，节点多了也不散。',
  },
  {
    key: 'web',
    label: '网页',
    kind: 'web',
    hint: '挂一个网址。网页在页签里浏览，正文可以直接选中做标记与注解，不用把内容抄进本地文件。',
  },
  {
    key: 'group',
    label: '归纳节点',
    kind: 'group',
    hint: '把几个节点的共性收成一张卡：列出成员与要点，作为这一组的入口，成员仍然各自独立。',
  },
]

export const PALETTE_FILE_ITEMS: PaletteFileItem[] = [
  {
    key: 'exam',
    label: '试卷',
    kind: 'file',
    preset: 'exam',
    hint: '可作答、可判分的试卷（.exam.xml）。出题、开考、交卷、阅卷都对着同一份文件，题目与作答缓存分开存。',
  },
  {
    key: 'openbook',
    label: '开卷考试',
    kind: 'file',
    preset: 'openbook',
    hint: '开卷填空题试卷（.open.exam.xml）。答案必须来自学习资料原文；开考后资料中的答案会高亮，先点题中空再点原文即可填入，不黑屏、不检测切屏。',
  },
  {
    key: 'superdoc',
    label: '超级文档',
    kind: 'file',
    preset: 'superdoc',
    hint: '单文件交互讲义（HTML）。图表、动画、可点的演示都塞在一页里，打开就是成品，不依赖别的文件。',
  },
  {
    key: 'classroom',
    label: '课堂',
    kind: 'file',
    preset: 'classroom',
    hint: '分幕讲解的课堂（.lesson.xml）。一幕一屏，按讲解节奏演给你看，适合把一段推导拆成几步。',
  },
  {
    key: 'markdown',
    label: 'Markdown',
    kind: 'file',
    preset: 'markdown',
    hint: '最常用的文本文件（.md）。标题、列表、公式、代码都能写，编辑与预览随时切换。',
  },
  {
    key: 'txt',
    label: 'TXT',
    kind: 'file',
    preset: 'txt',
    hint: '纯文本（.txt）。只存字、不带格式，适合速记、剪贴与临时草稿。',
  },
  {
    key: 'tex',
    label: 'Tex',
    kind: 'file',
    preset: 'tex',
    hint: 'LaTeX 源码（.tex）。写数学排版，改源码的同时能看渲染结果，公式多的材料用它。',
  },
  {
    key: 'word',
    label: 'Word',
    kind: 'file',
    preset: 'word',
    hint: 'Word 文档（.docx）。导入后内嵌编辑，公式、图表与版式保留原样，适合要交出去的正式材料。',
  },
]

/** Kinds of nodes allowed to drag out of the list (sub-items in the file group normalize to these too) */
export const PALETTE: NodeKind[] = ['doc', 'exam', 'video', 'directory', 'file', 'web', 'group']

/** Grid background dot spacing (world px): converted by the camera on pan/zoom, see the canvas root's backgroundImage */
export const GRID_PX = 28

/** Double-click focus target and zoom: the node rests at 40% of screen height, horizontally centered, zoomed to 140% */
export const FOCUS_ZOOM = 1.4
export const FOCUS_VERTICAL = 0.4

/**
 * Expansion margin for edge coarse filtering (world px).
 *
 * Coarse filtering uses the union of the two endpoint card rectangles, while the actual route
 * is a bezier / polyline that may bulge outside the rectangle. This margin must cover that
 * arc: too small and lines appear to break off at the viewport edge on large graphs; too
 * large and filtering is wasted. 120 is enough for the current detour radius (see routeOf in
 * structureView).
 */
export const EDGE_CULL_PAD = 120

export type Gesture =
  | { mode: 'pan'; startX: number; startY: number; camX: number; camY: number }
  | {
      mode: 'node'
      id: string
      grabX: number
      grabY: number
      origX: number
      origY: number
      moved: boolean
      /** Pressed on the title: if not dragged, open it on release */
      openTitle: boolean
      /** Summary-card row: pressed on this row; release opens the real node it points to */
      openMember?: string
      /** Multi-select group drag: original positions of this batch when pressed (including the pressed card); absent for single-select drag */
      group?: Array<{ id: string; x: number; y: number }>
    }
  | { mode: 'link'; from: string; fromKind: NodeKind; moved?: boolean }
  | {
      mode: 'palette'
      kind: NodeKind
      /** Client coordinates at press: distinguish click toggle from drag (a few pixels of jitter is not a drag) */
      startX: number
      startY: number
      /** Preset for file-group sub-items: decides title / suffix hint / viewer, without changing the node kind */
      preset?: PalettePreset
      /** Whether the pointer left the list: releasing without leaving = put it back, no node created */
      leftList?: boolean
      /** Whether the pointer moved over the list: a stationary click toggles the group */
      moved?: boolean
      /** When clicking a top-level group row (not dragged), tap its expand button on release */
      groupToggle?: string
    }
  | { mode: 'marquee'; startX: number; startY: number }
  | null

/** Common stroke for tool-group icons: 24×24, stroke 2, rounded caps — the same stroke language as KindIcon */
export const ICON_STROKE = {
  width: 14,
  height: 14,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
} as const

/** Context menu: pops near the pointer, acting on a node */
export interface MenuState {
  /** Canvas container internal coordinates (not clientX/clientY: the menu is absolute inside the container) */
  x: number
  y: number
  /** Container internal size at menu open: used to keep the menu inside the container and compute remaining height */
  w?: number
  h?: number
  uuid: string
  mode: 'actions' | 'note' | 'rename' | 'projectPath' | 'fileEdit'
}
