import { describe, expect, it } from 'vitest'
import { createWorkHostApi } from '../src/agent/work/hostApi'
import { collectNodeWrite } from '../src/agent/work/nodeMutation'
import { decideTaskWake } from '../src/agent/work/task'
import { validateDeliverySubmission } from '../src/agent/deliverySchema'
import { apiBriefForGroups } from '../src/agent/work/groups'
import { normalizeAskForm } from '../src/agent/sandbox/askForm'
import { WORK_BASE_GUIDE } from '../src/learn/ai/workBase'
import { ROLE_WORK_GUIDE } from '../src/learn/ai/roleWorkGuide'
import type { WorkSession } from '../src/agent/types'
import type { WorkNodeWrite } from '../src/agent/work/types'
import type { DeliveryRecord } from '../src/agent/delivery'

function makeWork(overrides: Partial<WorkSession> = {}): WorkSession {
  return {
    id: 'w1',
    name: '高数路线规划',
    roleId: 'tutor',
    roleConversationId: 'c1',
    status: 'running',
    runs: 1,
    createdAt: 1_000,
    lastActiveAt: 1_000,
    runtimeMs: 0,
    systemPrompt: '',
    messages: [],
    execTrace: [],
    ...overrides,
  }
}

function hostHarness(nodePath?: (id: string) => string | undefined) {
  let work = makeWork()
  const writes = new Map<string, WorkNodeWrite>()
  const calls: Array<{ text: string; meta: { delivery?: DeliveryRecord; auto?: boolean } }> = []
  const api = createWorkHostApi('w1', {
    getWork: () => work,
    markDelivered: () => {},
    patch: (_id, fn) => {
      work = fn(work)
    },
    deliverToRole: (_w, text, meta) => calls.push({ text, meta }),
    nodeWrites: () => [...writes.values()],
    ...(nodePath ? { nodePath } : {}),
  })
  return { api, writes, calls, getWork: () => work }
}

describe('17:17 流程反馈：交付账自动补全与去重重挂', () => {
  it('首次交付漏掉本轮创建的来源 file 节点时，同一次 host.send 自动补齐并计入 diff', () => {
    const paths: Record<string, string> = {
      'doc-1': '高数路线规划/高等数学',
      'src-1': '高数路线规划/参考一',
      'src-2': '高数路线规划/参考二',
    }
    const h = hostHarness((id) => paths[id])
    collectNodeWrite(h.writes, 'node.create', { ok: true, id: 'doc-1', node: { id: 'doc-1', title: '高等数学' } })
    collectNodeWrite(h.writes, 'node.create', { ok: true, id: 'src-1', node: { id: 'src-1', title: '参考一' } })
    collectNodeWrite(h.writes, 'node.create', { ok: true, id: 'src-2', node: { id: 'src-2', title: '参考二' } })

    const res = h.api.send({
      text: '路线已完成',
      delivery: {
        files: [{ path: '高数路线规划/高等数学', action: 'created', nodeId: 'doc-1' }],
        sources: [{ title: '来源', url: 'https://example.com/a' }],
      },
    }) as Record<string, any>

    expect(res.ok).toBe(true)
    expect(res.deliveryAccepted).toMatchObject({ attached: true, files: 3, sources: 1 })
    expect(res.deliveryAccepted.autoAddedFiles).toEqual([
      { path: '高数路线规划/参考一', action: 'created', nodeId: 'src-1' },
      { path: '高数路线规划/参考二', action: 'created', nodeId: 'src-2' },
    ])
    expect(res.deliveryAccepted.missingNodeWrites).toBeUndefined()
    expect(res.warnings).toBeUndefined()
    // One delivery message only, carrying all three files.
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]!.meta.delivery?.files.map((f) => f.nodeId)).toEqual(['doc-1', 'src-1', 'src-2'])
    expect(h.getWork().delivery?.files).toHaveLength(3)
  })

  it('最终 host.send 完全省略 delivery 但本轮有可解析节点写入时，自动补全而不是先空交付再告警', () => {
    const h = hostHarness((id) => (id === 'doc-1' ? '高数/路线' : undefined))
    collectNodeWrite(h.writes, 'node.create', { ok: true, id: 'doc-1', node: { id: 'doc-1', title: '路线' } })
    const res = h.api.send({ text: '已完成' }) as Record<string, any>
    expect(res.deliveryAccepted).toMatchObject({ attached: true, files: 1, sources: 0 })
    expect(res.deliveryAccepted.autoAddedFiles).toEqual([
      { path: '高数/路线', action: 'created', nodeId: 'doc-1' },
    ])
    expect(res.warnings).toBeUndefined()
    expect(h.calls[0]!.meta.delivery?.files[0]).toMatchObject({ path: '高数/路线', nodeId: 'doc-1' })
  })

  it('无法解析路径的节点写入仍保留 warning，不伪造路径', () => {
    const h = hostHarness(() => undefined)
    collectNodeWrite(h.writes, 'node.create', { ok: true, id: 'doc-x', node: { id: 'doc-x', title: '未知' } })
    const res = h.api.send({ text: '已完成' }) as Record<string, any>
    expect(res.deliveryAccepted.attached).toBe(false)
    expect(res.deliveryAccepted.autoAddedFiles).toBeUndefined()
    expect(res.deliveryAccepted.missingNodeWrites).toEqual([{ id: 'doc-x', action: 'created', title: '未知' }])
    expect(String(res.warnings?.join(' '))).toContain('Delivery ledger omitted node artifacts')
  })

  it('重发已在台账中的路径时重新挂载已有条目（deduped:true），不再 attached:false / fromMissing', () => {
    const h = hostHarness()
    const delivery = {
      files: [{ path: '@files/process-feedback/demo/REPORT.md', action: 'updated' as const }],
      sources: [],
    }
    const res1 = h.api.send({ text: '首次交付', delivery }) as Record<string, any>
    expect(res1.deliveryAccepted).toMatchObject({ attached: true, files: 1, sources: 0 })
    expect(res1.deliveryAccepted.deduped).toBeUndefined()

    const res2 = h.api.send({ text: '重新发送同一交付', delivery }) as Record<string, any>
    expect(res2.deliveryAccepted).toMatchObject({ attached: true, files: 1, sources: 0, deduped: true })
    expect(res2.deliveryAccepted.missingNodeWrites).toBeUndefined()
    expect(res2.warnings).toBeUndefined()
    const second = h.calls[1]!
    expect(second.meta.delivery?.files[0]?.path).toBe('@files/process-feedback/demo/REPORT.md')
    expect(second.text).toContain('[Delivery manifest]')
  })
})

describe('17:17 流程反馈：交付路径校验', () => {
  it('拒绝 @workspaces 复数与非法别名，接受 @files/@workspace/标题路径/外部绝对路径', () => {
    const bad = (path: string) =>
      validateDeliverySubmission({ files: [{ path, action: 'created' }], sources: [] })
    const ws = bad('@workspaces/process-feedback/x/REPORT.md')
    expect(ws.ok).toBe(false)
    if (!ws.ok) expect(ws.error).toContain('@files/<file>')
    expect(bad('@other/x.md').ok).toBe(false)
    expect(bad('file:///C:/a.md').ok).toBe(false)
    expect(bad('../secret.md').ok).toBe(false)

    const good = (path: string) =>
      validateDeliverySubmission({ files: [{ path, action: 'created' }], sources: [] }).ok
    expect(good('@files/process-feedback/x/REPORT.md')).toBe(true)
    expect(good('@workspace/demo/report.md')).toBe(true)
    expect(good('高等数学/函数与极限')).toBe(true)
    expect(good('C:/Users/me/report.pdf')).toBe(true)
  })
})

describe('17:17 流程反馈：等待角色回复期间暂停强制唤醒', () => {
  const openTask = {
    id: 't1',
    title: '学习路线',
    description: '',
    status: 'open' as const,
    source: 'agent' as const,
    todos: [{ index: 1, title: '规划', description: '', comment: '', flag: false }],
    forceWakes: 0,
    createdAt: 1,
    updatedAt: 1,
  }

  it('discuss/handoff 设置 awaitingRoleReply=true，delivery 清除；发送新消息也会清除', () => {
    const h = hostHarness()
    h.api.send({ text: '请角色核对材料', kind: 'discuss' })
    expect(h.getWork().awaitingRoleReply).toBe(true)
    h.api.send({ text: '交付完成', kind: 'delivery' })
    expect(h.getWork().awaitingRoleReply).toBe(false)
  })

  it('decideTaskWake：awaitingRoleReply 时返回 wait-role，不消耗 forceWakes；普通结束仍唤醒，封顶后 exhausted', () => {
    const base = { task: openTask, status: 'complete', maxWake: 5 }
    expect(decideTaskWake(base)).toBe('wake')
    expect(decideTaskWake({ ...base, awaitingRoleReply: true })).toBe('wait-role')
    expect(decideTaskWake({ ...base, stopRequested: true })).toBe('none')
    expect(decideTaskWake({ ...base, hostAborted: true })).toBe('none')
    expect(decideTaskWake({ ...base, status: 'error' })).toBe('none')
    expect(decideTaskWake({ ...base, task: { ...openTask, forceWakes: 5 } })).toBe('exhausted')
    expect(decideTaskWake({ ...base, task: { ...openTask, status: 'submitted' } })).toBe('none')
  })
})

describe('17:17 流程反馈：速查与提示词补齐', () => {
  it('API 速查包含 ask 问题字段、task.list 顶层 todos、design.component.get 包装层', () => {
    const brief = apiBriefForGroups(['ask', 'task', 'design'])
    expect(brief).toContain('NOT text/key/label')
    expect(brief).toContain('prompt')
    expect(brief).toContain('NOT task.todos')
    expect(brief).toContain('res.component')
  })

  it('work/role 引导覆盖自动补全、@workspaces 非法、work.send 必带 id', () => {
    expect(WORK_BASE_GUIDE).toContain('autoAddedFiles')
    expect(WORK_BASE_GUIDE).toContain('deduped')
    expect(WORK_BASE_GUIDE).toContain('@workspaces/...')
    expect(WORK_BASE_GUIDE).toContain('task.submit()')
    expect(ROLE_WORK_GUIDE).toContain('never omit it or pass the work name')
    expect(ROLE_WORK_GUIDE).toContain('@workspaces/...')
    expect(ROLE_WORK_GUIDE).toContain('autoAddedFiles')
  })

  it('ask 缺少 questions 的错误给出带 prompt/type 的示例', () => {
    const res = normalizeAskForm({ title: 'need' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.content).toContain('questions: [{ prompt')
  })
})