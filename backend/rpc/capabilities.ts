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
      if (!req?.engine || !req.imageDataUrl) return { ok: false, error: 'OCR 请求缺少引擎或图像' }
      if (req.engine.kind === 'paddle' && host.ensurePaddle) {
        const started = await host.ensurePaddle(req.engine.modelDir)
        if (!started.ok) return { ok: false, error: started.error || '本地 OCR 服务未启动' }
      }
      if (req.engine.kind === 'deepseek' && !req.engine.apiKey) {
        return { ok: false, error: '尚未配置 DeepSeek API Key（设置 → 模型 → 提供商与模型）' }
      }
      return await dispatchCapsOcr(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'OCR 失败' }
    }
  })

  register('caps:tts', async (req: CapsTtsRequest): Promise<CapsTtsResult> => {
    try {
      if (!req?.engine || !req.text?.trim()) return { ok: false, error: 'TTS 请求缺少引擎或文本' }
      if (req.engine.kind === 'deepseek' && !req.engine.apiKey) {
        return { ok: false, error: '尚未配置 DeepSeek API Key（设置 → 模型 → 提供商与模型）' }
      }
      return await dispatchCapsTts(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'TTS 失败' }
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
        return { ok: false, error: '识别请求缺少引擎或音频' }
      }
      if (req.engine.kind === 'deepseek' && !req.engine.apiKey) {
        return { ok: false, error: '尚未配置 DeepSeek API Key（设置 → 模型 → 提供商与模型）' }
      }
      return await dispatchCapsStt({ ...req, samples })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '识别失败' }
    }
  })

  register('caps:cacheGet', async (key: unknown): Promise<CapsCacheGetResult> => {
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return { ok: true, value: null }
    return { ok: true, value: await cacheGet(root, key) }
  })

  register('caps:cacheSet', async (key: unknown, value: unknown): Promise<CapsCacheSetResult> => {
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) {
      return { ok: false, error: '缓存键必须是 hashKey 的产物' }
    }
    await cacheSet(root, key, value)
    return { ok: true }
  })

  register('caps:files:list', async (req: CapsFilesListRequest): Promise<CapsFilesListResult> => {
    try {
      if (!req?.engine?.apiKey) return { ok: false, error: '尚未配置 DeepSeek API Key' }
      return await deepseekFilesList(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '列出文件失败' }
    }
  })

  register('caps:files:create', async (req: CapsFilesCreateRequest): Promise<CapsFilesCreateResult> => {
    try {
      if (!req?.engine?.apiKey) return { ok: false, error: '尚未配置 DeepSeek API Key' }
      return await deepseekFilesCreate(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '上传文件失败' }
    }
  })

  register(
    'caps:files:retrieve',
    async (req: CapsFilesRetrieveRequest): Promise<CapsFilesRetrieveResult> => {
      try {
        if (!req?.engine?.apiKey) return { ok: false, error: '尚未配置 DeepSeek API Key' }
        if (!req.fileId) return { ok: false, error: '缺少文件 ID' }
        return await deepseekFilesRetrieve(req)
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : '查询文件失败' }
      }
    },
  )

  register('caps:files:delete', async (req: CapsFilesDeleteRequest): Promise<CapsFilesDeleteResult> => {
    try {
      if (!req?.engine?.apiKey) return { ok: false, error: '尚未配置 DeepSeek API Key' }
      return await deepseekFilesDelete(req)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '删除文件失败' }
    }
  })
}