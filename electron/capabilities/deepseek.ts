/**
 * DeepSeek official three-capability endpoints + Files API (api.deepseek.com).
 *
 * Endpoint contract (api-docs.deepseek.com, fetched 2026-11):
 * - OCR  `POST /v1/tools/ocr`      multipart `file` (with file name) + `purpose`
 *        → `{ pages: [{ index, text, finish_reason }], page_count, usage }`
 * - TTS  `POST /v1/tools/tts`      JSON `{ text, voice_id?, format?, filter_markdown? }`
 *        → audio binary stream (wav = 24 kHz 16-bit mono; response Content-Type audio/wav)
 * - ASR  `POST /v1/tools/asr`      multipart `file` (16-bit PCM WAV or Ogg Opus)
 *        → `{ request_id, text, duration_ms }`
 * - Files `POST /files` (multipart: purpose must precede file) `GET /files`
 *        `GET /files/:id` `DELETE /files/:id`
 *
 * Every call is one-shot HTTP: Bearer auth (same key as web search). On failure, the status code +
 * server message are passed through to the renderer — error copy is assembled on the UI side; this
 * layer neither swallows errors nor retries (pay-per-use capability; retries are the user's call).
 */

import type {
  CapsDeepseekEngine,
  CapsEngine,
  CapsFileEntry,
  CapsFilesCreateRequest,
  CapsFilesCreateResult,
  CapsFilesDeleteRequest,
  CapsFilesDeleteResult,
  CapsFilesListRequest,
  CapsFilesListResult,
  CapsFilesRetrieveRequest,
  CapsFilesRetrieveResult,
  CapsOcrRequest,
  CapsOcrResult,
  CapsSttRequest,
  CapsSttResult,
  CapsTtsRequest,
  CapsTtsResult,
} from '../../shared/ipc/capabilities'
import { t } from '../i18n'

const BASE = 'https://api.deepseek.com'

function headers(engine: CapsDeepseekEngine): Record<string, string> {
  return { Authorization: `Bearer ${engine.apiKey}` }
}

/**
 * In the three-capability endpoint request types, engine is a union (passed up from the single
 * renderer entry); dispatch happens in electron/capabilities/index — anything reaching here must be
 * the DeepSeek engine.
 */
function dsEngine(engine: CapsEngine): CapsDeepseekEngine {
  if (engine.kind !== 'deepseek') throw new Error('Wrong engine type: only DeepSeek is accepted here')
  return engine
}

/** Non-sabotaging error text: prefer the message in the server JSON, then the raw text */
async function errorText(res: Response): Promise<string> {
  const raw = await res.text().catch(() => '')
  if (!raw) return `HTTP ${res.status}`
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string }
    return parsed.error?.message ?? parsed.message ?? raw.slice(0, 300)
  } catch {
    return raw.slice(0, 300)
  }
}

/** data URL → { bytes, mime }; if not a data URL, treat it as base64 as-is (defensive against caller shape changes) */
function decodeDataUrl(dataUrl: string): { bytes: Buffer; mime: string } {
  const match = /^data:([^;,]+)[^,]*,(.*)$/.exec(dataUrl)
  if (match) return { bytes: Buffer.from(match[2], 'base64'), mime: match[1] }
  return { bytes: Buffer.from(dataUrl, 'base64'), mime: 'image/jpeg' }
}

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
}

/** File object returned by the Files API (verbatim from server; id always present) */
interface DsFileEntry {
  id?: string
  object?: string
  bytes?: number
  created_at?: number
  filename?: string
  purpose?: string
  expires_at?: number
}

function toFileEntry(raw: DsFileEntry | null): CapsFileEntry | null {
  if (!raw?.id) return null
  return {
    id: raw.id,
    object: raw.object ?? 'file',
    bytes: raw.bytes ?? 0,
    created_at: raw.created_at ?? 0,
    filename: raw.filename ?? '',
    purpose: raw.purpose ?? '',
    ...(typeof raw.expires_at === 'number' ? { expires_at: raw.expires_at } : {}),
  }
}

/* ---------- OCR ---------- */

export async function deepseekOcr(req: CapsOcrRequest): Promise<CapsOcrResult> {
  const engine = dsEngine(req.engine)
  const { bytes, mime } = decodeDataUrl(req.imageDataUrl)
  const ext = MIME_EXT[mime] ?? 'jpg'
  const form = new FormData()
  // purpose must precede file (form convention of the official create-file endpoint; OCR follows the same style)
  form.append('purpose', req.purpose)
  form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), `page.${ext}`)
  let res: Response
  try {
    res = await fetch(`${BASE}/v1/tools/ocr`, { method: 'POST', headers: headers(engine), body: form })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('The network request failed') }
  }
  if (!res.ok) return { ok: false, error: await errorText(res) }
  const parsed = (await res.json().catch(() => null)) as {
    pages?: Array<{ index?: number; text?: string; finish_reason?: string }>
    page_count?: number
  } | null
  const pages = parsed?.pages ?? []
  if (pages.length === 0) return { ok: false, error: t('OCR returned no page text') }
  // Page text with finish_reason === 'length' is incomplete (hit the cap and was truncated): keep it verbatim when assembling; the cache layer records it
  const text = pages.map((p) => (p.text ?? '').trim()).filter(Boolean).join('\n')
  return { ok: text.length > 0, text: text || undefined }
}

/* ---------- TTS ---------- */

export async function deepseekTts(req: CapsTtsRequest): Promise<CapsTtsResult> {
  const engine = dsEngine(req.engine)
  let res: Response
  try {
    res = await fetch(`${BASE}/v1/tools/tts`, {
      method: 'POST',
      headers: { ...headers(engine), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: req.text,
        voice_id: req.voiceId || 'stella',
        format: 'wav',
        // Strip Markdown before speech: the playback-side cleanTextForSpeech already cleans once; this is a second safety net (default true, passed explicitly)
        filter_markdown: true,
      }),
    })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('The network request failed') }
  }
  if (!res.ok) return { ok: false, error: await errorText(res) }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length === 0) return { ok: false, error: t('The TTS returned an empty audio') }
  return { ok: true, audioBase64: buf.toString('base64'), mime: 'audio/wav' }
}

/* ---------- ASR ---------- */

export async function deepseekAsr(req: CapsSttRequest, wav: Buffer): Promise<CapsSttResult> {
  const engine = dsEngine(req.engine)
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'speech.wav')
  let res: Response
  try {
    res = await fetch(`${BASE}/v1/tools/asr`, { method: 'POST', headers: headers(engine), body: form })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('The network request failed') }
  }
  if (!res.ok) return { ok: false, error: await errorText(res) }
  const parsed = (await res.json().catch(() => null)) as { text?: string; duration_ms?: number } | null
  return { ok: true, text: parsed?.text ?? '', durationMs: parsed?.duration_ms }
}

/* ---------- Files API ---------- */

export async function deepseekFilesCreate(req: CapsFilesCreateRequest): Promise<CapsFilesCreateResult> {
  const bytes = Buffer.from(req.dataBase64, 'base64')
  const form = new FormData()
  // Official convention: the purpose field must precede file
  form.append('purpose', req.purpose)
  if (typeof req.expiresAfterSeconds === 'number' && req.expiresAfterSeconds >= 3600) {
    form.append('expires_after[anchor]', 'created_at')
    form.append('expires_after[seconds]', String(Math.min(2_592_000, Math.floor(req.expiresAfterSeconds))))
  }
  form.append('file', new Blob([new Uint8Array(bytes)]), req.filename || 'upload.bin')
  let res: Response
  try {
    res = await fetch(`${BASE}/files`, { method: 'POST', headers: headers(req.engine), body: form })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('The network request failed') }
  }
  if (!res.ok) return { ok: false, error: await errorText(res) }
  const parsed = (await res.json().catch(() => null)) as DsFileEntry | null
  const file = toFileEntry(parsed)
  if (!file) return { ok: false, error: t('The upload response is missing the file ID') }
  return { ok: true, file }
}

export async function deepseekFilesList(req: CapsFilesListRequest): Promise<CapsFilesListResult> {
  const q = new URLSearchParams()
  if (req.purpose) q.set('purpose', req.purpose)
  if (req.limit) q.set('limit', String(Math.min(1000, Math.max(1, Math.floor(req.limit)))))
  q.set('order', 'desc')
  let res: Response
  try {
    res = await fetch(`${BASE}/files?${q.toString()}`, { headers: headers(req.engine) })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('The network request failed') }
  }
  if (!res.ok) return { ok: false, error: await errorText(res) }
  const parsed = (await res.json().catch(() => null)) as { data?: DsFileEntry[]; has_more?: boolean } | null
  const files = (parsed?.data ?? []).map(toFileEntry).filter((f): f is CapsFileEntry => !!f)
  return { ok: true, files, hasMore: parsed?.has_more === true }
}

export async function deepseekFilesDelete(req: CapsFilesDeleteRequest): Promise<CapsFilesDeleteResult> {
  let res: Response
  try {
    res = await fetch(`${BASE}/files/${encodeURIComponent(req.fileId)}`, {
      method: 'DELETE',
      headers: headers(req.engine),
    })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('The network request failed') }
  }
  if (!res.ok) return { ok: false, error: await errorText(res) }
  const parsed = (await res.json().catch(() => null)) as { deleted?: boolean } | null
  return { ok: true, deleted: parsed?.deleted !== false }
}

export async function deepseekFilesRetrieve(
  req: CapsFilesRetrieveRequest,
): Promise<CapsFilesRetrieveResult> {
  let res: Response
  try {
    res = await fetch(`${BASE}/files/${encodeURIComponent(req.fileId)}`, {
      headers: headers(req.engine),
    })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('The network request failed') }
  }
  if (!res.ok) return { ok: false, error: await errorText(res) }
  const parsed = (await res.json().catch(() => null)) as DsFileEntry | null
  const file = toFileEntry(parsed)
  if (!file) return { ok: false, error: t('The response is missing the file object') }
  return { ok: true, file }
}