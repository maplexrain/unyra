import { Hono } from 'hono'
import { cleanupMcpConnections } from '../../electron/base/mcp'
import { dispatchServerRpc, registerAllServerRpc } from '../rpc'

/** Legacy REST aliases for MCP calls; dispatch goes through the shared base:mcp:call handler. */
export const mcpRouter = new Hono()
registerAllServerRpc()

mcpRouter.post('/discover', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { server?: unknown }
  if (!body.server) return c.json({ ok: false, error: '缺少 MCP 服务器配置' })
  return c.json(await dispatchServerRpc('base:mcp:call', [{ config: body.server, method: 'tools' }]))
})

mcpRouter.post('/call', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    server?: unknown
    tool?: string
    args?: unknown
  }
  if (!body.server || !body.tool) return c.json({ ok: false, error: '缺少 MCP 服务器或工具名' })
  return c.json(
    await dispatchServerRpc('base:mcp:call', [
      {
        config: body.server,
        method: 'callTool',
        params: { name: body.tool, arguments: body.args ?? {} },
      },
    ]),
  )
})

mcpRouter.post('/stop', (c) => {
  cleanupMcpConnections()
  return c.json({ ok: true })
})