/**
 * Youdao entry JSON → parsed meanings. Kept in its own file: it imports no host API, so tests can call it directly.
 */
export interface LookupResult {
  meaning: string
  phonetic?: string
  example?: string
}

interface YoudaoTr {
  l?: { i?: unknown }
}

/** Youdao's meaning nesting varies: both `{tr:[{l:{i}}]}` and `{l:{i}}` have been observed */
interface YoudaoTrsItem {
  tr?: YoudaoTr | YoudaoTr[]
  l?: { i?: unknown }
}

interface YoudaoWord {
  ukphone?: string
  usphone?: string
  trs?: YoudaoTrsItem[]
}

interface YoudaoEntry {
  ec?: { word?: YoudaoWord[] }
}

/** Youdao's `l.i` is sometimes a string, sometimes an array of strings (each item a full meaning entry) */
function textsOf(raw: unknown): string[] {
  if (typeof raw === 'string') return [raw]
  if (Array.isArray(raw)) return raw.flatMap(textsOf)
  if (raw && typeof raw === 'object') {
    const i = (raw as { i?: unknown }).i
    if (i !== undefined) return textsOf(i)
  }
  return []
}

export function parseYoudao(body: string): LookupResult | null {
  let data: YoudaoEntry
  try {
    data = JSON.parse(body) as YoudaoEntry
  } catch {
    return null
  }
  const word = data.ec?.word?.[0]
  if (!word) return null

  const lines: string[] = []
  for (const item of word.trs ?? []) {
    const group = item.tr ? (Array.isArray(item.tr) ? item.tr : [item.tr]) : [item]
    for (const tr of group) {
      for (const raw of textsOf(tr.l?.i)) {
        const line = raw.replace(/\s+/g, ' ').trim()
        if (!line || lines.includes(line)) continue
        lines.push(line)
        // Two lines (noun / verb) are enough; the card cannot hold more
        if (lines.length >= 2) break
      }
      if (lines.length >= 2) break
    }
    if (lines.length >= 2) break
  }
  if (!lines.length) return null

  const phone = (word.ukphone || word.usphone || '').replace(/^\/+|\/+$/g, '')
  return {
    meaning: lines.join('\n'),
    ...(phone ? { phonetic: `/${phone}/` } : {}),
  }
}
