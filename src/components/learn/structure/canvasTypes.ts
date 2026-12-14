/**
 * 结构画布的共享类型与常量：各拆分模块（指针 hook、镜头 hook、渲染件）都要认的公共口径。
 * 这里只放「跨模块共享」的类型（手势、右键菜单、统一通道回执）与指针/镜头/连线粗筛用的
 * 常量；渲染件自用的常量（图标笔画、缩略图窗口尺寸）跟着渲染件走。
 */

import type { NodeKind } from '../../../learn/v4/types'

/** 统一通道的回执形状（与 NodeResult 同构；拒绝必须带一句人话） */
export type ChannelResult = { ok: true; note?: string } | { error: string }

/** 需要碰磁盘的通道动作（文件改名）返回 Promise；纯 store 动作仍同步返回。 */
export type ChannelReply = ChannelResult | Promise<ChannelResult>

/**
 * 左侧悬浮节点列表（palette）：一级项按实体大类分组，文件组展开后给出具体承载。
 * 实体先行：拖到空白处就走统一通道建真实空实体，卡从落位那刻起就由 store 派生。
 *
 * 文档 / 视频已升为一级项（文档排第一）；文件组只放真实文件入口：拖到画布上会先在
 * 目标 `files/` 下创建对应文件（Markdown / TXT / Tex / Word / 超级文档 HTML / 课堂 XML /
 * 试卷 XML），再把节点接到那个 URL 上；超级文档 / 课堂 / 试卷通过 `data.viewer` 落到文件查看器。
 */
export type PalettePreset = 'superdoc' | 'classroom' | 'exam' | 'markdown' | 'txt' | 'tex' | 'word'

export interface PaletteTopItem {
  key: string
  label: string
  kind: NodeKind
  /** 悬停 tip 里的一句话：这个节点拿来干什么（鼠标经过列表项时在右侧弹出） */
  hint: string
  /** 带二级项：行本身仍可拖出普通节点，箭头负责开合 */
  expandable?: boolean
}

export interface PaletteFileItem {
  key: string
  label: string
  kind: NodeKind
  preset?: PalettePreset
  /** 悬停 tip 里的一句话：这种文件拿来干什么 */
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

/** 允许从列表拖出的节点种类（文件组里的二级项归一后也都落在这里） */
export const PALETTE: NodeKind[] = ['doc', 'exam', 'video', 'directory', 'file', 'web', 'group']

/** 网格背景的点距（世界坐标 px）：平移/缩放时按相机换算，见画布根的 backgroundImage */
export const GRID_PX = 28

/** 双击节点聚焦的落点与缩放：节点停在屏幕高的 40% 处、水平居中，放大到 140% */
export const FOCUS_ZOOM = 1.4
export const FOCUS_VERTICAL = 0.4

/**
 * 连线粗筛的外扩余量（世界坐标 px）。
 *
 * 粗筛用的是「两端卡片矩形的并集」，而实际走线是贝塞尔/折线，可能鼓到矩形外面去。
 * 这个余量要盖住那一段弧度：太小会在大图上看到线在视口边缘凭空断掉，太大就白裁。
 * 120 对现在的绕行半径（见 structureView 的 routeOf）是够的。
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
      /** 按下的是标题：没拖动的话松手就打开它 */
      openTitle: boolean
      /** 归纳卡的行：按下的是这一行，松手要打开它指向的真实节点 */
      openMember?: string
      /** 多选整组拖：这批卡按下时的原位置（含按下的这张）；单选拖没有它 */
      group?: Array<{ id: string; x: number; y: number }>
    }
  | { mode: 'link'; from: string; fromKind: NodeKind; moved?: boolean }
  | {
      mode: 'palette'
      kind: NodeKind
      /** 按下时的客户端坐标：区分单击开合与拖拽（几像素抖动不算拖） */
      startX: number
      startY: number
      /** 文件组二级项的预设：决定标题 / 后缀提示 / viewer，不改变节点种类 */
      preset?: PalettePreset
      /** 指针是否离开过列表：没离开过就松手 = 把它放回去了，不建节点 */
      leftList?: boolean
      /** 指针是否在列表上移动过：原地单击才开合分组 */
      moved?: boolean
      /** 点击一级分组行（没拖动）时，松手后点一下它的展开按钮 */
      groupToggle?: string
    }
  | { mode: 'marquee'; startX: number; startY: number }
  | null

/** 工具组图标的公共笔画：24×24、描边 2、圆角端点——与 KindIcon 同一套笔画语言 */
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

/** 右键菜单：贴指针弹出，作用在某个节点上 */
export interface MenuState {
  /** 画布容器内部坐标（不是 clientX/clientY：菜单是容器里的 absolute） */
  x: number
  y: number
  /** 弹菜单时容器的内部尺寸：用来把菜单收回容器、算还剩多少高度 */
  w?: number
  h?: number
  uuid: string
  mode: 'actions' | 'note' | 'rename' | 'projectPath' | 'fileEdit'
}
