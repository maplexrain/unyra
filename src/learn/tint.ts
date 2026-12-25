/**
 * Domain-layer definition for custom mind-map node colors: palette plus color-name
 * validity.
 *
 * Data normalization (`learn/store/normalize`) and rendering must agree on one set of
 * color names, so the value table lives in the domain layer; components only draw. This
 * layer does not depend on React or the old pooling.
 */

export interface TintSwatch {
  name: string
  label: string
  light: string
  dark: string
}

export const TINT_PALETTE: TintSwatch[] = [
  { name: 'default', label: 'Default (follows branch)', light: '#a8432f', dark: '#d4745c' },
  { name: 'bamboo', label: 'Bamboo green', light: '#059669', dark: '#34d399' },
  { name: 'indigo', label: 'Indigo blue', light: '#2563eb', dark: '#60a5fa' },
  { name: 'amber', label: 'Amber', light: '#d97706', dark: '#fbbf24' },
  { name: 'plum', label: 'Plum', light: '#9333ea', dark: '#c084fc' },
  { name: 'cinnabar', label: 'Cinnabar', light: '#e11d48', dark: '#fb7185' },
  { name: 'teal', label: 'Turquoise', light: '#0d9488', dark: '#2dd4bf' },
  { name: 'charcoal', label: 'Ink gray', light: '#6e665b', dark: '#a8a29e' },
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
