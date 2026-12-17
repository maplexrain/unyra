import { Hono } from 'hono'
import { fetchPage } from '../../electron/web'
import { dispatchServerRpc, registerAllServerRpc } from '../rpc'

export const noticeRouter = new Hono()
registerAllServerRpc()

noticeRouter.get('/get', async (c) => c.json(await dispatchServerRpc('notice:get', [])))

noticeRouter.post('/set', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return c.json(await dispatchServerRpc('notice:set', [body]))
})

noticeRouter.post('/fetch', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { url?: string }
  const url = body.url
  if (!url) return c.json({ ok: false, error: 'missing url' }, 400)
  const res = await fetchPage(url)
  return c.json(res)
})