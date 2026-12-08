/**
 * 「了解」追问入口的一份共享定义：
 * 文档的命令式浮层（src/lib/annotation/popup.ts）、PDF 的 React tip（PdfExplain）
 * 与网页 HUD（shared/webMarks.ts）用的是同一枚 SVG、同一个计数口径——
 * 追问条数 = thread 里 role==='user' 的轮次。
 */

/** 气泡主体（18×18 viewBox） */
export const FOLLOW_UP_PATH =
  'M4.8 3.8h8.4a2 2 0 0 1 2 2v5.2a2 2 0 0 1-2 2H8.2l-3.05 2.4a.4.4 0 0 1-.65-.32V13H4.8a2 2 0 0 1-2-2V5.8a2 2 0 0 1 2-2Z'

/** 气泡里的三个点：小尺寸下读作「对话」 */
export const FOLLOW_UP_DOTS: ReadonlyArray<readonly [number, number]> = [
  [6.1, 8.4],
  [9, 8.4],
  [11.9, 8.4],
]

/** 命令式 DOM 用：拼好的完整图标（气泡 + 三个点） */
export const FOLLOW_UP_ICON =
  `<path d="${FOLLOW_UP_PATH}"/>` +
  FOLLOW_UP_DOTS.map(
    ([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r=".95" fill="currentColor" stroke="none"/>`,
  ).join('')

/** 小尺寸图标统一用 fill=currentColor；气泡是描边，三个点用实心挖空 */
export const FOLLOW_UP_ICON_ATTRS =
  'viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" aria-hidden="true"'

/** 有追问记录时按钮后面备注的文案（i18n key：里面带 {0} 占位） */
export const FOLLOW_UP_COUNT_TEXT = '{0} 条追问'

/** 追问记录里的一轮（与 learn/types 的 AnnotationTurn 结构兼容，shared 不反向依赖 src） */
export interface FollowUpTurn {
  role: 'user' | 'assistant'
  content: string
  at: number
}

/** 数「追问」条数：只数用户问的，AI 的回答是配套的，不单独计数 */
export function countFollowUps(thread?: ReadonlyArray<{ role: 'user' | 'assistant' }>): number {
  if (!thread?.length) return 0
  return thread.reduce((n, turn) => n + (turn.role === 'user' ? 1 : 0), 0)
}

/**
 * 校验并整理持久化的追问记录。
 *
 * 注解可能来自磁盘 / 分享来的拓扑图，不能整段信任：只留 role / content 合法的轮次，
 * 坏条目直接丢掉；空数组返回 undefined，旧数据不凭空多出一个 thread 字段。
 */
export function sanitizeFollowUpThread(raw: unknown): FollowUpTurn[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: FollowUpTurn[] = []
  for (const item of raw) {
    if (out.length >= 200) break
    if (!item || typeof item !== 'object') continue
    const turn = item as Record<string, unknown>
    if (turn.role !== 'user' && turn.role !== 'assistant') continue
    if (typeof turn.content !== 'string') continue
    out.push({
      role: turn.role,
      content: turn.content,
      at:
        typeof turn.at === 'number' && Number.isFinite(turn.at)
          ? turn.at
          : 0,
    })
  }
  return out.length ? out : undefined
}
