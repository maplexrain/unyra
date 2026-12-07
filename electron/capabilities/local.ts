/**
 * 本地适配器：用户自架的 **OpenAI 兼容服务**（见 CapsLocalEngine 的契约注释）。
 *
 * 应用不内置模型下载器与端侧推理栈——本地接入的全部含义是：
 * 用户自己跑一个 OpenAI 兼容服务（vLLM / llama.cpp server / whisper.cpp server /
 * 任何封装了 qwen-vl、faster-whisper、cosyvoice 之类的网关），把 baseUrl 填进来。
 * PaddleOCR-VL-1.8 也走这条链：模型由设置页下载到用户目录，推理仍交给本机
 * llama.cpp / vLLM 服务；PDF 挂贴用 PaddleOCR-VL 的 `Spotting:` 任务（文字 + 8 个
 * 位置 token），普通纯文本仍可用 `OCR:`。
 * 三个端点、形状与 OpenAI 官方完全一致：
 * - TTS：`POST {baseUrl}/audio/speech` → 音频二进制（要求 response_format: 'wav'）
 * - STT：`POST {baseUrl}/audio/transcriptions`（multipart：file + model? + language?）→ `{ text }`
 * - OCR：`POST {baseUrl}/chat/completions`（视觉对话，image_url 传 data URL）→ `choices[0].message.content`
 *
 * baseUrl 约定**以 /v1 结尾**（OpenAI SDK 的惯例），三个端点都直接拼在它后面；
 * 服务需不需要鉴权由服务自己决定，apiKey 有就带 Bearer。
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

function headers(engine: CapsLocalEngine | CapsPaddleEngine): Record<string, string> {
  const out: Record<string, string> = {}
  if (engine.apiKey) out.Authorization = `Bearer ${engine.apiKey}`
  return out
}

const rootOf = (baseUrl: string): string => baseUrl.trim().replace(/\/+$/, '')

/* ---------- TTS ---------- */

export async function localTts(req: CapsTtsRequest): Promise<CapsTtsResult> {
  const engine = req.engine as CapsLocalEngine
  if (!/^https?:\/\//.test(engine.baseUrl)) return { ok: false, error: '本地适配器的 baseUrl 无效' }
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
    return { ok: false, error: err instanceof Error ? err.message : '本地服务请求失败' }
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '')
    return { ok: false, error: `本地 TTS 失败 (HTTP ${res.status})${raw ? `：${raw.slice(0, 200)}` : ''}` }
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length === 0) return { ok: false, error: '本地 TTS 返回了空音频' }
  return { ok: true, audioBase64: buf.toString('base64'), mime: 'audio/wav' }
}

/* ---------- STT ---------- */

export async function localStt(req: CapsSttRequest, wav: Buffer): Promise<CapsSttResult> {
  const engine = req.engine as CapsLocalEngine
  if (!/^https?:\/\//.test(engine.baseUrl)) return { ok: false, error: '本地适配器的 baseUrl 无效' }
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
    return { ok: false, error: err instanceof Error ? err.message : '本地服务请求失败' }
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '')
    return { ok: false, error: `本地识别失败 (HTTP ${res.status})${raw ? `：${raw.slice(0, 200)}` : ''}` }
  }
  const parsed = (await res.json().catch(() => null)) as { text?: string; duration_ms?: number } | null
  return { ok: true, text: parsed?.text ?? '' }
}

/* ---------- OCR（视觉对话） ---------- */

const OCR_PROMPT = '提取图片中的全部文字，按原始阅读顺序与换行输出纯文本，不要翻译、不要添加任何说明。'
/**
 * PaddleOCR-VL 的 **Grounded OCR / Text Spotting** 提示词：每行文字后面跟 8 个
 * `<|LOC_n|>` 位置 token（TL x/y、TR x/y、BR x/y、BL x/y，按 1000 归一化）。
 * 用 `OCR:` 只会返回纯文本，无法挂贴到 PDF 原文，所以 PDF 场景必须走这个任务。
 */
const PADDLE_OCR_PROMPT = 'Spotting:'

type ChatLogprobItem = {
  id?: number
  token?: string
  bytes?: number[]
}

/** llama.cpp 把 `<|LOC_n|>` 当特殊 token：content 里会被吞掉，只有 logprobs 里留 id */
const LOC_BASE_CACHE = new Map<string, Promise<number | null>>()

/** 问本地 tokenizer `<|LOC_0|>` 的 token id；llama.cpp 的 /tokenize 在 /v1 的上一级 */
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
 * 把 logprobs 序列还原成「文字 + `<|LOC_n|>` 标记」：
 * - 位置 token 的 bytes 为空、token 为空，只能靠 id 与 `<|LOC_0|>` 的基址差还原；
 * - 其余 token 用 bytes 拼回原文（BPE 可能把一个汉字拆成多个字节 token，必须按字节
 *   累积后再 UTF-8 解码，逐 token 解码会出现替换字符）。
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
    // EOS / 其它控制 token 不属于正文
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
  if (!/^https?:\/\//.test(engine.baseUrl)) return { ok: false, error: `${label}的 baseUrl 无效` }
  let res: Response
  try {
    res = await fetch(`${rootOf(engine.baseUrl)}/chat/completions`, {
      method: 'POST',
      headers: { ...headers(engine), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(engine.model ? { model: engine.model } : {}),
        temperature: 0,
        // grounded 模式要 logprobs：位置 token 不会出现在 content 里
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
    return { ok: false, error: err instanceof Error ? err.message : `${label}请求失败` }
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '')
    return { ok: false, error: `${label}识别失败 (HTTP ${res.status})${raw ? `：${raw.slice(0, 200)}` : ''}` }
  }
  const parsed = (await res.json().catch(() => null)) as {
    choices?: Array<{
      message?: { content?: string | Array<{ text?: string }> }
      logprobs?: { content?: ChatLogprobItem[] }
    }>
  } | null
  const content = parsed?.choices?.[0]?.message?.content
  // content 既可能是纯文本，也可能是 OpenAI 视觉消息的分段数组——两种都接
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
  return visionOcr(req.engine as CapsLocalEngine, req.imageDataUrl, OCR_PROMPT, '本地 OCR')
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
