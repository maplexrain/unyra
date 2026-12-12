/**
 * 画布的呈现常量与两个纯函数：节点色调类（toneOf / badgeOf）、目标项强调色、
 * 连线锚（EDGE_ANCHOR_Y / slotAnchorY）、以及「事件目标是不是文本输入位」。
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
  'outline',
  'doc',
  'note',
  'exam',
  'superdoc',
  'video',
  'project',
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

/** 小地图读色用：这个类型的色调变量名（canvas 不认 var()，要先解析成 rgb） */
export function toneVarOf(kind: NodeKind): string {
  return TONED_KINDS.has(kind) ? `--topo-${kind}` : '--color-seal'
}

/** 目标项圆点与它的连线只用这一个颜色：颜色在图上只承载一个含义「来自某条目标项」 */
export const SLOT_ACCENT = 'var(--color-seal, #a8432f)'

/** 连线从卡片**顶部往下多少**出线（固定值：线落在一条齐平的横带上） */
export const EDGE_ANCHOR_Y = 34

/** 某条目标项在卡片里的中心 y（连线的大纲那一端要对准这一行） */
export function slotAnchorY(index: number): number {
  return OUTLINE_HEAD + index * SLOT_ROW + SLOT_ROW / 2
}

/**
 * 事件目标是不是文本输入位（输入框 / 多行框 / 可编辑区）。
 * 画布把 Delete、Ctrl+Z 这类键接在容器上，不先认出「正在打字」，注释里按个退格就会删掉节点。
 */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true)
}
