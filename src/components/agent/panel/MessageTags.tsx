/**
 * Message tags attached via `chat.send.tags`: small pills rendered **below the message body**
 * (and on the stacked-card face under its body). Tags are normalized at display time too, so
 * legacy/raw messages stay safe.
 */
import { t } from '../../../i18n'
import { normalizeMessageTags } from '../../../agent/roleWork/messageTags'

export function MessageTags({ tags, className = '' }: { tags?: string[]; className?: string }) {
  const list = normalizeMessageTags(tags)
  if (!list?.length) return null
  return (
    <span
      data-message-tags
      aria-label={t('Message tags')}
      className={'inline-flex min-w-0 max-w-full flex-wrap items-center gap-1 ' + className}
    >
      {list.map((tag) => (
        <span
          key={tag}
          data-message-tag={tag}
          className="max-w-[9rem] truncate rounded-full bg-seal/10 px-1.5 py-[1px] text-[9.5px] font-medium leading-[13px] text-seal"
        >
          #{tag}
        </span>
      ))}
    </span>
  )
}