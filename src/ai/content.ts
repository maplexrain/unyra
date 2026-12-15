/**
 * Neutral representation of message content, plus translation to each vendor's protocol.
 *
 * A message's content has two forms:
 * - **Plain text** (the vast majority): the string itself;
 * - **Text + images**: a fragment array. This is the 'neutral' representation — it does not know
 *   who the recipient is, only describes 'a span of text and an image (mime + base64)'.
 *
 * Why a neutral layer: the same conversation history is replayed repeatedly, and the user can
 * switch provider and model at any time (the OpenAI-compatible / Anthropic / Responses image
 * fields differ completely). Storing any one vendor's wire format in history means rewriting
 * history on a switch — prefix cache becomes invalid on the spot, and the user pays full price
 * again for the same conversation. So history stores the neutral form, and translation happens
 * only at the **moment the request is sent**.
 *
 * Images are stored as base64 (without the `data:` prefix): all three vendors encode in base64,
 * differing only in which layer field wraps it — see the three toXxx below.
 */

import type { ChatContent, ChatContentPart } from './types'

/** Text fragment */
export const textPart = (text: string): ChatContentPart => ({ type: 'text', text })

/** Image fragment; data is base64 without the data: prefix */
export const imagePart = (mime: string, data: string): ChatContentPart => ({ type: 'image', mime, data })

/** Assemble into a data URL (the field used by OpenAI and Responses) */
export const dataUrl = (mime: string, data: string): string => `data:${mime};base64,${data}`

const isParts = (c: ChatContent): c is ChatContentPart[] => Array.isArray(c)

/** Normalize to a fragment array: plain text becomes one text fragment, null becomes an empty array */
export function asParts(content: ChatContent): ChatContentPart[] {
  if (content === null || content === undefined) return []
  if (typeof content === 'string') return content ? [textPart(content)] : []
  return content
}

/**
 * Text only. Tool results, system prompts, and any protocol that does not support images go
 * through here — degrade to plain text rather than let one request fail entirely over an image
 * field.
 */
export function plainText(content: ChatContent): string {
  if (typeof content === 'string') return content
  if (!content) return ''
  return content
    .filter((p): p is Extract<ChatContentPart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('')
}

export const hasImages = (content: ChatContent): boolean =>
  isParts(content) && content.some((p) => p.type === 'image')

/**
 * The **raw** size of the content (character count): text by length, image by base64 length.
 * For 'how big this content itself is'; do not use it as the context budget — see budgetChars.
 */
export function contentChars(content: ChatContent): number {
  if (typeof content === 'string') return content.length
  if (!content) return 0
  return content.reduce((sum, p) => sum + (p.type === 'text' ? p.text.length : p.data.length), 0)
}

/**
 * An image's **equivalent weight** in the history budget (in characters).
 *
 * Why not convert by base64 length: a 300KB screenshot is 400k characters after base64, larger
 * than the entire history budget (200k). Eviction drops **whole** messages from the oldest — to
 * shed this image every message before it must be dropped, and if still not enough, it and the
 * current question go too, wiping 25 history entries to zero (measured: base64 past ~176k
 * characters starts eating history, past 200k it clears outright). Vendors price by resolution,
 * on the order of a few hundred to a thousand tokens, so a fixed equivalent suffices (same
 * order as the 1100 token estimate in ai/types).
 */
const IMAGE_BUDGET_CHARS = 4400

/**
 * The content's weight in the history budget: text counts as-is, images are converted by
 * **count**.
 *
 * This way one image takes at most a few percent of the budget; on eviction the whole image
 * message is dropped first rather than dragging down 'everything before the image'. To go even
 * leaner, shrink the image before attaching it, rather than relying on eviction to cover it.
 */
export function budgetChars(content: ChatContent): number {
  if (typeof content === 'string') return content.length
  if (!content) return 0
  return content.reduce(
    (sum, p) => sum + (p.type === 'text' ? p.text.length : IMAGE_BUDGET_CHARS),
    0,
  )
}

/* ---------- Translation per protocol ---------- */

/**
 * The three toXxx below return **structured** types: they describe exactly that protocol's
 * fields, but the definitions live here (rather than depending back on each protocol module), so
 * content.ts does not need to know anthropic.ts / responses.ts, and adapters can drop these
 * blocks straight into their own types.
 */

/** OpenAI-compatible content block */
export type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

/** Anthropic image block (text blocks follow each module's own style) */
export type AnthropicImageBlock = {
  type: 'image'
  source: { type: 'base64'; media_type: string; data: string }
}

/** Command Code gateway image block: **bare data URL**, no source wrapper */
export type CcImagePart = { type: 'image'; image: string }

/** Responses content block */
export type ResponsesContentBlock =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string }

/**
 * OpenAI-compatible (chat/completions):
 * plain text is sent as a string — the most compatible form, and the only one most relays
 * recognize; an array is sent only when there is actually an image, encoded as the image_url
 * data URL.
 */
export function toOpenAiContent(content: ChatContent): string | OpenAiContentPart[] {
  const parts = asParts(content)
  if (!parts.some((p) => p.type === 'image')) return plainText(content)
  return parts.map((p) =>
    p.type === 'text'
      ? { type: 'text', text: p.text }
      : { type: 'image_url', image_url: { url: dataUrl(p.mime, p.data) } },
  )
}

/**
 * Anthropic (Messages): content is always a block array; images are standalone image blocks
 * with base64 in source (no data URL).
 */
export function toAnthropicBlocks(
  content: ChatContent,
): Array<{ type: 'text'; text: string } | AnthropicImageBlock> {
  return asParts(content).map((p) =>
    p.type === 'text'
      ? { type: 'text', text: p.text }
      : { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } },
  )
}

/**
 * Responses: a user item's content is an input_text / input_image block array; images likewise
 * use a data URL, but the field name is input_image.
 */
/**
 * Command Code gateway: a user's content may be a string or a [text, image] block array, with
 * the image written as a **bare data URL** (`{ type: 'image', image: 'data:…' }`) — same source
 * as Anthropic but without the source wrapper (the gateway normalizes it itself).
 *
 * This format is not guessed: the shape is documented in this repo's reference implementation
 * (see the reference link in the file header). Text-only still sends a string, consistent with
 * the gateway's ordinary conversation.
 */
export function toCcParts(
  content: ChatContent,
): string | Array<{ type: 'text'; text: string } | CcImagePart> {
  const parts = asParts(content)
  if (!parts.some((p) => p.type === 'image')) return plainText(content)
  return parts.map((p) =>
    p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image', image: dataUrl(p.mime, p.data) },
  )
}

export function toResponsesContent(content: ChatContent): string | ResponsesContentBlock[] {
  const parts = asParts(content)
  if (!parts.some((p) => p.type === 'image')) return plainText(content)
  return parts.map((p) =>
    p.type === 'text'
      ? { type: 'input_text', text: p.text }
      : { type: 'input_image', image_url: dataUrl(p.mime, p.data) },
  )
}
