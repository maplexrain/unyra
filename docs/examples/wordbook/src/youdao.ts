/**
 * 有道词条 JSON → 中文释义。单独成文件：不 import 任何宿主 API，测试可以直接调。
 */
export interface LookupResult {
  meaning: string
  phonetic?: string
  example?: string
}

interface YoudaoTr {
  l?: { i?: unknown }
}

/** 有道的释义层级不固定：`{tr:[{l:{i}}]}` 与 `{l:{i}}` 两种都出现过 */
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

/** 有道的 `l.i` 有时是字符串、有时是字符串数组（数组里每一项都是一条完整释义） */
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
        // 名词 / 动词两行足够；再长卡片也放不下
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
