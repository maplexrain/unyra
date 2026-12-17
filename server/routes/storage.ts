import { Hono } from 'hono'
import { dispatchServerRpc, registerAllServerRpc } from '../rpc'

/** Legacy REST aliases for the storage domain; all logic lives in server/rpc/storage.ts. */
export const storageRouter = new Hono()
registerAllServerRpc()

storageRouter.get('/info', async (c) => c.json(await dispatchServerRpc('storage:info', [])))

storageRouter.post('/pickRoot', async (c) => c.json(await dispatchServerRpc('storage:pickRoot', [])))

storageRouter.post('/setRoot', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:setRoot', [body.dir]))
})

storageRouter.post('/list', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:list', [body.rel]))
})

storageRouter.post('/read', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:read', [body.rel]))
})

storageRouter.post('/write', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:write', [body.rel, body.content]))
})

storageRouter.post('/writeAtomic', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:write', [body.rel, body.content]))
})

storageRouter.post('/move', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:move', [body.from, body.to]))
})

storageRouter.post('/copy', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:copy', [body.from, body.to]))
})

storageRouter.post('/remove', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:remove', [body.rel]))
})

storageRouter.post('/mkdir', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:mkdir', [body.rel]))
})

storageRouter.post('/readYaml', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:readYaml', [body.rel]))
})

storageRouter.post('/writeYaml', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:writeYaml', [body.rel, body.data]))
})

storageRouter.get('/readSession', async (c) => c.json(await dispatchServerRpc('storage:readSession', [])))

storageRouter.post('/writeSession', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:writeSession', [body.data]))
})

storageRouter.post('/readImage', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:readImage', [body.rel]))
})

storageRouter.post('/writeImage', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:writeImage', [body.rel, body.dataUrl]))
})

storageRouter.post('/readBinary', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:readBinary', [body.rel]))
})

storageRouter.post('/writeBinary', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('storage:writeBinary', [body.rel, body.dataUrl]))
})

storageRouter.post('/flush', async (c) => {
  const body = await c.req.json().catch(() => [])
  return c.json(await dispatchServerRpc('storage:flush', [body]))
})

storageRouter.post('/ws/watch', async (c) => {
  const body = await c.req.json().catch(() => [])
  return c.json(await dispatchServerRpc('ws:watch', [body]))
})