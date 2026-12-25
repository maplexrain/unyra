import path from 'node:path'
import type {
  CapsCacheGetResult,
  CapsCacheSetResult,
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
import { getUserDataDir } from '../../electron/storage/userData'
import { dispatchCapsOcr, dispatchCapsStt, dispatchCapsTts } from '../../electron/capabilities/dispatch'
import { cacheGet, cacheSet } from '../../electron/capabilities/cache'
import {
  deepseekFilesCreate,
  deepseekFilesDelete,
  deepseekFilesList,
  deepseekFilesRetrieve,
} from '../../electron/capabilities/deepseek'
import type { RpcRegister } from './types'

export interface CapabilitiesRpcHost {
  cacheRoot?: string
  ensurePaddle?: (modelDir?: string) => Promise<{ ok: boolean; error?: string }>
}

/** Register model-capability handlers shared by Electron main and the Web server. */
export function registerCapabilitiesRpc(register: RpcRegister, host: CapabilitiesRpcHost = {}): void {
  const root = host.cacheRoot ?? path.join(getUserDataDir(), 'caps-cache')

  register('caps:ocr', async (req: CapsOcrRequest): Promise<CapsOcrResult> => {
    try {
      if (!req?.engine || !req.imageDataUrl) return { ok: false, error: 'OCR request is missing the engine or the image' }
      if (req.engine.kind === 'paddle' && host.ensurePaddle) {
        const started = await host.ensurePaddle(req.engine.modelDir)
        if (!started.ok) return { ok: false, error: started.error || 'The local OCR service is not running' }
      }
      if (req.engine.kind === 'deepseek' && !req.engine.apiKey) {
        return { ok: false, error: 'DeepSeek API key is not configured (Settings → Models → Providers and models)' }
      }
      return await dispatchCapsOcr(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'OCR failed' }
    }
  })

  register('caps:tts', async (req: CapsTtsRequest): Promise<CapsTtsResult> => {
    try {
      if (!req?.engine || !req.text?.trim()) return { ok: false, error: 'TTS request is missing the engine or the text' }
      if (req.engine.kind === 'deepseek' && !req.engine.apiKey) {
        return { ok: false, error: 'DeepSeek API key is not configured (Settings → Models → Providers and models)' }
      }
      return await dispatchCapsTts(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'TTS failed' }
    }
  })

  register('caps:stt', async (req: CapsSttRequest): Promise<CapsSttResult> => {
    try {
      const samples =
        req?.samples instanceof Float32Array
          ? req.samples
          : Array.isArray(req?.samples)
            ? Float32Array.from(req.samples as unknown as number[])
            : null
      if (!req?.engine || !samples || samples.length === 0) {
        return { ok: false, error: 'Transcription request is missing the engine or the audio' }
      }
      if (req.engine.kind === 'deepseek' && !req.engine.apiKey) {
        return { ok: false, error: 'DeepSeek API key is not configured (Settings → Models → Providers and models)' }
      }
      return await dispatchCapsStt({ ...req, samples })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Transcription failed' }
    }
  })

  register('caps:cacheGet', async (key: unknown): Promise<CapsCacheGetResult> => {
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return { ok: true, value: null }
    return { ok: true, value: await cacheGet(root, key) }
  })

  register('caps:cacheSet', async (key: unknown, value: unknown): Promise<CapsCacheSetResult> => {
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) {
      return { ok: false, error: 'The cache key must be a hashKey digest' }
    }
    await cacheSet(root, key, value)
    return { ok: true }
  })

  register('caps:files:list', async (req: CapsFilesListRequest): Promise<CapsFilesListResult> => {
    try {
      if (!req?.engine?.apiKey) return { ok: false, error: 'DeepSeek API key is not configured' }
      return await deepseekFilesList(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Listing files failed' }
    }
  })

  register('caps:files:create', async (req: CapsFilesCreateRequest): Promise<CapsFilesCreateResult> => {
    try {
      if (!req?.engine?.apiKey) return { ok: false, error: 'DeepSeek API key is not configured' }
      return await deepseekFilesCreate(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Uploading the file failed' }
    }
  })

  register(
    'caps:files:retrieve',
    async (req: CapsFilesRetrieveRequest): Promise<CapsFilesRetrieveResult> => {
      try {
        if (!req?.engine?.apiKey) return { ok: false, error: 'DeepSeek API key is not configured' }
        if (!req.fileId) return { ok: false, error: 'Missing file id' }
        return await deepseekFilesRetrieve(req)
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Querying the file failed' }
      }
    },
  )

  register('caps:files:delete', async (req: CapsFilesDeleteRequest): Promise<CapsFilesDeleteResult> => {
    try {
      if (!req?.engine?.apiKey) return { ok: false, error: 'DeepSeek API key is not configured' }
      return await deepseekFilesDelete(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Deleting the file failed' }
    }
  })
}