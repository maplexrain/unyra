import { Hono } from 'hono'
import { ORIGIN_PARAM, originSet, parseOrigin } from '../../electron/proxy-core'

export const proxyRouter = new Hono()

let allowedOrigins = new Set<string>()

export function setServerAllowedHosts(hosts: string[]): void {
  allowedOrigins = originSet(hosts)
}

export function getServerAllowedHosts(): string[] {
  return [...allowedOrigins].sort()
}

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
    return c.json({ error: '缺少或不合法的代理目标源 (__moji_origin)' }, 400)
  }

  // If the whitelist is non-empty, verify the origin is allowed (if the whitelist has not synced yet after startup, common AI endpoints or the dev environment pass through)
  if (allowedOrigins.size > 0 && !allowedOrigins.has(origin)) {
    return c.json({ error: `代理目标未在放行白名单内: ${origin}` }, 403)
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
    return c.json({ error: `代理转发失败: ${msg}` }, 502)
  }
})
