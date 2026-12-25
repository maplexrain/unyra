import { Hono } from 'hono'
import { captureDesktopScreen } from '../rpc/screenCapture'

export const toolsRouter = new Hono()

toolsRouter.get('/capture-screen', async (c) => c.json(await captureDesktopScreen()))

toolsRouter.get('/record', (c) => {
  return c.json({ ok: false, message: 'The screen recorder is a placeholder and not implemented yet' })
})