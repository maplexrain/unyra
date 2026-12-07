import { useEffect, useState } from 'react'
import { Users } from 'lucide-react'
import { t, useLocale } from '../../../i18n'
import {
  GROUP_CHAT_EMPTY_LINE_KEYS,
  GROUP_CHAT_HOLD_MS,
  GROUP_CHAT_TYPE_INTERVAL_MS,
} from './groupChatEmptyLines'

/**
 * 群聊空态的一句话提示，按行循环打字：
 * 一行打完停 1s，清空，再从下一行开头打。每行都单独占一行（不换行），
 * 所以长句不会被拆成两行挤在一起。
 */
export function GroupChatEmptyState() {
  // 语言切换时重新渲染；文案数组每次渲染重算即可，只有当前行字符串会进入打字计时。
  useLocale()
  const lines = GROUP_CHAT_EMPTY_LINE_KEYS.map((key) => t(key))
  const [lineIndex, setLineIndex] = useState(0)
  const [charCount, setCharCount] = useState(0)
  const [holding, setHolding] = useState(false)

  const line = lines[lineIndex] ?? lines[0] ?? ''
  const chars = Array.from(line)

  useEffect(() => {
    if (!lines.length) return
    if (holding) {
      const timer = window.setTimeout(() => {
        setHolding(false)
        setCharCount(0)
        setLineIndex((index) => (index + 1) % lines.length)
      }, GROUP_CHAT_HOLD_MS)
      return () => window.clearTimeout(timer)
    }
    const timer = window.setTimeout(
      () => {
        if (charCount >= chars.length) {
          setHolding(true)
          return
        }
        const next = charCount + 1
        setCharCount(next)
        if (next >= chars.length) setHolding(true)
      },
      charCount >= chars.length ? 0 : GROUP_CHAT_TYPE_INTERVAL_MS,
    )
    return () => window.clearTimeout(timer)
  }, [holding, charCount, chars.length, lines.length])

  const visible = chars.slice(0, charCount).join('')

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-ink-faint">
      <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-line/30 ring-1 ring-line/45">
        <span aria-hidden="true" className="absolute inset-1.5 rounded-full bg-seal/6" />
        <Users size={30} strokeWidth={1.7} />
      </div>
      <div className="text-[15px] font-medium text-ink-soft">{t('当前还没有群消息')}</div>
      <div className="flex min-h-8 w-full max-w-[680px] items-center justify-center overflow-hidden">
        {/* 不可见的整行负责撑住宽度：打字过程中行宽不变，文字不会因居中而左右跳。 */}
        <span className="relative inline-block max-w-full text-[14px] leading-7">
          <span aria-hidden="true" className="invisible whitespace-nowrap">
            {line}
          </span>
          <span
            data-empty-typewriter
            aria-hidden="true"
            className="absolute inset-y-0 left-0 flex items-center whitespace-nowrap"
          >
            {visible}
            <span className="moji-type-caret ml-0.5 inline-block h-[1.05em] w-[2px] rounded-full bg-seal/80" />
          </span>
        </span>
      </div>
      <p className="sr-only">{lines.join(' ')}</p>
    </div>
  )
}
