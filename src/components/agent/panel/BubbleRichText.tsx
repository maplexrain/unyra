/**
 * Rich text in chat bubbles: Markdown, @roles and URLs.
 *
 * Message body comes from the user or the agent; it cannot be rendered as plain text. Here
 * it goes through one path:
 * - The app's existing renderNote (marked + KaTeX + DOMPurify), keeping common syntax such
 *   as **bold / italic / code / lists / links**;
 * - `@name` turns into a clickable mention link (click only highlights for location, no
 *   navigation);
 * - Bare URLs and Markdown links open in the system browser, so the chat window does not
 *   navigate the whole app away.
 *
 * Its own component lets RoleChatView and GroupChatPanel share one bubble layout, avoiding
 * parse drift between the two.
 */
import { useMemo } from 'react'
import type { MouseEvent } from 'react'
import { isExternalHref, openWebLink } from '../../../lib/externalLink'
import { bubbleMarkdownSource, MENTION_SCHEME } from '../../../lib/bubbleMarkdown'
import { renderNote } from '../../../lib/markdown'
import { tryLocalFileFromEvent } from '../../../lib/nodeLink'
import { tryAliasLinkFromEvent } from '../../../lib/aliasLink'

/** Rich text rendering of the bubble body */
export function BubbleRichText({
  text,
  names = [],
  labels,
  tone = 'agent',
  onMention,
}: {
  text: string
  /** Role names that can be @-mentioned (profile name + default name) */
  names?: string[]
  /** Display-name map, e.g. `{ user: real nickname }`; the link target still resolves to the original name */
  labels?: Record<string, string>
  /** Both user and agent bubbles use light backgrounds, but the user's is lighter; links/code get only a slight color difference to stay readable */
  tone?: 'user' | 'agent'
  /** Callback when an @ role is clicked; omitted means navigation is only prevented */
  onMention?: (name: string) => void
}) {
  const html = useMemo(() => renderNote(bubbleMarkdownSource(text, names, labels)), [text, names, labels])

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement).closest('a')
    if (!anchor) return
    const href = anchor.getAttribute('href') ?? ''
    if (href.startsWith(MENTION_SCHEME)) {
      e.preventDefault()
      onMention?.(decodeURIComponent(href.slice(MENTION_SCHEME.length)))
      return
    }
    // Local absolute-path links render as `unyra:file/…`: hand the path to the registered
    // handler (opens a local tab / media preview), same as the document body. `@files` / `@docs`
    // aliases arrive as `unyra:alias/…` and are resolved by the same host wiring.
    if (tryAliasLinkFromEvent(e) || tryLocalFileFromEvent(e)) {
      e.preventDefault()
      return
    }
    if (isExternalHref(href)) {
      e.preventDefault()
      openWebLink(href)
    }
  }

  const toneClass =
    tone === 'user'
      ? '[&_a]:text-sky-700 [&_code]:bg-line/40 [&_code]:text-ink-strong [&_blockquote]:border-line-strong'
      : '[&_a]:text-seal [&_code]:bg-line/55 [&_code]:text-ink-strong [&_blockquote]:border-line-strong'

  return (
    <div
      className={
        'bubble-rich text-[13px] leading-relaxed break-words select-text ' +
        '[&_p]:my-0 [&_p+p]:mt-2 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-4 ' +
        '[&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-4 [&_li]:my-0.5 ' +
        '[&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[12px] ' +
        '[&_pre]:my-1.5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-black/10 [&_pre]:p-2 ' +
        '[&_blockquote]:my-1 [&_blockquote]:border-l-2 [&_blockquote]:pl-2 [&_blockquote]:text-[12.5px] ' +
        '[&_a]:underline [&_a]:decoration-1 [&_a]:underline-offset-2 ' +
        '[&_h1]:my-1 [&_h1]:text-[15px] [&_h1]:font-semibold [&_h2]:my-1 [&_h2]:text-[14px] [&_h2]:font-semibold ' +
        '[&_h3]:my-1 [&_h3]:text-[13.5px] [&_h3]:font-semibold ' +
        toneClass
      }
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
