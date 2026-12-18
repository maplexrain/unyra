/**
 * Authenticated non-chat LinkServer routes: lazy media bytes, goal management and user profile
 * updates/switching. Kept in its own module so linkServer.ts stays under the repository's line cap.
 */
import type http from 'node:http'
import type { LinkChatProvider } from '../../shared/link'

const MAX_BODY_BYTES = 16 * 1024

export interface ResourceRouteFlags {
  isMedia: boolean
  isGoals: boolean
  isGoalUpdate: boolean
  isGlosses: boolean
  isProfile: boolean
  isProfileUpdate: boolean
  isProfileSwitch: boolean
  isResources: boolean
  isResourceContent: boolean
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('payload_too_large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {})
      } catch {
        resolve({})
      }
    })
    req.on('error', reject)
  })
}

export async function handleLinkResourceHttp(
  provider: LinkChatProvider,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  flags: ResourceRouteFlags,
): Promise<void> {
  const readBody = async (): Promise<Record<string, unknown> | null> => {
    try {
      return await readJsonBody(req)
    } catch {
      sendJson(res, 413, { ok: false, error: 'payload_too_large' })
      return null
    }
  }
  try {
    if (flags.isMedia) {
      const rel = (url.searchParams.get('rel') ?? '').trim()
      if (!rel) {
        sendJson(res, 400, { ok: false, error: 'missing_rel' })
        return
      }
      sendJson(res, 200, await provider.request('getMedia', { rel }))
      return
    }
    if (flags.isGoals) {
      sendJson(res, 200, await provider.request('listGoals'))
      return
    }
    if (flags.isGoalUpdate) {
      const body = await readBody()
      if (!body) return
      const goalId = typeof body.goalId === 'string' ? body.goalId.trim() : ''
      const action = body.action === 'create' ? 'create' : body.action === 'rename' || body.action === 'delete' ? body.action : null
      const title = typeof body.title === 'string' ? body.title.trim() : ''
      if (!action || (action === 'create' ? !title : !goalId)) {
        sendJson(res, 400, { ok: false, error: 'invalid_goal_update' })
        return
      }
      const params: Record<string, unknown> = { goalId, action }
      if (typeof body.title === 'string') params.title = body.title
      sendJson(res, 200, await provider.request('updateGoal', params))
      return
    }
    if (flags.isGlosses) {
      const goalId = (url.searchParams.get('goalId') ?? '').trim()
      if (!goalId) {
        sendJson(res, 400, { ok: false, error: 'missing_goal_id' })
        return
      }
      sendJson(res, 200, await provider.request('listGlosses', { goalId }))
      return
    }
    if (flags.isProfile) {
      sendJson(res, 200, await provider.request('listProfiles'))
      return
    }
    if (flags.isProfileUpdate) {
      const body = await readBody()
      if (!body) return
      const userId = typeof body.userId === 'string' ? body.userId.trim() : ''
      if (!userId) {
        sendJson(res, 400, { ok: false, error: 'missing_user_id' })
        return
      }
      const patch = body.patch && typeof body.patch === 'object' ? body.patch : {}
      sendJson(res, 200, await provider.request('updateProfile', { userId, patch }))
      return
    }
    if (flags.isProfileSwitch) {
      const body = await readBody()
      if (!body) return
      const userId = typeof body.userId === 'string' ? body.userId.trim() : ''
      if (!userId) {
        sendJson(res, 400, { ok: false, error: 'missing_user_id' })
        return
      }
      sendJson(res, 200, await provider.request('switchUser', { userId }))
      return
    }
    if (flags.isResources) {
      const goalId = (url.searchParams.get('goalId') ?? '').trim()
      if (!goalId) {
        sendJson(res, 400, { ok: false, error: 'missing_goal_id' })
        return
      }
      sendJson(res, 200, await provider.request('listResources', { goalId }))
      return
    }
    if (flags.isResourceContent) {
      const goalId = (url.searchParams.get('goalId') ?? '').trim()
      const nodeId = (url.searchParams.get('nodeId') ?? '').trim()
      if (!goalId || !nodeId) {
        sendJson(res, 400, { ok: false, error: goalId ? 'missing_node_id' : 'missing_goal_id' })
        return
      }
      sendJson(res, 200, await provider.request('readResource', { goalId, nodeId }))
    }
  } catch (err) {
    const message = err instanceof Error && err.message ? err.message : 'mobile_api_failed'
    sendJson(res, 500, { ok: false, error: message })
  }
}