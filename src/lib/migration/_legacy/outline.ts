// @ts-nocheck
/** Private outline normalization for the migration layer: serves legacy file parsing only, no dependency on runtime V4 modules. */
export function normalizeOutline(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (!Array.isArray(r.children)) return null
  const intro = typeof r.intro === 'string' ? r.intro : ''
  const children: Array<{ key: string; title: string; summary: string }> = []
  for (const item of r.children) {
    if (!item || typeof item !== 'object') continue
    const e = item as Record<string, unknown>
    const title = typeof e.title === 'string' ? e.title.trim() : ''
    if (!title) continue
    const key = title.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
    if (children.some((c) => c.key === key)) continue
    children.push({ key, title, summary: typeof e.summary === 'string' ? e.summary : '' })
  }
  return {
    intro,
    children,
    ...(typeof r.guide === 'string' && r.guide.trim() ? { guide: r.guide.trim() } : {}),
    updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : 0,
  }
}
