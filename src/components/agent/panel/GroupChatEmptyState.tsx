import { useEffect, useState } from 'react'
import { Users } from 'lucide-react'
import { t, useLocale } from '../../../i18n'
import {
  GROUP_CHAT_EMPTY_LINE_KEYS,
  GROUP_CHAT_HOLD_MS,
  GROUP_CHAT_TYPE_INTERVAL_MS,
} from './groupChatEmptyLines'

/** 空态里的提示词模板；`[]` 是留给用户替换的占位。 */
const PROMPT_TEMPLATE_KEYS = [
  '我想学习 []，帮我规划路线',
  '我想简单了解 []',
  '导入学习资料到拓扑图，资料来源：[]',
] as const

/**
 * 群聊空态的一句话提示，按行循环打字：
 * 一行打完停 1s，清空，再从下一行开头打。每行都单独占一行（不换行），
 * 所以长句不会被拆成两行挤在一起。
 *
 * 打字提示下面挂三枚提示词模板：点一下就把模板填进输入框，并把光标选中
 * 模板里的 `[]`——用户接着打字就是替换占位，不用先删括号。
 */
export function GroupChatEmptyState({
  onPickPrompt,
}: {
  onPickPrompt: (text: string) => void
}) {
  // 语言切换时重新渲染；文案数组每次渲染重算即可，只有当前行字符串会进入打字计时。
  useLocale()
  const lines = GROUP_CHAT_EMPTY_LINE_KEYS.map((key) => t(key))
  const templates = PROMPT_TEMPLATE_KEYS.map((key) => t(key))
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
      <div className="mt-1 flex w-full max-w-[680px] flex-col items-center gap-2">
        <div className="text-[11px] text-ink-faint/80">{t('试试这些提示词模板')}</div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {templates.map((template) => (
            <button
              key={template}
              type="button"
              data-prompt-template
              onClick={() => onPickPrompt(template)}
              className="max-w-full rounded-full border border-line/70 bg-card/65 px-3 py-1.5 text-[11.5px] leading-5 text-ink-soft shadow-sm transition hover:-translate-y-px hover:border-seal/40 hover:bg-seal/6 hover:text-ink"
            >
              {template}
            </button>
          ))}
        </div>
      </div>
      <p className="sr-only">{lines.join(' ')}</p>
    </div>
  )
}
