// @ts-nocheck
/** 迁移层私有大纲归一：只服务旧文件解析，不依赖运行时 V4 模块。 */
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
