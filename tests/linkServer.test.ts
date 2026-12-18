import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import { LinkServer } from '../electron/lan/linkServer'
import { LINK_PROTOCOL, type LinkPresenceServerMessage } from '../shared/link'

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'unyra-link-test-'))
}

function openWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    ws.once('open', () => resolve(ws))
    ws.once('error', reject)
  })
}

function nextMessage(ws: WebSocket, predicate: (msg: LinkPresenceServerMessage) => boolean = () => true): Promise<LinkPresenceServerMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage)
      reject(new Error('timeout waiting for ws message'))
    }, 3000)
    const onMessage = (data: WebSocket.RawData) => {
      const parsed = JSON.parse(data.toString()) as LinkPresenceServerMessage
      if (!predicate(parsed)) return
      clearTimeout(timer)
      ws.off('message', onMessage)
      resolve(parsed)
    }
    ws.on('message', onMessage)
  })
}

const servers: LinkServer[] = []
const dirs: string[] = []
const sockets: WebSocket[] = []

afterEach(async () => {
  for (const ws of sockets.splice(0)) {
    try {
      ws.terminate()
    } catch {}
  }
  for (const server of servers.splice(0)) {
    await server.stop()
  }
  for (const dir of dirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  }
})

async function boot(): Promise<{ server: LinkServer; port: number; base: string }> {
  const dir = tempDir()
  dirs.push(dir)
  const server = new LinkServer({ dataDir: dir, port: 0, serverName: 'Unyra 测试机', version: '9.9.9' })
  servers.push(server)
  const status = await server.start()
  expect(status.running).toBe(true)
  const base = `http://127.0.0.1:${status.port}`
  return { server, port: status.port, base }
}

async function connectPresence(port: number, deviceId: string, name = '测试手机', token?: string) {
  const ws = await openWs(`ws://127.0.0.1:${port}/ws/presence`)
  sockets.push(ws)
  const ackPromise = nextMessage(ws, (m) => m.type === 'presence_ack')
  ws.send(
    JSON.stringify({
      type: 'presence_announce',
      protocol: LINK_PROTOCOL,
      deviceId,
      deviceName: name,
      platform: 'android',
      model: 'Test Phone',
      ...(token ? { token } : {}),
    }),
  )
  const ack = await ackPromise
  return { ws, ack }
}

describe('LAN link 配对与令牌鉴权', () => {
  it('公开握手接口不泄露密钥，受保护接口无令牌返回 401', async () => {
    const { base } = await boot()
    const infoRes = await fetch(`${base}/api/link/info`)
    expect(infoRes.status).toBe(200)
    const info = (await infoRes.json()) as Record<string, unknown>
    expect(info.protocol).toBe(LINK_PROTOCOL)
    expect(info.serverName).toBe('Unyra 测试机')
    expect(info).not.toHaveProperty('token')
    expect(info).not.toHaveProperty('paired')

    const me = await fetch(`${base}/api/link/me`)
    expect(me.status).toBe(401)
    const ping = await fetch(`${base}/api/link/ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'hi' }),
    })
    expect(ping.status).toBe(401)
    const bad = await fetch(`${base}/api/link/me`, { headers: { Authorization: 'Bearer ul_invalid' } })
    expect(bad.status).toBe(401)
  })

  it('移动端暴露设备，PC 发起配对后校验 4 位验证码并签发登录令牌', async () => {
    const { server, port, base } = await boot()
    const { ws, ack } = await connectPresence(port, 'mobile_test_001', '小明手机')
    expect(ack.type === 'presence_ack' && ack.paired).toBe(false)

    let status = server.getStatus()
    expect(status.devices.map((d) => d.deviceId)).toEqual(['mobile_test_001'])
    expect(status.devices[0]?.name).toBe('小明手机')

    const started = server.startPairing('mobile_test_001')
    expect(started.ok).toBe(true)
    const session = started.session!
    expect(session.code).toMatch(/^\d{4}$/)
    expect(server.getStatus().pairing?.code).toBe(session.code)

    // pairing_request must never contain the code
    const request = await nextMessage(ws, (m) => m.type === 'pairing_request')
    expect(request.type).toBe('pairing_request')
    if (request.type === 'pairing_request') {
      expect(request.sessionId).toBe(session.sessionId)
      expect(JSON.stringify(request)).not.toContain(session.code)
    }

    // wrong code -> invalid_code with attemptsLeft decreased
    ws.send(JSON.stringify({ type: 'pairing_verify', sessionId: session.sessionId, code: '0000' === session.code ? '1111' : '0000' }))
    const failure = await nextMessage(ws, (m) => m.type === 'pairing_result')
    expect(failure.type).toBe('pairing_result')
    if (failure.type === 'pairing_result') {
      expect(failure.ok).toBe(false)
      if (!failure.ok) {
        expect(failure.code).toBe('invalid_code')
        expect(failure.attemptsLeft).toBe(4)
      }
    }

    ws.send(JSON.stringify({ type: 'pairing_verify', sessionId: session.sessionId, code: session.code }))
    const success = await nextMessage(ws, (m) => m.type === 'pairing_result')
    expect(success.type).toBe('pairing_result')
    let token = ''
    if (success.type === 'pairing_result' && success.ok) {
      token = success.token
      expect(token.startsWith('ul_')).toBe(true)
      expect(success.desktop.name).toBe('Unyra 测试机')
      expect(success.deviceId).toBe('mobile_test_001')
    } else {
      throw new Error('expected pairing success')
    }
    status = server.getStatus()
    expect(status.pairing).toBeNull()
    expect(status.pairedDevices.map((d) => d.deviceId)).toEqual(['mobile_test_001'])
    // Token is not stored in plain text anywhere in the persisted file
    const raw = fs.readFileSync(path.join(dirs[0]!, 'lan-link.json'), 'utf8')
    expect(raw).not.toContain(token)

    // Token-authenticated requests work
    const meRes = await fetch(`${base}/api/link/me`, { headers: { Authorization: `Bearer ${token}` } })
    expect(meRes.status).toBe(200)
    const me = (await meRes.json()) as { ok: boolean; device: { id: string }; desktop: { id: string } }
    expect(me.ok).toBe(true)
    expect(me.device.id).toBe('mobile_test_001')

    const pingRes = await fetch(`${base}/api/link/ping`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'hello desktop' }),
    })
    expect(pingRes.status).toBe(200)
    const ping = (await pingRes.json()) as { pong: boolean; echo: string }
    expect(ping.pong).toBe(true)
    expect(ping.echo).toBe('hello desktop')

    // A re-announce with the token is recognized as paired
    const second = await connectPresence(port, 'mobile_test_001', '小明手机', token)
    expect(second.ack.type === 'presence_ack' && second.ack.paired).toBe(true)

    // Unpair revokes the token
    const unpairRes = await fetch(`${base}/api/link/unpair`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(unpairRes.status).toBe(200)
    const afterUnpair = await fetch(`${base}/api/link/me`, { headers: { Authorization: `Bearer ${token}` } })
    expect(afterUnpair.status).toBe(401)
  })

  it('错误次数过多会作废配对，过期也会作废', async () => {
    const { server, port } = await boot()
    const { ws } = await connectPresence(port, 'mobile_test_002')
    const started = server.startPairing('mobile_test_002')
    const session = started.session!
    for (let i = 0; i < 5; i++) {
      const wrong = String((Number(session.code) + i + 1) % 10000).padStart(4, '0')
      ws.send(JSON.stringify({ type: 'pairing_verify', sessionId: session.sessionId, code: wrong }))
      const result = await nextMessage(ws, (m) => m.type === 'pairing_result')
      if (result.type === 'pairing_result' && !result.ok) {
        if (i < 4) expect(result.code).toBe('invalid_code')
        else expect(result.code).toBe('too_many_attempts')
      }
    }
    expect(server.getStatus().pairing).toBeNull()
    expect(server.getStatus().pairedDevices.length).toBe(0)

    // Expired session is rejected even when the code is correct
    const second = await connectPresence(port, 'mobile_test_002')
    const active = server.startPairing('mobile_test_002').session!
    server.cancelPairing(active.sessionId)
    second.ws.send(JSON.stringify({ type: 'pairing_verify', sessionId: active.sessionId, code: active.code }))
    const expired = await nextMessage(second.ws, (m) => m.type === 'pairing_result')
    expect(expired.type === 'pairing_result' && !expired.ok && expired.code).toBe('unknown_session')
  })

  it('配对与令牌在重启后仍然有效', async () => {
    const { server, port } = await boot()
    const { ws } = await connectPresence(port, 'mobile_test_003')
    const session = server.startPairing('mobile_test_003').session!
    ws.send(JSON.stringify({ type: 'pairing_verify', sessionId: session.sessionId, code: session.code }))
    const success = await nextMessage(ws, (m) => m.type === 'pairing_result')
    if (!(success.type === 'pairing_result' && success.ok)) throw new Error('pair failed')
    const token = success.token
    const serverId = server.getStatus().serverId
    await server.stop()

    const restarted = new LinkServer({ dataDir: dirs[0]!, port: 0, serverName: 'Unyra 测试机' })
    servers.push(restarted)
    const status = await restarted.start()
    expect(status.serverId).toBe(serverId)
    expect(status.pairedDevices.map((d) => d.deviceId)).toEqual(['mobile_test_003'])
    const res = await fetch(`http://127.0.0.1:${status.port}/api/link/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(res.status).toBe(200)
  })

  it('移动聊天接口需要令牌鉴权，并通过 provider 转发列表 / 消息 / 发送', async () => {
    const { server, port, base } = await boot()
    const { ws } = await connectPresence(port, 'mobile_chat_001')
    const session = server.startPairing('mobile_chat_001').session!
    ws.send(JSON.stringify({ type: 'pairing_verify', sessionId: session.sessionId, code: session.code }))
    const success = await nextMessage(ws, (m) => m.type === 'pairing_result')
    if (!(success.type === 'pairing_result' && success.ok)) throw new Error('pair failed')
    const auth = { Authorization: `Bearer ${success.token}` }

    // Unauthenticated chat routes are 401, not 404
    for (const pathname of ['/api/link/chats', '/api/link/chats/messages?id=group:g1']) {
      expect((await fetch(`${base}${pathname}`)).status).toBe(401)
    }
    expect((await fetch(`${base}/api/link/chats/send`, { method: 'POST', body: '{}' })).status).toBe(401)

    // No renderer provider wired yet -> 503
    expect((await fetch(`${base}/api/link/chats`, { headers: auth })).status).toBe(503)

    const calls: Array<{ method: string; params?: unknown }> = []
    server.setChatProvider({
      request: async (method, params) => {
        calls.push({ method, ...(params !== undefined ? { params } : {}) })
        if (method === 'listChats') {
          return { ok: true, chats: [{ id: 'group:g1', kind: 'group', title: '测试群聊' }], desktopTime: 111 }
        }
        if (method === 'getMessages') {
          return { ok: true, thread: { chatId: (params as { chatId: string }).chatId, kind: 'group', title: '测试群聊', messages: [], running: false, updatedAt: 0 } }
        }
        if (method === 'sendMessage') {
          const p = params as { chatId: string; text: string }
          if (p.text === 'boom') throw new Error('renderer exploded')
          return { ok: true, chatId: p.chatId, ts: 222 }
        }
        throw new Error('unexpected method')
      },
    })

    const chatsRes = await fetch(`${base}/api/link/chats`, { headers: auth })
    expect(chatsRes.status).toBe(200)
    const chats = (await chatsRes.json()) as { ok: boolean; chats: Array<{ id: string }>; desktopTime: number }
    expect(chats.ok).toBe(true)
    expect(chats.chats[0]?.id).toBe('group:g1')
    expect(chats.desktopTime).toBe(111)
    expect(calls[0]).toEqual({ method: 'listChats' })

    const missingId = await fetch(`${base}/api/link/chats/messages`, { headers: auth })
    expect(missingId.status).toBe(400)

    const threadRes = await fetch(`${base}/api/link/chats/messages?id=${encodeURIComponent('group:g1')}`, { headers: auth })
    expect(threadRes.status).toBe(200)
    const thread = (await threadRes.json()) as { ok: boolean; thread: { chatId: string; kind: string } }
    expect(thread.thread.chatId).toBe('group:g1')
    expect(calls[1]).toEqual({ method: 'getMessages', params: { chatId: 'group:g1' } })

    const emptyRes = await fetch(`${base}/api/link/chats/send`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: 'group:g1', text: '   ' }),
    })
    expect(emptyRes.status).toBe(400)

    const tooLongRes = await fetch(`${base}/api/link/chats/send`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: 'group:g1', text: 'x'.repeat(4001) }),
    })
    expect(tooLongRes.status).toBe(400)

    const sendRes = await fetch(`${base}/api/link/chats/send`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: 'private:cv:tutor:g1', text: '你好', roleId: 'tutor', goalId: 'g1' }),
    })
    expect(sendRes.status).toBe(200)
    const sent = (await sendRes.json()) as { ok: boolean; chatId: string; ts: number }
    expect(sent.ok).toBe(true)
    expect(sent.ts).toBe(222)
    expect(calls[calls.length - 1]).toEqual({
      method: 'sendMessage',
      params: { chatId: 'private:cv:tutor:g1', text: '你好', roleId: 'tutor', goalId: 'g1' },
    })

    const failRes = await fetch(`${base}/api/link/chats/send`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: 'group:g1', text: 'boom' }),
    })
    expect(failRes.status).toBe(500)
    const failed = (await failRes.json()) as { ok: boolean; error: string }
    expect(failed).toMatchObject({ ok: false, error: 'renderer exploded' })
  })

  it('扫码配对：一次性二维码令牌签发登录令牌并自动轮换', async () => {
    const { server, base } = await boot()
    const status = server.getStatus()
    expect(status.pairQr?.url.startsWith('unyra://pair?')).toBe(true)
    expect(status.pairQr?.expiresAt).toBeGreaterThan(Date.now())
    const qrUrl = new URL(status.pairQr!.url)
    expect(qrUrl.searchParams.get('v')).toBe('1')
    expect(qrUrl.searchParams.get('port')).toBe(String(status.port))
    const qrToken = qrUrl.searchParams.get('token')!

    const bad = await fetch(`${base}/api/link/pair/qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token', deviceId: 'mobile_qr_002', deviceName: '扫码手机' }),
    })
    expect(bad.status).toBe(401)
    expect(((await bad.json()) as { code?: string }).code).toBe('invalid_token')

    const res = await fetch(`${base}/api/link/pair/qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: qrToken, deviceId: 'mobile_qr_001', deviceName: '扫码手机', platform: 'ios' }),
    })
    expect(res.status).toBe(200)
    const paired = (await res.json()) as {
      ok: boolean
      token: string
      deviceId: string
      desktop: { id: string; name: string }
    }
    expect(paired.ok).toBe(true)
    expect(paired.token.startsWith('ul_')).toBe(true)
    expect(paired.deviceId).toBe('mobile_qr_001')
    expect(paired.desktop.name).toBe('Unyra 测试机')
    const after = server.getStatus()
    expect(after.pairedDevices.map((d) => d.deviceId)).toContain('mobile_qr_001')
    expect(after.pairQr?.url).toBeTruthy()
    const rotatedToken = new URL(after.pairQr!.url).searchParams.get('token')
    expect(rotatedToken).not.toBe(qrToken)

    // One-time: replaying the consumed QR token fails.
    const replay = await fetch(`${base}/api/link/pair/qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: qrToken, deviceId: 'mobile_qr_003', deviceName: '另一台手机' }),
    })
    expect(replay.status).toBe(401)

    const me = await fetch(`${base}/api/link/me`, { headers: { Authorization: `Bearer ${paired.token}` } })
    expect(me.status).toBe(200)
  })

  it('扫码配对的令牌可访问目标 / 资料 / 媒体 / ask 参数接口', async () => {
    const { server, base } = await boot()
    const qr = await fetch(`${base}/api/link/pair/qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: new URL(server.getStatus().pairQr!.url).searchParams.get('token'),
        deviceId: 'mobile_res_001',
        deviceName: '资源测试手机',
      }),
    })
    const paired = (await qr.json()) as { token: string }
    const auth = { Authorization: `Bearer ${paired.token}` }

    // Unauthenticated new routes are 401
    for (const pathname of ['/api/link/media?rel=a.png', '/api/link/goals', '/api/link/glosses?goalId=g1', '/api/link/profile', '/api/link/resources?goalId=g1', '/api/link/resources/content?goalId=g1&nodeId=n1']) {
      expect((await fetch(`${base}${pathname}`)).status).toBe(401)
    }

    const calls: Array<{ method: string; params?: unknown }> = []
    server.setChatProvider({
      request: async (method, params) => {
        calls.push({ method, ...(params !== undefined ? { params } : {}) })
        if (method === 'listChats') return { ok: true, chats: [], desktopTime: 1 }
        if (method === 'answerAsk' || method === 'cancelAsk') return { ok: true }
        if (method === 'getMedia') return { ok: true, dataUrl: 'data:image/png;base64,AA==' }
        if (method === 'listGoals') return { ok: true, goals: [], activeGoalId: null }
        if (method === 'listGlosses') return { ok: true, goalId: 'g1', entries: [], desktopTime: 1 }
        if (method === 'listResources')
          return { ok: true, goalId: 'g1', goalTitle: '导数', nodes: [], desktopTime: 1 }
        if (method === 'readResource')
          return { ok: true, nodeId: 'n1', title: '笔记', format: 'markdown', text: '# 笔记', desktopTime: 1 }
        if (method === 'updateGoal') return { ok: true, goals: [], activeGoalId: null }
        if (method === 'listProfiles') return { ok: true, activeUserId: 'u1', profiles: [] }
        if (method === 'updateProfile') return { ok: true, profile: { id: 'u1' }, activeUserId: 'u1' }
        if (method === 'switchUser') return { ok: true, activeUserId: 'u2' }
        throw new Error(`unexpected ${method}`)
      },
    })

    const chatsRes = await fetch(`${base}/api/link/chats?goalId=g2`, { headers: auth })
    expect(chatsRes.status).toBe(200)
    expect(calls[0]).toEqual({ method: 'listChats', params: { goalId: 'g2' } })

    const askInvalid = await fetch(`${base}/api/link/chats/ask`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ askId: 'a1', action: 'bad' }),
    })
    expect(askInvalid.status).toBe(400)
    const askBadAnswers = await fetch(`${base}/api/link/chats/ask`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ askId: 'a1', action: 'submit', answers: 'nope' }),
    })
    expect(askBadAnswers.status).toBe(400)
    const askRes = await fetch(`${base}/api/link/chats/ask`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ askId: 'a1', action: 'submit', answers: [{ id: 'q1', type: 'short', prompt: 'x', text: 'y' }] }),
    })
    expect(askRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({
      method: 'answerAsk',
      params: { askId: 'a1', answers: [{ id: 'q1', type: 'short', prompt: 'x', text: 'y' }] },
    })
    const cancelRes = await fetch(`${base}/api/link/chats/ask`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ askId: 'a1', action: 'cancel' }),
    })
    expect(cancelRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({ method: 'cancelAsk', params: { askId: 'a1' } })

    expect((await fetch(`${base}/api/link/media`, { headers: auth })).status).toBe(400)
    const mediaRes = await fetch(`${base}/api/link/media?rel=${encodeURIComponent('img/a.png')}`, { headers: auth })
    expect(mediaRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({ method: 'getMedia', params: { rel: 'img/a.png' } })

    const goalsRes = await fetch(`${base}/api/link/goals`, { headers: auth })
    expect(goalsRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({ method: 'listGoals' })
    const badGoal = await fetch(`${base}/api/link/goals/update`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ goalId: 'g1', action: 'nope' }),
    })
    expect(badGoal.status).toBe(400)
    const goalRes = await fetch(`${base}/api/link/goals/update`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ goalId: 'g1', action: 'rename', title: '新目标' }),
    })
    expect(goalRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({
      method: 'updateGoal',
      params: { goalId: 'g1', action: 'rename', title: '新目标' },
    })

    expect((await fetch(`${base}/api/link/glosses`, { headers: auth })).status).toBe(400)
    const glossesRes = await fetch(`${base}/api/link/glosses?goalId=g1`, { headers: auth })
    expect(glossesRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({ method: 'listGlosses', params: { goalId: 'g1' } })

    expect((await fetch(`${base}/api/link/resources`, { headers: auth })).status).toBe(400)
    const resourcesRes = await fetch(`${base}/api/link/resources?goalId=g1`, { headers: auth })
    expect(resourcesRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({ method: 'listResources', params: { goalId: 'g1' } })
    expect((await fetch(`${base}/api/link/resources/content?goalId=g1`, { headers: auth })).status).toBe(400)
    const contentRes = await fetch(`${base}/api/link/resources/content?goalId=g1&nodeId=n1`, {
      headers: auth,
    })
    expect(contentRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({
      method: 'readResource',
      params: { goalId: 'g1', nodeId: 'n1' },
    })

    const profileRes = await fetch(`${base}/api/link/profile`, { headers: auth })
    expect(profileRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({ method: 'listProfiles' })
    const badProfile = await fetch(`${base}/api/link/profile/update`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ patch: { nickname: 'x' } }),
    })
    expect(badProfile.status).toBe(400)
    const updateRes = await fetch(`${base}/api/link/profile/update`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u1', patch: { nickname: '小明' } }),
    })
    expect(updateRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({
      method: 'updateProfile',
      params: { userId: 'u1', patch: { nickname: '小明' } },
    })
    const switchRes = await fetch(`${base}/api/link/profile/switch`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u2' }),
    })
    expect(switchRes.status).toBe(200)
    expect(calls[calls.length - 1]).toEqual({ method: 'switchUser', params: { userId: 'u2' } })
  })
})