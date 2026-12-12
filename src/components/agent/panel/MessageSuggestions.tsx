/**
 * 消息气泡下方的「下一步建议」。
 *
 * 数据来自 `chat.send.suggest`，文案必须是**用户口吻**：这里画的是用户接下来可以
 * 直接说出口的话，不是 agent 的第二个回答。点一下 → 宿主把这句话填进输入框并立即
 * 沿当前通道发回给发这条消息的 agent（私聊 / 群聊两个面板共用这个展示件）。
 */
import { CornerDownRight } from 'lucide-react'
import { t, useLocale } from '../../../i18n'

export function MessageSuggestions({
  items,
  onPick,
}: {
  items?: readonly string[]
  /** 点一条：填输入框 + 自动发送（由宿主实现） */
  onPick?: (text: string) => void
}) {
  useLocale()
  const list = (items ?? []).map((x) => x.trim()).filter(Boolean)
  if (!list.length || !onPick) return null
  return (
    <div data-message-suggest className="mt-1.5 flex max-w-full flex-wrap gap-1.5">
      {list.map((text) => (
        <button
          key={text}
          type="button"
          onClick={(e) => {
            // 卡牌堆的外壳也吃点击（切到这张卡）；建议是独立动作，别顺手翻卡。
            e.stopPropagation()
            onPick(text)
          }}
          title={t('填入输入框并发送')}
          className="group/suggest flex max-w-full items-start gap-1 rounded-md border border-line/60 bg-card/55 px-2.5 py-1 text-left text-[11.5px] leading-snug text-ink-soft transition hover:border-seal/45 hover:bg-seal/5 hover:text-seal-deep"
        >
          <CornerDownRight
            size={11}
            className="mt-[2px] shrink-0 opacity-55 transition group-hover/suggest:opacity-90"
          />
          <span className="min-w-0 break-words">{text}</span>
        </button>
      ))}
    </div>
  )
}
