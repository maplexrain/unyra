import { Hono } from 'hono'
import { dispatchServerRpc, registerAllServerRpc } from '../rpc'

/** Legacy REST aliases for base.files / base.process; all logic lives in server/rpc/base.ts. */
export const baseRouter = new Hono()
registerAllServerRpc()

// ---------- Real filesystem API ----------

baseRouter.post('/files/read', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:files:read', [body.path, body.opts]))
})

baseRouter.post('/files/write', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:files:write', [body.path, body.content, body.opts]))
})

baseRouter.post('/files/edit', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:files:edit', [body.path, body.opts]))
})

baseRouter.post('/files/list', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:files:list', [body.path]))
})

baseRouter.post('/files/stat', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:files:stat', [body.path]))
})

baseRouter.post('/files/mkdir', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:files:mkdir', [body.path]))
})

baseRouter.post('/files/copy', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:files:copy', [body.from, body.to, body.opts]))
})

baseRouter.post('/files/move', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:files:move', [body.from, body.to]))
})

baseRouter.post('/files/delete', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:files:delete', [body.path]))
})

// ---------- Managed subprocess API ----------

baseRouter.post('/process/create', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:process:create', [body.opts]))
})

baseRouter.post('/process/start', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:process:start', [body.id]))
})

baseRouter.post('/process/status', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:process:status', [body.id]))
})

baseRouter.post('/process/output', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:process:output', [body.id, body.opts]))
})

baseRouter.post('/process/wait', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:process:wait', [body.id, body.opts]))
})

baseRouter.post('/process/run', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:process:run', [body.opts]))
})

baseRouter.post('/process/stop', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:process:stop', [body.id, body.opts]))
})

baseRouter.get('/process/list', async (c) => c.json(await dispatchServerRpc('base:process:list', [])))

baseRouter.post('/process/get', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:process:get', [body.id]))
})

baseRouter.post('/process/delete', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('base:process:delete', [body.id]))
})

// ---------- Permission whitelist sync ----------

baseRouter.post('/permissions/sync', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  void body
  return c.json({ ok: true })
})