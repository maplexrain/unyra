/**
 * This file owns the IPC contract for the **model capabilities** channel group: TTS, STT and OCR
 * requests once configured under Settings → Models → Capabilities, the generic KV result cache,
 * and the four Files API endpoints (see electron/capabilities/).
 *
 * These capabilities used to be built-in plugins (local model download + on-device inference).
 * On 2026-11-14 they moved into the model system. A capability can be served three ways: DeepSeek
 * official (reuses the provider API key, same source as web search), a local adapter (an
 * OpenAI-compatible service the user runs), or PaddleOCR-VL-1.8 (model and llama.cpp runtime are
 * downloaded on demand into the user directory and the app starts a local service). No model is
 * ever bundled into the installer.
 *
 * All network calls happen in the main process (or the WebUI's self-hosted server): the renderer
 * CSP cannot reach the internet, and multipart forms plus binary audio are far easier to send from
 * the main process. The old plugin-era voice / tts model-download contract retired together with
 * the old inference stack; PaddleOCR-VL download and directory state are listed separately in the
 * paddle section below and do not reuse the old ocr-models shape.
 */

/* ---------- OCR text-layer shapes (formerly shared/ipc/ocr.ts, unchanged) ---------- */

export interface OcrBBox {
  /** Normalized 0–1 coordinates relative to page width and height */
  x: number
  y: number
  width: number
  height: number
}

export interface OcrWordItem {
  text: string
  bbox: OcrBBox
  confidence?: number
}

export interface OcrLineItem {
  text: string
  bbox: OcrBBox
  words?: OcrWordItem[]
  confidence?: number
  /** The box was snapped to canvas ink (Paddle Spotting): font size is derived from ink height, so it is not a line box */
  inkBox?: boolean
}

export interface OcrPageResult {
  page: number
  lines: OcrLineItem[]
  fullText: string
  modelId: string
  createdAt: number
  /** Raw engine response (grounding markers kept verbatim): used to diagnose parse failures when a box will not stick */
  rawOcrText?: string
}

/* ---------- Engine descriptor: which provider a capability call goes to ---------- */

/** DeepSeek official: reuses the DeepSeek provider API key (same source as web search); endpoint pinned to api.deepseek.com */
export interface CapsDeepseekEngine {
  kind: 'deepseek'
  apiKey: string
}

/**
 * Local adapter: an **OpenAI-compatible service** the user runs themselves.
 * The app ships no model and no downloader — the adapter contract is three endpoints:
 * - TTS: `POST {baseUrl}/audio/speech`, JSON `{ model?, input, voice?, response_format? }` → audio bytes
 * - STT: `POST {baseUrl}/audio/transcriptions`, multipart `file` (16-bit PCM WAV) + `model?` + `language?` → `{ text }`
 * - OCR: `POST {baseUrl}/chat/completions`, vision chat (image_url as a data URL) → `choices[0].message.content` is the text
 */
export interface CapsLocalEngine {
  kind: 'local'
  baseUrl: string
  apiKey?: string
  model?: string
  /** Voice for local TTS (the OpenAI-compatible `voice` field, passed through as-is) */
  voice?: string
}

/**
 * OS built-in engine (Windows.Media.Ocr, Windows only): fully offline and free. It returns visual
 * lines with word-level boxes; its language follows the system locale (without a language pack the
 * main process returns an explicit error).
 */
export interface CapsSystemEngine {
  kind: 'system'
}

/**
 * PaddleOCR-VL-1.8: a local GGUF model downloaded after the user picks a directory. The model and
 * the llama.cpp runtime are downloaded into that directory and the app launches a local
 * OpenAI-compatible service; OCR requests still go through the standard `/chat/completions`.
 * modelDir travels with the engine so the main process can start the service on its own.
 */
export interface CapsPaddleEngine {
  kind: 'paddle'
  modelDir?: string
  baseUrl: string
  apiKey?: string
  model?: string
}

export type CapsEngine = CapsDeepseekEngine | CapsLocalEngine | CapsSystemEngine | CapsPaddleEngine

/* ---------- PaddleOCR-VL local model: directory, status, download progress ---------- */

export interface CapsPaddleFileStatus {
  name: string
  bytes: number
  totalBytes: number
  complete: boolean
}

export interface CapsPaddleRuntimeStatus {
  installed: boolean
  /** Prefer Vulkan, fall back to CPU when it fails or is missing */
  kind?: 'vulkan' | 'cpu'
  version?: string
  path?: string
}

export type CapsPaddleServiceState = 'stopped' | 'starting' | 'running' | 'error'

export interface CapsPaddleServiceStatus {
  state: CapsPaddleServiceState
  baseUrl: string
  model: string
  pid?: number
  error?: string
}

export interface CapsPaddleModelStatus {
  dir: string
  installed: boolean
  bytes: number
  totalBytes: number
  files: CapsPaddleFileStatus[]
  runtime: CapsPaddleRuntimeStatus
  service: CapsPaddleServiceStatus
  /**
   * The download job currently running in the background. Only one runs per process; the settings
   * page reads it to restore progress and the cancel entry after a remount, without depending on
   * the component that started the download still being alive.
     */
  download?: CapsPaddleProgress
  /** Why the last background download failed (shown only for the same directory; cancelling is not a failure) */
  downloadError?: string
}

export interface CapsPaddlePickResult {
  canceled: boolean
  dir: string | null
}

export interface CapsPaddleDownloadResult {
  ok: boolean
  status?: CapsPaddleModelStatus
  error?: string
}

export interface CapsPaddleServiceResult {
  ok: boolean
  status?: CapsPaddleModelStatus
  error?: string
}

export interface CapsPaddleProgress {
  dir: string
  file: string
  received: number
  total: number
  percent: number
  note?: string
}

/* ---------- OCR: one page per image, DeepSeek endpoint POST /v1/tools/ocr (multipart) ---------- */

export type CapsOcrPurpose = 'text_recognition' | 'rich_layout_recognition'

export interface CapsOcrRequest {
  /** Canvas screenshot as a data URL (image/jpeg etc.; the main process extracts the bytes and uploads them as multipart) */
  imageDataUrl: string
  purpose: CapsOcrPurpose
  engine: CapsEngine
}

export interface CapsOcrResult {
  ok: boolean
  /** Full-page recognized text (DeepSeek returns pages[0].text; the system path joins line texts) */
  text?: string
  /** System engine path: the main process produces line-level structure (word-level bboxes) so the renderer does not parse */
  lines?: OcrLineItem[]
  error?: string
}

/* ---------- TTS: DeepSeek endpoint POST /v1/tools/tts (JSON, streamed audio) ---------- */

export interface CapsTtsRequest {
  text: string
  /** DeepSeek voices (stella = female, tide = male); the local adapter receives the raw `voice` field */
  voiceId?: string
  engine: CapsEngine
}

export interface CapsTtsResult {
  ok: boolean
  /** Base64 of the audio bytes (wav); the renderer turns it into a data URL for the player */
  audioBase64?: string
  mime?: string
  error?: string
}

/* ---------- STT: DeepSeek endpoint POST /v1/tools/asr (multipart, 16-bit PCM WAV) ---------- */

export interface CapsSttRequest {
  /** 16 kHz mono PCM samples (recorded segment trimmed, then sent whole — same source as the old voice:transcribe) */
  samples: Float32Array
  sampleRate: number
  /** Language hint (passed to `language` on /audio/transcriptions by the local adapter; DeepSeek has no such parameter and ignores it) */
  language?: string
  engine: CapsEngine
}

export interface CapsSttResult {
  ok: boolean
  text?: string
  durationMs?: number
  error?: string
}

/* ---------- Generic KV result cache (the 'do not pay twice' layer for metered capabilities) ---------- */

/**
 * The cache is accounted for entirely in the renderer (the caller builds the key: capability +
 * engine fingerprint + content fingerprint). The main process only stores a directory of JSON
 * files and evicts the oldest entries by total size. OCR page text, TTS audio (base64) and STT
 * segment text all travel through this channel.
 */
export type CapsCacheGetResult = { ok: true; value: unknown } | { ok: false; error?: string }
export type CapsCacheSetResult = { ok: true } | { ok: false; error?: string }

/* ---------- Files API (optional, behind a provider advanced setting) ---------- */

export type CapsFilePurpose = 'user_data' | 'text_recognition' | 'rich_layout_recognition'

/** DeepSeek file object (the data element of GET /files and POST /files) */
export interface CapsFileEntry {
  id: string
  object: string
  bytes: number
  created_at: number
  filename: string
  purpose: string
  expires_at?: number
}

export interface CapsFilesCreateRequest {
  /** File bytes (base64; the main process decodes to a Buffer before the multipart upload) */
  dataBase64: string
  filename: string
  purpose: CapsFilePurpose
  /** Expiry in seconds (3600–2592000); omitted means it never expires */
  expiresAfterSeconds?: number
  engine: CapsDeepseekEngine
}

export type CapsFilesCreateResult = { ok: true; file: CapsFileEntry } | { ok: false; error: string }

export interface CapsFilesListRequest {
  purpose?: CapsFilePurpose
  limit?: number
  engine: CapsDeepseekEngine
}

export type CapsFilesListResult =
  | { ok: true; files: CapsFileEntry[]; hasMore?: boolean }
  | { ok: false; error: string }

export type CapsFilesDeleteRequest = { fileId: string; engine: CapsDeepseekEngine }
export type CapsFilesDeleteResult = { ok: true; deleted: boolean } | { ok: false; error: string }

/** Single lookup via GET /files/:id */
export type CapsFilesRetrieveRequest = { fileId: string; engine: CapsDeepseekEngine }
export type CapsFilesRetrieveResult = { ok: true; file: CapsFileEntry } | { ok: false; error: string }
