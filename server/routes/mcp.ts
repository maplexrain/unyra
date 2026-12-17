import { Hono } from 'hono'
import { cleanupMcpConnections, mcpCall } from '../../electron/base/mcp'
import type { McpServerConfig } from '../../shared/ipc/mcp'

/** Legacy REST aliases for MCP calls; the typed bridge uses the RPC layer instead. */
export const mcpRouter = new Hono()

mcpRouter.post('/discover', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { server?: McpServerConfig }
  if (!body.server?.id) return c.json({ ok: false, error: '缺少 MCP 服务器配置' })
  return c.json(await mcpCall({ config: body.server, method: 'tools' }))
})

mcpRouter.post('/call', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    server?: McpServerConfig
    tool?: string
    args?: unknown
  }
  if (!body.server?.id || !body.tool) return c.json({ ok: false, error: '缺少 MCP 服务器或工具名' })
  return c.json(
    await mcpCall({
      config: body.server,
      method: 'callTool',
      params: { name: body.tool, arguments: body.args ?? {} },
    }),
  )
})

mcpRouter.post('/stop', (c) => {
  cleanupMcpConnections()
  return c.json({ ok: true })
})