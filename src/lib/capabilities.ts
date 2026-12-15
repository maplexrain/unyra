/**
 * Facade for capability integrations: reads the 'Settings → Model → Capabilities' config, decides
 * whether each capability is enabled, and assembles the config into the engine description the main
 * process understands (CapsEngine in shared/ipc/capabilities).
 *
 * Why this layer exists: the call sites (PDF text layer, recording session, TTS adapter) should
 * not each dig through the shape of the AI settings — they only ask three questions:
 *   'is this capability on', 'which engine is it', 'are the engine's parameters complete'.
 * DeepSeek mode reuses the DeepSeek provider's API key (same source as web search; see
 * findReferencedDeepSeekKey in ai/settings); local mode uses the user's self-hosted service address.
 * A missing key / address means it is not on — when a call site gets a null engine it prompts the
 * user to configure it in settings, instead of sending a request that will fail.
 */

import { findReferencedDeepSeekKey, loadAiSettings, subscribeAiSettings } from '../ai/settings'
import {
  DEFAULT_CAPABILITIES,
  type AiCapabilities,
  type LocalServiceConfig,
  type PaddleOcrConfig,
} from '../ai/capabilitySettings'
import { PADDLE_OCR_SERVED_MODEL } from '../../shared/paddleOcr'
import type { CapsEngine } from '../../shared/ipc'

export function loadCapabilities(settings = loadAiSettings()): AiCapabilities {
  return settings.capabilities ?? DEFAULT_CAPABILITIES
}

/** Subscribe to capability config changes (forwarded from the AI settings subscription hook; the capabilities live in the ai slice) */
export function subscribeCapabilities(listener: () => void): () => void {
  return subscribeAiSettings(listener)
}

/**
 * One mode + local config → the engine description the main process understands; null when parameters
 * are incomplete. In DeepSeek mode the key comes from the configured DeepSeek provider (the only
 * place where the user enters a key).
 */
export function capsEngineFor(mode: 'deepseek' | 'local', local?: LocalServiceConfig): CapsEngine | null {
  if (mode === 'deepseek') {
    const key = findReferencedDeepSeekKey()?.apiKey ?? ''
    return key ? { kind: 'deepseek', apiKey: key } : null
  }
  const baseUrl = local?.baseUrl?.trim()
  return baseUrl && /^https?:\/\//.test(baseUrl)
    ? { kind: 'local', baseUrl: baseUrl.replace(/\/+$/, ''), ...(local?.apiKey ? { apiKey: local.apiKey } : {}), ...(local?.model ? { model: local.model } : {}), ...(local?.voice ? { voice: local.voice } : {}) }
    : null
}

/* ---------- OCR ---------- */

/** PaddleOCR-VL local service engine; missing model directory or invalid address both count as unconfigured */
function paddleEngineFor(paddle?: PaddleOcrConfig): CapsEngine | null {
  const baseUrl = paddle?.baseUrl?.trim().replace(/\/+$/, '')
  if (!paddle?.modelDir?.trim() || !baseUrl || !/^https?:\/\//.test(baseUrl)) return null
  return {
    kind: 'paddle',
    modelDir: paddle.modelDir.trim(),
    baseUrl,
    ...(paddle.apiKey ? { apiKey: paddle.apiKey } : {}),
    model: paddle.model?.trim() || PADDLE_OCR_SERVED_MODEL,
  }
}

export function capsOcrOn(): boolean {
  const caps = loadCapabilities()
  // The system mode has no local parameters to configure (Windows built-in OCR); it works on integration.
  if (caps.ocr.mode === 'system') return true
  if (caps.ocr.mode === 'paddle') return paddleEngineFor(caps.ocr.paddle) !== null
  return caps.ocr.mode !== 'off' && capsEngineFor(caps.ocr.mode, caps.ocr.local) !== null
}

/** OCR engine and tier; null when off / incomplete */
export function ocrEngineOf(): { engine: CapsEngine; purpose: 'text_recognition' | 'rich_layout_recognition' } | null {
  const caps = loadCapabilities()
  if (caps.ocr.mode === 'off') return null
  if (caps.ocr.mode === 'system') return { engine: { kind: 'system' }, purpose: caps.ocr.purpose }
  if (caps.ocr.mode === 'paddle') {
    const engine = paddleEngineFor(caps.ocr.paddle)
    return engine ? { engine, purpose: caps.ocr.purpose } : null
  }
  const engine = capsEngineFor(caps.ocr.mode, caps.ocr.local)
  return engine ? { engine, purpose: caps.ocr.purpose } : null
}

/** OCR integrated but parameters incomplete (DeepSeek key missing / local address missing / model directory not selected): call sites prompt to go to settings based on this */
export function ocrNeedsConfig(): boolean {
  const caps = loadCapabilities()
  if (caps.ocr.mode === 'system') return false
  if (caps.ocr.mode === 'paddle') return paddleEngineFor(caps.ocr.paddle) === null
  return caps.ocr.mode !== 'off' && capsEngineFor(caps.ocr.mode, caps.ocr.local) === null
}

/* ---------- STT ---------- */

export function capsSttOn(): boolean {
  const caps = loadCapabilities()
  return caps.stt.mode !== 'off' && capsEngineFor(caps.stt.mode, caps.stt.local) !== null
}

/** STT engine and recognition language; null when off / incomplete */
export function sttEngineOf(): { engine: CapsEngine; language: string } | null {
  const caps = loadCapabilities()
  if (caps.stt.mode === 'off') return null
  const engine = capsEngineFor(caps.stt.mode, caps.stt.local)
  return engine ? { engine, language: caps.stt.language || 'auto' } : null
}

/* ---------- TTS ---------- */

export type CapsTtsMode = 'system' | 'deepseek' | 'local' | 'off'

export function ttsModeOf(): CapsTtsMode {
  return loadCapabilities().tts.mode
}

/** TTS engine and voice; null for system/off or incomplete config */
export function ttsEngineOf(): { engine: CapsEngine; voiceId?: string } | null {
  const caps = loadCapabilities()
  if (caps.tts.mode !== 'deepseek' && caps.tts.mode !== 'local') return null
  const engine = capsEngineFor(caps.tts.mode, caps.tts.local)
  return engine ? { engine, voiceId: caps.tts.voiceId } : null
}
