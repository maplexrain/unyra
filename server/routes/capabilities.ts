import { Hono } from 'hono'
import { dispatchServerRpc, registerAllServerRpc } from '../rpc'

/**
 * Legacy REST aliases for capability methods; logic lives in server/rpc/capabilities.ts and is
 * shared with Electron via the same method names.
 */
export const capsRouter = new Hono()
registerAllServerRpc()

capsRouter.post('/ocr', async (c) => {
  const body = await c.req.json().catch(() => null)
  return c.json(await dispatchServerRpc('caps:ocr', [body]))
})

capsRouter.post('/tts', async (c) => {
  const body = await c.req.json().catch(() => null)
  return c.json(await dispatchServerRpc('caps:tts', [body]))
})

capsRouter.post('/stt', async (c) => {
  const body = await c.req.json().catch(() => null)
  return c.json(await dispatchServerRpc('caps:stt', [body]))
})

capsRouter.get('/cache/:key', async (c) =>
  c.json(await dispatchServerRpc('caps:cacheGet', [c.req.param('key')])),
)

capsRouter.post('/cache', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { key?: string; value?: unknown } | null
  return c.json(await dispatchServerRpc('caps:cacheSet', [body?.key, body?.value]))
})

capsRouter.post('/files/list', async (c) => {
  const body = await c.req.json().catch(() => null)
  return c.json(await dispatchServerRpc('caps:files:list', [body]))
})

capsRouter.post('/files/create', async (c) => {
  const body = await c.req.json().catch(() => null)
  return c.json(await dispatchServerRpc('caps:files:create', [body]))
})

capsRouter.post('/files/retrieve', async (c) => {
  const body = await c.req.json().catch(() => null)
  return c.json(await dispatchServerRpc('caps:files:retrieve', [body]))
})

capsRouter.post('/files/delete', async (c) => {
  const body = await c.req.json().catch(() => null)
  return c.json(await dispatchServerRpc('caps:files:delete', [body]))
})