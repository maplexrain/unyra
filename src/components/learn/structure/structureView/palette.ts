/**
 * 画布的呈现常量与两个纯函数：节点色调类（toneOf / badgeOf）、目标项强调色、
 * 连线锚（EDGE_ANCHOR_Y）、以及「事件目标是不是文本输入位」。
 *
 * 色板本身不在这里：每种节点只给一个 `--tone`，真正的颜色写在 styles/topology.css
 * （固有色 × 主题印章色的混合，深色族另有一组提亮值）。以前这里是十张写死的
 * Tailwind 色表，主题一换（比如樱花粉 / 清新绿）节点色就和界面各说各话。
 */

import type { NodeKind } from '../../../../learn/v4/types'
import { OUTLINE_HEAD, SLOT_ROW } from './cardMetrics'

/* ---------- 色板（七种节点 + 后加的几种） ---------- */

/** 已经在 topology.css 里给了专属 --tone 的类型；其余走 .topo-tone 兜底（印章色） */
const TONED_KINDS = new Set<NodeKind>([
  'doc',
  'exam',
  'superdoc',
  'video',
  'directory',
  'file',
  'web',
  'classroom',
  'group',
])

/**
 * 节点色调类：卡片根、徽章、节点列表项都挂它，颜色由 CSS 变量 `--tone` 决定。
 * 新节点类型没单独配色也不会崩——兜底是印章色，不必为了加一种 kind 去改这张表。
 */
export function toneOf(kind: NodeKind): string {
  return TONED_KINDS.has(kind) ? `topo-tone-${kind}` : 'topo-tone'
}

/** 徽章与色调同一个类：徽章自己读 `--tone` 上色（见 .topo-badge） */
export function badgeOf(kind: NodeKind): string {
  return toneOf(kind)
}

/* ---------- 类型派生色：类型字符 / 文件后缀 → 稳定色相 → 与主题印章色混合 ---------- */

/** 只取计算色调需要的字段，避免 palette 反向依赖整份 CardView */
export interface ToneSourceCard {
  kind: NodeKind
  title: string
  file?: { fileKind?: string; url?: string; viewer?: string }
}

/** 从文件名或地址里取后缀；查询串 / 锚点 / 目录路径都不算 */
export function fileExtensionOf(raw: string): string {
  const clean = raw.split(/[?#]/, 1)[0]
  const name = clean.split(/[\\/]/).pop() ?? ''
  const match = /\.([a-z0-9]{1,12})$/i.exec(name.trim())
  return match ? match[1].toLowerCase() : ''
}

/**
 * 色调的语义键：
 * - 文件节点优先用文件后缀（pdf / tex / docx…），让「同类文件」在图上同色；
 * - 没有后缀再退回 local / web；
 * - 其余节点用节点类型字符。
 */
export function toneKeyOf(card: ToneSourceCard): string {
  if (card.kind !== 'file') return card.kind
  const ext = fileExtensionOf(card.file?.url ?? '') || fileExtensionOf(card.title)
  if (ext) return `file.${ext}`
  return `file.${card.file?.fileKind === 'web' ? 'web' : 'local'}`
}

/** FNV-1a 32 位：同一串类型字符永远得到同一个色相，不随加载顺序变化 */
export function hashToneKey(key: string): number {
  let hash = 2166136261
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/**
 * 常见类型的色相**显式拉开**。
 *
 * 只用哈希会出现 pdf=319°、tex=324° 这种「算出来不同、眼睛看一样」的撞色。
 * 这里给常见后缀/节点类型固定色相，保证 PDF（红）与 LaTeX（蓝）这类一眼可分；
 * 未收录的新后缀再退回黄金角散列，仍然稳定且不会挤在一起。
 */
const NODE_HUES: Partial<Record<NodeKind, number>> = {
  doc: 218,
  exam: 38,
  superdoc: 278,
  video: 328,
  directory: 172,
  web: 262,
  classroom: 198,
  group: 92,
}

const FILE_HUES: Record<string, number> = {
  'file.pdf': 352,
  'file.tex': 188,
  'file.latex': 188,
  'file.doc': 248,
  'file.docx': 248,
  'file.md': 160,
  'file.markdown': 160,
  'file.txt': 218,
  'file.epub': 292,
  'file.mobi': 292,
  'file.azw3': 292,
  'file.ppt': 28,
  'file.pptx': 28,
  'file.xls': 135,
  'file.xlsx': 135,
  'file.csv': 135,
  'file.json': 55,
  'file.yaml': 55,
  'file.yml': 55,
  'file.toml': 55,
  'file.png': 325,
  'file.jpg': 325,
  'file.jpeg': 325,
  'file.svg': 325,
  'file.mp4': 280,
  'file.mov': 280,
  'file.mp3': 45,
  'file.wav': 45,
  'file.zip': 65,
  'file.local': 210,
  'file.web': 262,
}

/** 黄金角散列：未知后缀也能得到稳定、分布较开的色相 */
const GOLDEN_ANGLE = 137.508

export function toneHueOf(key: string): number {
  const known = FILE_HUES[key] ?? NODE_HUES[key as NodeKind]
  if (known !== undefined) return known
  return Math.round((hashToneKey(key) * GOLDEN_ANGLE) % 360)
}

/**
 * 类型色：oklch 固定明度/彩度，只让色相由类型字符决定；再按 72/28 与主题印章色
 * 混合。类型色占大头保证区分度，主题色仍参与，换肤时所有节点一起换调。
 */
export function toneCssOf(key: string): string {
  const hue = toneHueOf(key)
  return `color-mix(in oklab, oklch(0.62 0.16 ${hue}) 72%, var(--color-seal))`
}

export function toneStyleOf(card: ToneSourceCard): Record<'--tone', string> {
  return { '--tone': toneCssOf(toneKeyOf(card)) }
}

/** 文件卡徽章显示真实后缀（PDF / TEX / DOCX），试卷 / 课堂按第二后缀区分 */
export function fileTypeLabelOf(card: ToneSourceCard): string {
  if (card.kind !== 'file') return ''
  const viewer = card.file?.viewer
  if (viewer === 'exam') return 'EXAM'
  if (viewer === 'classroom') return 'LESSON'
  if (viewer === 'superdoc') return 'SUPERDOC'
  const source = card.file?.url ?? card.title
  if (/\.exam\.xml$/i.test(source)) return 'EXAM'
  if (/\.lesson\.xml$/i.test(source)) return 'LESSON'
  const ext = fileExtensionOf(source) || fileExtensionOf(card.title)
  if (ext) return ext.toUpperCase().slice(0, 6)
  return card.file?.fileKind === 'web' ? 'WEB' : 'FILE'
}

/** 目标项圆点与它的连线只用这一个颜色：颜色在图上只承载一个含义「来自某条目标项」 */
export const SLOT_ACCENT = 'var(--color-seal, #a8432f)'

/** 连线从卡片**顶部往下多少**出线（固定值：线落在一条齐平的横带上） */
export const EDGE_ANCHOR_Y = 34

/**
 * 归纳卡成员行的中心 y：列表顶部有 2px 内边距、行间有 1px gap
 * （见 styles/topology.css 的 .topo-group-list）。实测 dotY 优先，这里只做首帧兜底。
 */
export function groupAnchorY(index: number): number {
  return OUTLINE_HEAD + 2 + index * (SLOT_ROW + 1) + SLOT_ROW / 2
}

/**
 * 事件目标是不是文本输入位（输入框 / 多行框 / 可编辑区）。
 * 画布把 Delete、Ctrl+Z 这类键接在容器上，不先认出「正在打字」，注释里按个退格就会删掉节点。
 */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true)
}
