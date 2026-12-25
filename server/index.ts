import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { initWebSocketServer } from './ws'
import { storageRouter } from './routes/storage'
import { capsRouter } from './routes/capabilities'
import { proxyRouter } from './routes/proxy'
import { baseRouter } from './routes/base'
import { mcpRouter } from './routes/mcp'
import { webRouter } from './routes/web'
import { noticeRouter } from './routes/notice'
import { guardRouter } from './routes/guard'
import { audioRouter } from './routes/audio'
import { toolsRouter } from './routes/tools'
import { rpcRouter } from './routes/rpc'
import { getUserDataDir } from '../electron/storage/userData'

const app = new Hono()

// Allow cross-origin calls from the Vite dev port (5173) during development
app.use('*', cors({
  origin: (origin) => origin || '*',
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['*'],
  exposeHeaders: ['*'],
  maxAge: 86400,
}))

// Mount API sub-routers
app.route('/api/rpc', rpcRouter)
app.route('/api/storage', storageRouter)
app.route('/api/caps', capsRouter)
app.route('/api/proxy', proxyRouter)
app.route('/api/base', baseRouter)
app.route('/api/mcp', mcpRouter)
app.route('/api/web', webRouter)
app.route('/api/notice', noticeRouter)
app.route('/api/guard', guardRouter)
app.route('/api/audio', audioRouter)
app.route('/api/tools', toolsRouter)

// System and health check endpoints
app.get('/api/health', (c) => {
  return c.json({
    status: 'ok',
    version: '0.6.5-web',
    mode: 'web-server',
    userDataDir: getUserDataDir(),
  })
})

// Static asset hosting for production mode (dist directory)
const distDir = path.resolve(process.cwd(), 'dist')
if (existsSync(distDir)) {
  app.use('/*', serveStatic({ root: './dist' }))
  // SPA fallback: any route that misses a static file falls back to index.html
  app.get('*', serveStatic({ path: './dist/index.html' }))
}

const PORT = Number(process.env.PORT) || 3800
const HOST = process.env.HOST || '0.0.0.0'

export function startWebServer(port = PORT, host = HOST) {
  const server = serve({
    fetch: app.fetch,
    port,
    hostname: host,
  }, (info) => {
    console.log(`\n======================================================`)
    console.log(`🚀 Unyra · local WebUI microservice started`)
    console.log(`👉 Local access: http://localhost:${info.port}`)
    console.log(`📁 Data directory: ${getUserDataDir()}`)
    console.log(`======================================================\n`)
  })

  // Mount the WebSocket realtime event channel
  initWebSocketServer(server as unknown as import('node:http').Server)

  return server
}

// Auto-start when executed directly as the main script
if (process.argv[1] && (process.argv[1].endsWith('server/index.ts') || process.argv[1].includes('index.cjs'))) {
  startWebServer()
}
