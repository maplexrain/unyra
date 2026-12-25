/**
 * Local adapter: a self-hosted **OpenAI-compatible service** (contract comments in CapsLocalEngine).
 *
 * The app ships no model downloader or on-device inference stack — "local" means only this: the user
 * runs an OpenAI-compatible service themselves (vLLM / llama.cpp server / whisper.cpp server / any
 * gateway wrapping qwen-vl, faster-whisper, cosyvoice, etc.) and fills in the baseUrl.
 * PaddleOCR-VL-1.8 also goes through this chain: the settings page downloads the model to the user
 * directory, but inference still runs on the local llama.cpp / vLLM service. PDF anchoring uses the
 * PaddleOCR-VL `Spotting:` task (text + 8 location tokens); plain text can still use `OCR:`.
 * The three endpoints and shapes match the official OpenAI API exactly:
 * - TTS: `POST {baseUrl}/audio/speech` → audio binary (requires response_format: 'wav')
 * - STT: `POST {baseUrl}/audio/transcriptions` (multipart: file + model? + language?) → `{ text }`
 * - OCR: `POST {baseUrl}/chat/completions` (vision chat; image_url carries a data URL) → `choices[0].message.content`
 *
 * baseUrl is expected to **end in /v1** (OpenAI SDK convention); the three endpoints are appended
 * directly to it. Whether the service needs auth is up to the service; if an apiKey exists, send it
 * as Bearer.
 */

import type {
  CapsLocalEngine,
  CapsPaddleEngine,
  CapsOcrRequest,
  CapsOcrResult,
  CapsSttRequest,
  CapsSttResult,
  CapsTtsRequest,
  CapsTtsResult,
} from '../../shared/ipc/capabilities'
import { PADDLE_OCR_SERVED_MODEL } from '../../shared/paddleOcr'
import { t } from '../i18n'

function headers(engine: CapsLocalEngine | CapsPaddleEngine): Record<string, string> {
  const out: Record<string, string> = {}
  if (engine.apiKey) out.Authorization = `Bearer ${engine.apiKey}`
  return out
}

const rootOf = (baseUrl: string): string => baseUrl.trim().replace(/\/+$/, '')

/* ---------- TTS ---------- */

export async function localTts(req: CapsTtsRequest): Promise<CapsTtsResult> {
  const engine = req.engine as CapsLocalEngine
  if (!/^https?:\/\//.test(engine.baseUrl)) return { ok: false, error: t("The local adapter's baseUrl is invalid") }
  let res: Response
  try {
    res = await fetch(`${rootOf(engine.baseUrl)}/audio/speech`, {
      method: 'POST',
      headers: { ...headers(engine), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(engine.model ? { model: engine.model } : {}),
        input: req.text,
        voice: req.voiceId || engine.voice || 'alloy',
        response_format: 'wav',
      }),
    })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('The local service request failed') }
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '')
    return { ok: false, error: t('Local TTS failed (HTTP {0}): {1}', res.status, raw.slice(0, 200)) }
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length === 0) return { ok: false, error: t('The local TTS returned an empty audio') }
  return { ok: true, audioBase64: buf.toString('base64'), mime: 'audio/wav' }
}

/* ---------- STT ---------- */

export async function localStt(req: CapsSttRequest, wav: Buffer): Promise<CapsSttResult> {
  const engine = req.engine as CapsLocalEngine
  if (!/^https?:\/\//.test(engine.baseUrl)) return { ok: false, error: t("The local adapter's baseUrl is invalid") }
  const form = new FormData()
  if (engine.model) form.append('model', engine.model)
  if (req.language && req.language !== 'auto') form.append('language', req.language)
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'speech.wav')
  let res: Response
  try {
    res = await fetch(`${rootOf(engine.baseUrl)}/audio/transcriptions`, {
      method: 'POST',
      headers: headers(engine),
      body: form,
    })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('The local service request failed') }
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '')
    return { ok: false, error: t('Local recognition failed (HTTP {0}): {1}', res.status, raw.slice(0, 200)) }
  }
  const parsed = (await res.json().catch(() => null)) as { text?: string; duration_ms?: number } | null
  return { ok: true, text: parsed?.text ?? '' }
}

/* ---------- OCR (vision chat) ---------- */

const OCR_PROMPT = 'Extract all text from the image in its original reading order and line breaks; output plain text only. Do not translate and do not add any explanation.'
/**
 * PaddleOCR-VL **Grounded OCR / Text Spotting** prompt: each text line is followed by 8
 * `<|LOC_n|>` location tokens (TL x/y, TR x/y, BR x/y, BL x/y, normalized to 1000).
 * `OCR:` returns plain text only and cannot anchor to the PDF source, so the PDF case must use this
 * task.
 */
const PADDLE_OCR_PROMPT = 'Spotting:'

type ChatLogprobItem = {
  id?: number
  token?: string
  bytes?: number[]
}

/** llama.cpp treats `<|LOC_n|>` as a special token: it is swallowed from content, leaving only the id in logprobs */
const LOC_BASE_CACHE = new Map<string, Promise<number | null>>()

/** Ask the local tokenizer for the token id of `<|LOC_0|>`; llama.cpp's /tokenize sits one level above /v1 */
function resolvePaddleLocBase(engine: CapsPaddleEngine): Promise<number | null> {
  const root = rootOf(engine.baseUrl).replace(/\/v1$/i, '')
  const key = root
  const hit = LOC_BASE_CACHE.get(key)
  if (hit) return hit
  const job = (async () => {
    try {
      const res = await fetch(`${root}/tokenize`, {
        method: 'POST',
        headers: { ...headers(engine), 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '<|LOC_0|>' }),
      })
      if (!res.ok) return null
      const data = (await res.json().catch(() => null)) as { tokens?: unknown } | null
      const id = Array.isArray(data?.tokens) ? data.tokens[0] : null
      return typeof id === 'number' && Number.isFinite(id) ? id : null
    } catch {
      return null
    }
  })()
  LOC_BASE_CACHE.set(key, job)
  void job.then((id) => {
    if (id === null) LOC_BASE_CACHE.delete(key)
  })
  return job
}

/**
 * Rebuild the logprobs sequence into "text + `<|LOC_n|>` markers":
 * - Location tokens have empty bytes and empty token text, so they can only be reconstructed from the
 *   id offset against the `<|LOC_0|>` base;
 * - other tokens are reassembled from bytes (BPE may split one Chinese character into multiple byte
 *   tokens; accumulate by byte before UTF-8 decoding — decoding token by token produces replacement
 *   characters).
 */
export function assemblePaddleGroundedText(items: ChatLogprobItem[], locBase: number | null): string {
  const out: string[] = []
  let pending: number[] = []
  const flush = () => {
    if (pending.length === 0) return
    out.push(new TextDecoder().decode(Uint8Array.from(pending)))
    pending = []
  }
  for (const item of items) {
    const token = item.token ?? ''
    const literal = /^<\|LOC_(\d+)\|>$/.exec(token)
    if (literal) {
      flush()
      out.push(`<|LOC_${literal[1]}|>`)
      continue
    }
    if (locBase !== null && typeof item.id === 'number' && item.id >= locBase && item.id < locBase + 1000) {
      flush()
      out.push(`<|LOC_${item.id - locBase}|>`)
      continue
    }
    // EOS and other control tokens are not part of the body text
    if (token === '</s>' || token === '<|endoftext|>' || token === '<|end_of_text|>') continue
    if (Array.isArray(item.bytes) && item.bytes.length > 0) {
      pending.push(...item.bytes)
      continue
    }
    if (token) {
      flush()
      out.push(token.replace(/▁/g, ' ').replace(/<0x0A>/g, '\n'))
    }
  }
  flush()
  return out.join('').trim()
}

async function visionOcr(
  engine: CapsLocalEngine | CapsPaddleEngine,
  imageDataUrl: string,
  prompt: string,
  label: string,
  grounded = false,
): Promise<CapsOcrResult> {
  if (!/^https?:\/\//.test(engine.baseUrl)) return { ok: false, error: t("{0}'s baseUrl is invalid", label) }
  let res: Response
  try {
    res = await fetch(`${rootOf(engine.baseUrl)}/chat/completions`, {
      method: 'POST',
      headers: { ...headers(engine), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(engine.model ? { model: engine.model } : {}),
        temperature: 0,
        // Grounded mode needs logprobs: location tokens do not appear in content
        ...(grounded ? { logprobs: true, top_logprobs: 1, max_tokens: 4096 } : {}),
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: imageDataUrl } },
            ],
          },
        ],
      }),
    })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('{0} request failed', label) }
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '')
    return { ok: false, error: t('{0} recognition failed (HTTP {1}): {2}', label, res.status, raw.slice(0, 200)) }
  }
  const parsed = (await res.json().catch(() => null)) as {
    choices?: Array<{
      message?: { content?: string | Array<{ text?: string }> }
      logprobs?: { content?: ChatLogprobItem[] }
    }>
  } | null
  const content = parsed?.choices?.[0]?.message?.content
  // content may be plain text or a segmented OpenAI vision-message array; accept both
  const fallback =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((part) => part?.text ?? '').join('')
        : ''
  let text = fallback
  if (grounded) {
    const items = parsed?.choices?.[0]?.logprobs?.content
    if (Array.isArray(items) && items.length > 0) {
      const base = await resolvePaddleLocBase(engine as CapsPaddleEngine)
      const groundedText = assemblePaddleGroundedText(items, base)
      if (groundedText) text = groundedText
    }
  }
  return { ok: text.trim().length > 0, text: text.trim() || undefined }
}

export async function localOcr(req: CapsOcrRequest): Promise<CapsOcrResult> {
  return visionOcr(req.engine as CapsLocalEngine, req.imageDataUrl, OCR_PROMPT, 'Local OCR')
}

export async function paddleOcr(req: CapsOcrRequest): Promise<CapsOcrResult> {
  const engine = req.engine as CapsPaddleEngine
  return visionOcr(
    { ...engine, model: engine.model || PADDLE_OCR_SERVED_MODEL },
    req.imageDataUrl,
    PADDLE_OCR_PROMPT,
    'PaddleOCR-VL',
    true,
  )
}
