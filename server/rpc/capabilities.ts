import path from 'node:path'
import type {
  CapsFileEntry,
  CapsFilesCreateRequest,
  CapsFilesDeleteRequest,
  CapsFilesListRequest,
  CapsFilesRetrieveRequest,
  CapsOcrRequest,
  CapsSttRequest,
  CapsTtsRequest,
} from '../../shared/ipc/capabilities'
import { getUserDataDir } from '../../electron/storage/userData'
import { dispatchCapsOcr, dispatchCapsStt, dispatchCapsTts } from '../../electron/capabilities/dispatch'
import { cacheGet, cacheSet } from '../../electron/capabilities/cache'
import {
  deepseekFilesCreate,
  deepseekFilesDelete,
  deepseekFilesList,
} from '../../electron/capabilities/deepseek'
import { registerServerRpc } from './registry'

const cacheRoot = (): string => path.join(getUserDataDir(), 'caps-cache')
const CACHE_KEY_RE = /^[0-9a-f]{64}$/

export function registerCapabilitiesRpc(): void {
  registerServerRpc('caps:ocr', async (req: CapsOcrRequest) => {
    if (!req?.engine) return { ok: false, error: '缺少引擎配置' }
    return dispatchCapsOcr(req)
  })

  registerServerRpc('caps:tts', async (req: CapsTtsRequest) => {
    if (!req?.engine) return { ok: false, error: '缺少引擎配置' }
    return dispatchCapsTts(req)
  })

  registerServerRpc('caps:stt', async (req: CapsSttRequest) => {
    if (!req?.engine) return { ok: false, error: '缺少引擎配置' }
    const samples = Array.isArray(req.samples) ? new Float32Array(req.samples) : req.samples
    return dispatchCapsStt({ ...req, samples })
  })

  registerServerRpc('caps:cacheGet', async (key: unknown) => {
    const k = String(key ?? '')
    if (!CACHE_KEY_RE.test(k)) return { ok: true, value: null }
    return { ok: true, value: await cacheGet(cacheRoot(), k) }
  })

  registerServerRpc('caps:cacheSet', async (key: unknown, value: unknown) => {
    const k = String(key ?? '')
    if (!CACHE_KEY_RE.test(k)) return { ok: false, error: '缓存键无效' }
    await cacheSet(cacheRoot(), k, value)
    return { ok: true }
  })

  registerServerRpc('caps:files:list', async (req: CapsFilesListRequest) => {
    if (!req?.engine?.apiKey) return { ok: false, error: '尚未配置 DeepSeek API Key' }
    return deepseekFilesList(req)
  })

  registerServerRpc('caps:files:create', async (req: CapsFilesCreateRequest) => {
    if (!req?.engine?.apiKey) return { ok: false, error: '尚未配置 DeepSeek API Key' }
    return deepseekFilesCreate(req)
  })

  registerServerRpc('caps:files:retrieve', async (req: CapsFilesRetrieveRequest) => {
    try {
      if (!req?.engine?.apiKey) return { ok: false, error: '尚未配置 DeepSeek API Key' }
      if (!req.fileId) return { ok: false, error: '缺少文件 ID' }
      const res = await fetch(`https://api.deepseek.com/files/${encodeURIComponent(req.fileId)}`, {
        headers: { Authorization: `Bearer ${req.engine.apiKey}` },
      })
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
      const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (!parsed?.id) return { ok: false, error: '响应缺少文件对象' }
      const file: CapsFileEntry = {
        id: String(parsed.id),
        object: String(parsed.object ?? 'file'),
        bytes: Number(parsed.bytes ?? 0),
        created_at: Number(parsed.created_at ?? 0),
        filename: String(parsed.filename ?? ''),
        purpose: String(parsed.purpose ?? ''),
        ...(typeof parsed.expires_at === 'number' ? { expires_at: parsed.expires_at } : {}),
      }
      return { ok: true, file }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '查询文件失败' }
    }
  })

  registerServerRpc('caps:files:delete', async (req: CapsFilesDeleteRequest) => {
    if (!req?.engine?.apiKey) return { ok: false, error: '尚未配置 DeepSeek API Key' }
    return deepseekFilesDelete(req)
  })
}