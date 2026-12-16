/**
 * Model capability routes for WebUI mode (the desktop side goes over IPC; see electron/capabilities/index.ts).
 *
 * Shares the same dispatch implementation as the desktop side (deepseek/local/cache in electron/capabilities):
 * the server only forwards "HTTP request → dispatch call → JSON response"; the engine config is read on the
 * browser side and sent in the request body (same convention as the desktop renderer passing the engine field).
 * Result cache lives in the server data directory (userData/caps-cache), shared by users of the same WebUI.
 */

import { Hono } from 'hono'
import path from 'node:path'
import type {
  CapsFilesCreateRequest,
  CapsFilesDeleteRequest,
  CapsFilesListRequest,
  CapsOcrRequest,
  CapsSttRequest,
  CapsTtsRequest,
} from '../../shared/ipc/capabilities'
import { getUserDataDir } from '../../electron/storage/userData'
import { dispatchCapsOcr, dispatchCapsStt, dispatchCapsTts } from '../../electron/capabilities/index'
import { cacheGet, cacheSet } from '../../electron/capabilities/cache'
import { deepseekFilesCreate, deepseekFilesDelete, deepseekFilesList } from '../../electron/capabilities/deepseek'

export const capsRouter = new Hono()

const cacheRoot = (): string => path.join(getUserDataDir(), 'caps-cache')

capsRouter.post('/ocr', async (c) => {
  const body = (await c.req.json().catch(() => null)) as CapsOcrRequest | null
  if (!body?.engine) return c.json({ ok: false, error: '缺少引擎配置' })
  return c.json(await dispatchCapsOcr(body))
})

capsRouter.post('/tts', async (c) => {
  const body = (await c.req.json().catch(() => null)) as CapsTtsRequest | null
  if (!body?.engine) return c.json({ ok: false, error: '缺少引擎配置' })
  return c.json(await dispatchCapsTts(body))
})

capsRouter.post('/stt', async (c) => {
  const body = (await c.req.json().catch(() => null)) as CapsSttRequest | null
  if (!body?.engine) return c.json({ ok: false, error: '缺少引擎配置' })
  // Samples crossing JSON arrive as a plain array: restore them to Float32Array before handing them to the WAV encoder
  if (Array.isArray(body.samples)) body.samples = new Float32Array(body.samples)
  return c.json(await dispatchCapsStt(body))
})

/* ---------- Result cache (same KV directory scheme as the desktop side) ---------- */

capsRouter.get('/cache/:key', async (c) => {
  const key = c.req.param('key')
  if (!/^[0-9a-f]{64}$/.test(key)) return c.json({ ok: true, value: null })
  return c.json({ ok: true, value: await cacheGet(cacheRoot(), key) })
})

capsRouter.post('/cache', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { key?: string; value?: unknown } | null
  if (!body?.key || !/^[0-9a-f]{64}$/.test(body.key)) return c.json({ ok: false, error: '缓存键无效' })
  await cacheSet(cacheRoot(), body.key, body.value)
  return c.json({ ok: true })
})

/* ---------- Files API ---------- */

capsRouter.post('/files/list', async (c) => {
  const body = (await c.req.json().catch(() => null)) as CapsFilesListRequest | null
  if (!body?.engine?.apiKey) return c.json({ ok: false, error: '尚未配置 DeepSeek API Key' })
  return c.json(await deepseekFilesList(body))
})

capsRouter.post('/files/create', async (c) => {
  const body = (await c.req.json().catch(() => null)) as CapsFilesCreateRequest | null
  if (!body?.engine?.apiKey) return c.json({ ok: false, error: '尚未配置 DeepSeek API Key' })
  return c.json(await deepseekFilesCreate(body))
})

capsRouter.post('/files/delete', async (c) => {
  const body = (await c.req.json().catch(() => null)) as CapsFilesDeleteRequest | null
  if (!body?.engine?.apiKey) return c.json({ ok: false, error: '尚未配置 DeepSeek API Key' })
  return c.json(await deepseekFilesDelete(body))
})
