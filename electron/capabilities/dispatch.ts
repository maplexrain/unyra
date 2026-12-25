/**
 * Pure capability dispatch shared by the Electron IPC layer and the Web RPC server.
 * Kept free of Electron imports so the server bundle can load it in plain Node.js.
 */

import type {
  CapsOcrRequest,
  CapsOcrResult,
  CapsSttRequest,
  CapsSttResult,
  CapsTtsRequest,
  CapsTtsResult,
} from '../../shared/ipc/capabilities'
import { deepseekAsr, deepseekOcr, deepseekTts } from './deepseek'
import { localOcr, localStt, localTts, paddleOcr } from './local'
import { systemOcr } from './system'
import { encodeWavFromFloat32 } from './wav'

export async function dispatchCapsOcr(req: CapsOcrRequest): Promise<CapsOcrResult> {
  if (req.engine.kind === 'system') {
    const r = await systemOcr(req.imageDataUrl)
    if (r.lines.length > 0) return { ok: true as const, text: r.fullText, lines: r.lines }
    return { ok: false as const, error: r.rawOcrText ?? 'The system OCR recognized no text' }
  }
  if (req.engine.kind === 'paddle') return paddleOcr(req)
  return req.engine.kind === 'deepseek' ? deepseekOcr(req) : localOcr(req)
}

export async function dispatchCapsTts(req: CapsTtsRequest): Promise<CapsTtsResult> {
  return req.engine.kind === 'deepseek' ? deepseekTts(req) : localTts(req)
}

export async function dispatchCapsStt(req: CapsSttRequest): Promise<CapsSttResult> {
  const wav = encodeWavFromFloat32(req.samples, req.sampleRate || 16_000)
  return req.engine.kind === 'deepseek' ? deepseekAsr(req, wav) : localStt(req, wav)
}