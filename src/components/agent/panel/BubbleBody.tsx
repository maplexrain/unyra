/**
 * 双层汇报气泡：`text` 里用单独一行 `---` 分隔简短 / 详细正文。
 *
 * 默认只显示分隔线前的口语化短汇报；存在详细段时提供「查看详细 / 收起详细」切换。
 * 换段时正文淡入、容器高度补间，避免整块内容突然跳高/闪没。
 * 只负责正文与切换按钮；气泡底色、头像与元信息仍由 GroupChatPanel / RoleChatView 负责。
 *
 * work 状态不再从正文里解析：`[标题](work: id)` 语法已废弃，状态统一由消息列表
 * 下方的 WorkDock 按账本渲染。
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { t } from '../../../i18n'
import { splitChatText } from '../../../lib/chatText'
import { BubbleRichText } from './BubbleRichText'

const SWAP_MS = 220

export function BubbleBody({
  text,
  names = [],
  labels,
  tone = 'agent',
  onMention,
}: {
  text: string
  names?: string[]
  labels?: Record<string, string>
  tone?: 'user' | 'agent'
  onMention?: (name: string) => void
}) {
  const [open, setOpen] = useState(false)
  const parts = useMemo(() => splitChatText(text), [text])
  const hasDetail = Boolean(parts.detail)
  const showingDetail = hasDetail && open
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const lastHeightRef = useRef(0)

  /** 换段时把容器从旧高度补到新高度；尊重“减少动效”偏好。 */
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const next = el.scrollHeight
    const prev = lastHeightRef.current
    lastHeightRef.current = next
    if (!prev || prev === next) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    el.style.height = `${prev}px`
    el.style.overflow = 'hidden'
    const anim = el.animate(
      [{ height: `${prev}px` }, { height: `${next}px` }],
      { duration: SWAP_MS, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' },
    )
    const done = () => {
      el.style.height = ''
      el.style.overflow = ''
    }
    anim.addEventListener('finish', done)
    return () => {
      anim.removeEventListener('finish', done)
      anim.cancel()
      done()
    }
  }, [showingDetail])

  return (
    <>
      <div ref={bodyRef}>
        <div key={showingDetail ? 'detail' : 'brief'} className={hasDetail ? 'moji-bubble-swap' : undefined}>
          <BubbleRichText
            text={showingDetail ? parts.detail : parts.brief}
            names={names}
            labels={labels}
            tone={tone}
            onMention={onMention}
          />
        </div>
      </div>
      {hasDetail ? (
        <button
          type="button"
          data-bubble-detail-toggle="true"
          aria-expanded={showingDetail}
          onClick={() => setOpen((v) => !v)}
          className="mt-1.5 inline-flex items-center gap-0.5 rounded text-[10.5px] font-medium text-ink-faint transition hover:text-seal"
        >
          {showingDetail ? (
            <>
              {t('收起详细')}
              <ChevronUp size={11} aria-hidden="true" />
            </>
          ) : (
            <>
              {t('查看详细')}
              <ChevronDown size={11} aria-hidden="true" />
            </>
          )}
        </button>
      ) : null}
    </>
  )
}
