/**
 * 思维导图节点自定义颜色的领域层定义：调色板 + 色名合法性。
 *
 * 数据归一化（`learn/store/normalize`）与渲染都必须认同一套色名，因此色值表放在领域层，
 * 组件只负责画。这里不依赖 React / 旧分池。
 */

export interface TintSwatch {
  name: string
  label: string
  light: string
  dark: string
}

export const TINT_PALETTE: TintSwatch[] = [
  { name: 'default', label: '默认（随分支）', light: '#a8432f', dark: '#d4745c' },
  { name: '竹青', label: '竹青', light: '#059669', dark: '#34d399' },
  { name: '黛蓝', label: '黛蓝', light: '#2563eb', dark: '#60a5fa' },
  { name: '琥珀', label: '琥珀', light: '#d97706', dark: '#fbbf24' },
  { name: '紫棠', label: '紫棠', light: '#9333ea', dark: '#c084fc' },
  { name: '丹砂', label: '丹砂', light: '#e11d48', dark: '#fb7185' },
  { name: '松石', label: '松石', light: '#0d9488', dark: '#2dd4bf' },
  { name: '墨灰', label: '墨灰', light: '#6e665b', dark: '#a8a29e' },
]

const TINT_NAMES = new Set(TINT_PALETTE.map((t) => t.name))

export function normalizeTint(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.trim()
  if (!name || name === 'default' || !TINT_NAMES.has(name)) return null
  return name
}

export function tintColor(name: string | undefined, dark: boolean): string | null {
  if (!name) return null
  const found = TINT_PALETTE.find((t) => t.name === name)
  if (!found || found.name === 'default') return null
  return dark ? found.dark : found.light
}

export function tintSwatch(name: string | undefined): TintSwatch | null {
  if (!name) return null
  return TINT_PALETTE.find((t) => t.name === name) ?? null
}
