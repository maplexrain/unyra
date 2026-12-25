import { Hono } from 'hono'
import { ORIGIN_PARAM, parseOrigin } from '../../electron/proxy-core'
import {
  getServerAllowedHosts,
  isServerOriginAllowed,
  setServerAllowedHosts,
} from '../rpc/proxyState'

export { getServerAllowedHosts, setServerAllowedHosts } from '../rpc/proxyState'

export const proxyRouter = new Hono()

proxyRouter.post('/setHosts', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { hosts?: string[] }
  setServerAllowedHosts(body.hosts ?? [])
  return c.json({ ok: true, hosts: getServerAllowedHosts() })
})

proxyRouter.get('/getHosts', (c) => {
  return c.json({ ok: true, hosts: getServerAllowedHosts() })
})

// Matches all sub-paths under /api/proxy/* and every HTTP method (POST, GET, OPTIONS, etc.)
proxyRouter.all('/*', async (c) => {
  const reqUrl = new URL(c.req.url)
  const originParam = reqUrl.searchParams.get(ORIGIN_PARAM)
  const origin = parseOrigin(originParam)

  // Strip the /api/proxy prefix
  const subPath = reqUrl.pathname.replace(/^\/api\/proxy/, '')
  const restParams = new URLSearchParams(reqUrl.searchParams)
  restParams.delete(ORIGIN_PARAM)
  const queryStr = restParams.toString()

  if (!origin) {
    return c.json({ error: 'Missing or invalid proxy target origin (__moji_origin)' }, 400)
  }

  if (!isServerOriginAllowed(origin)) {
    return c.json({ error: `Proxy target is not in the allowlist: ${origin}` }, 403)
  }

  const targetUrl = origin + (subPath || '/') + (queryStr ? '?' + queryStr : '')

  const headers = new Headers(c.req.raw.headers)
  headers.delete('host')
  headers.delete('origin')
  headers.delete('referer')
  headers.delete('content-length')
  headers.delete('accept-encoding')

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: c.req.method,
      headers,
      body: ['GET', 'HEAD'].includes(c.req.method) ? undefined : await c.req.raw.arrayBuffer(),
      redirect: 'follow',
    })

    const resHeaders = new Headers(upstreamRes.headers)
    resHeaders.delete('access-control-allow-origin')
    resHeaders.delete('content-length')
    resHeaders.delete('content-encoding')

    // Keep streaming responses (SSE / chunked transfer)
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: resHeaders,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return c.json({ error: `Proxy forwarding failed: ${msg}` }, 502)
  }
})