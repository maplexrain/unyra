/**
 * Text pre-cleaning utilities for TTS reading:
 * strip mechanical noise such as Markdown markup, code blocks, LaTeX formula delimiters, and URL
 * links, converting them into natural, fluent spoken text suited to the human ear.
 */

export function cleanTextForSpeech(raw: string): string {
  if (!raw) return ''

  let text = raw

  // 1. Remove multi-line code blocks and chain-of-thought tags
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '')
  text = text.replace(/```[\s\S]*?```/g, ' [code block omitted] ')

  // 2. Remove inline code `code`
  text = text.replace(/`([^`]+)`/g, '$1')

  // 3. Remove Markdown images ![alt](url) and links [text](url)
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')

  // 4. Clean LaTeX formula symbols: $$formula$$ or $formula$
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, ' Formula: $1 ')
  text = text.replace(/\$([^$]+)\$/g, '$1')
  text = text.replace(/\\\(|\\\)/g, '')
  text = text.replace(/\\\[|\\\]/g, '')

  // 5. Remove Markdown heading marks (#), quote marks (>), unordered list symbols (- * +), and horizontal rules
  text = text.replace(/^#{1,6}\s+/gm, '')
  text = text.replace(/^>\s+/gm, '')
  text = text.replace(/^[-*+]\s+/gm, '')
  text = text.replace(/^---+$|^\*\*\*+$/gm, '')

  // 6. Remove bold and italic markup **bold** *italic*
  text = text.replace(/(\*\*|__)(.*?)\1/g, '$2')
  text = text.replace(/(\*|_)(.*?)\1/g, '$2')

  // 7. Remove HTML tags and consecutive extra whitespace
  text = text.replace(/<[^>]+>/g, '')
  text = text.replace(/\s+/g, ' ').trim()

  return text
}
