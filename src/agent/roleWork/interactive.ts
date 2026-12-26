/**
 * Validation / normalization for free-form interactive messages.
 *
 * The model writes this payload through `chat.send`; the channel log then carries it for a long
 * time and the renderer executes it in a sandbox. Validation is therefore a hard gate, not a
 * cosmetic trim: bad shapes and oversized payloads must fail before they reach the channel.
 */
import type {
  ChannelInteractive,
  ChannelInteractiveAccess,
  ChannelInteractiveOrigin,
  ChannelInteractiveStatus,
  ChannelInteractiveWidth,
} from '../types/interactive'

export const INTERACTIVE_HTML_MAX = 48_000
export const INTERACTIVE_JS_MAX = 48_000
export const INTERACTIVE_TOTAL_MAX = 64_000
export const INTERACTIVE_STATE_MAX = 8_000
export const INTERACTIVE_RESULT_MAX = 8_000
export const INTERACTIVE_TITLE_MAX = 120
export const INTERACTIVE_DESCRIPTION_MAX = 500
export const INTERACTIVE_HEIGHT_MIN = 120
export const INTERACTIVE_HEIGHT_MAX = 720

export interface ChatInteractiveInput {
  title?: string
  description?: string
  html: string
  js?: string
  height?: number
  width?: ChannelInteractiveWidth
  access?: ChannelInteractiveAccess
  wait?: boolean
  state?: unknown
}

function asObject(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
}

function text(raw: unknown): string {
  return typeof raw === 'string' ? raw : ''
}

function clampHeight(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  return Math.round(Math.max(INTERACTIVE_HEIGHT_MIN, Math.min(INTERACTIVE_HEIGHT_MAX, raw)))
}

function plainJson(value: unknown, max: number): unknown {
  if (value === undefined) return undefined
  try {
    const encoded = JSON.stringify(value)
    if (!encoded || encoded.length > max) return undefined
    return JSON.parse(encoded) as unknown
  } catch {
    return undefined
  }
}

function widthOf(raw: unknown): ChannelInteractiveWidth | undefined {
  return raw === 'bubble' || raw === 'wide' ? raw : undefined
}

function accessOf(raw: unknown): ChannelInteractiveAccess | undefined {
  return raw === 'none' || raw === 'read' || raw === 'write' ? raw : undefined
}

function statusOf(raw: unknown): ChannelInteractiveStatus | undefined {
  return raw === 'ready' || raw === 'submitted' || raw === 'cancelled' ? raw : undefined
}

/** HTML is the layout layer only; scripts must go through the dedicated `js` field. */
function htmlError(html: string): string | null {
  if (!html.trim()) return 'interactive.html must not be empty'
  if (/<\s*script\b/i.test(html)) {
    return 'interactive.html must not contain <script>; put the behaviour in interactive.js'
  }
  return null
}

export type InteractiveInputResult =
  | { ok: true; value: ChatInteractiveInput }
  | { ok: false; error: string }

export function normalizeInteractiveInput(raw: unknown): InteractiveInputResult {
  const obj = asObject(raw)
  if (!obj) return { ok: false, error: 'interactive must be an object' }
  const html = text(obj.html)
  const js = text(obj.js)
  const badHtml = htmlError(html)
  if (badHtml) return { ok: false, error: badHtml }
  if (html.length > INTERACTIVE_HTML_MAX) {
    return { ok: false, error: `interactive.html is too long (${html.length} > ${INTERACTIVE_HTML_MAX} chars)` }
  }
  if (js.length > INTERACTIVE_JS_MAX) {
    return { ok: false, error: `interactive.js is too long (${js.length} > ${INTERACTIVE_JS_MAX} chars)` }
  }
  if (html.length + js.length > INTERACTIVE_TOTAL_MAX) {
    return {
      ok: false,
      error: `interactive payload is too large (${html.length + js.length} > ${INTERACTIVE_TOTAL_MAX} chars); use a document node for a full app`,
    }
  }
  const title = text(obj.title).trim()
  const description = text(obj.description).trim()
  if (title.length > INTERACTIVE_TITLE_MAX) {
    return { ok: false, error: `interactive.title is too long (max ${INTERACTIVE_TITLE_MAX} chars)` }
  }
  if (description.length > INTERACTIVE_DESCRIPTION_MAX) {
    return { ok: false, error: `interactive.description is too long (max ${INTERACTIVE_DESCRIPTION_MAX} chars)` }
  }
  const state = plainJson(obj.state, INTERACTIVE_STATE_MAX)
  if (obj.state !== undefined && state === undefined) {
    return { ok: false, error: `interactive.state must be JSON-serializable and at most ${INTERACTIVE_STATE_MAX} chars` }
  }
  return {
    ok: true,
    value: {
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      html,
      ...(js ? { js } : {}),
      ...(clampHeight(obj.height) !== undefined ? { height: clampHeight(obj.height)! } : {}),
      ...(widthOf(obj.width) ? { width: widthOf(obj.width)! } : {}),
      ...(accessOf(obj.access) ? { access: accessOf(obj.access)! } : {}),
      wait: obj.wait === true,
      ...(state !== undefined ? { state } : {}),
    },
  }
}

/** Build the persisted payload after input validation. */
export function buildChannelInteractive(input: ChatInteractiveInput, origin: ChannelInteractiveOrigin): ChannelInteractive {
  return {
    version: 1,
    title: input.title?.trim() || 'Interactive',
    ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    html: input.html,
    ...(input.js ? { js: input.js } : {}),
    ...(input.height !== undefined ? { height: input.height } : {}),
    ...(input.width ? { width: input.width } : {}),
    access: input.access ?? 'read',
    wait: input.wait === true,
    ...(input.state !== undefined ? { state: input.state } : {}),
    status: 'ready',
    origin,
    createdAt: Date.now(),
  }
}

function normalizeOrigin(raw: unknown): ChannelInteractiveOrigin | undefined {
  const obj = asObject(raw)
  if (!obj) return undefined
  const conversationId = text(obj.conversationId).trim()
  if (!conversationId) return undefined
  const goalId = text(obj.goalId).trim()
  const role = text(obj.role).trim()
  const channel = obj.channel === 'group' || obj.channel === 'user' ? obj.channel : undefined
  return {
    conversationId,
    ...(goalId ? { goalId } : {}),
    ...(role ? { role } : {}),
    ...(channel ? { channel } : {}),
  }
}

/**
 * Read-side normalization: unknown fields are dropped, bad payloads are dropped whole (the
 * message still keeps its text), and submitted results are size-capped.
 */
export function normalizeChannelInteractive(raw: unknown): ChannelInteractive | undefined {
  const obj = asObject(raw)
  if (!obj) return undefined
  const html = text(obj.html)
  if (!html.trim() || html.length > INTERACTIVE_HTML_MAX) return undefined
  const js = text(obj.js)
  if (js.length > INTERACTIVE_JS_MAX || html.length + js.length > INTERACTIVE_TOTAL_MAX) return undefined
  const title = text(obj.title).trim().slice(0, INTERACTIVE_TITLE_MAX) || 'Interactive'
  const description = text(obj.description).trim().slice(0, INTERACTIVE_DESCRIPTION_MAX)
  const state = plainJson(obj.state, INTERACTIVE_STATE_MAX)
  const result = plainJson(obj.result, INTERACTIVE_RESULT_MAX)
  const origin = normalizeOrigin(obj.origin)
  const createdAt = typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now()
  const submittedAt =
    typeof obj.submittedAt === 'number' && Number.isFinite(obj.submittedAt) ? obj.submittedAt : undefined
  return {
    version: 1,
    title,
    ...(description ? { description } : {}),
    html,
    ...(js ? { js } : {}),
    ...(clampHeight(obj.height) !== undefined ? { height: clampHeight(obj.height)! } : {}),
    ...(widthOf(obj.width) ? { width: widthOf(obj.width)! } : {}),
    access: accessOf(obj.access) ?? 'read',
    wait: obj.wait === true && statusOf(obj.status) !== 'submitted' && statusOf(obj.status) !== 'cancelled',
    ...(state !== undefined ? { state } : {}),
    status: statusOf(obj.status) ?? 'ready',
    ...(submittedAt ? { submittedAt } : {}),
    ...(result !== undefined ? { result } : {}),
    ...(origin ? { origin } : {}),
    createdAt,
  }
}