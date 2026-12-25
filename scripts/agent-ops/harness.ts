/**
 * Shared harness base for the probes: the ok() counter plus module-level fixtures (the section that
 * ran at module evaluation time in the original scripts/agent-ops.test.ts).
 *
 * scripts/agent-ops.test.ts imports it first, so the statements below still execute once before all
 * test functions, in their original relative order: the storage round-trip / old-layout migration /
 * path addressing assertions are recorded into the pass count here. There is only one ok() pass/fails
 * list; other groups import the same function (copying a separate summary would be wrong).
 */
import type { LearnStore } from '../../src/learn/types'
import { emptyDocs } from '../../src/learn/groups'
import { createAgentOps } from '../../src/learn/agentOps'
import { addResource, makeResource } from '../../src/learn/static'
import { docPathOf, nodePathOf, resolveDoc, resolveNode } from '../../src/learn/paths'
import { createExecuteTool, type SandboxRequest, type SandboxReply } from '../../src/agent/tools'
import { createTaskOps } from '../../src/agent/work/task'
import type { WorkTask } from '../../src/agent/types'

export let pass = 0
export const fails: string[] = []
export function ok(cond: boolean, label: string, extra?: unknown) {
  if (cond) pass++
  else fails.push(label + (extra === undefined ? '' : ' | ' + JSON.stringify(extra)))
}

export const NOW = 1700000000000
export const goalId = 'g1'
export const rootId = 'n1'
export const childId = 'n2'

/**
 * The JSON payload of an execute receipt.
 *
 * A receipt is `result` + `\n\n` + a plain-language tail that starts with the "Run took …" line (see
 * whatHappened in src/agent/sandbox/execute.ts). Probes must cut at that separator rather than at a
 * fixed marker word: the tail's wording is user/model-facing and has already been reworded once, which
 * silently turned every receipt into unparsable text (`slice(0, -1)` keeps the tail).
 */
export function jsonOf(reply: { content: string }): unknown {
  const at = reply.content.search(/\n\n(Run took |Calls this run)/)
  return JSON.parse(at >= 0 ? reply.content.slice(0, at) : reply.content)
}

export function baseStore(): LearnStore {
  return {
    version: 2,
    drafts: {},
    docScroll: {},
    nodes: {
      [rootId]: {
        id: rootId, goalId, kind: 'doc', title: '微积分', createdAt: NOW, updatedAt: NOW,
        legacyKey: '微积分',
        data: { teaching: '# 大纲\n\n目标与边界', description: '微积分是什么', status: 'learning', annotationIds: [], origin: 'user' },
      },
      [childId]: {
        id: childId, goalId, kind: 'doc', title: '极限', createdAt: NOW, updatedAt: NOW,
        legacyKey: '极限',
        data: { teaching: '极限的正文，先讲直觉。', description: '极限的描述', status: 'learning', annotationIds: [], origin: 'ai' },
      },
      'note-probe': {
        id: 'note-probe', goalId, kind: 'file', title: '极限笔记.md', createdAt: NOW, updatedAt: NOW,
        data: { fileKind: 'local', url: '@files/notes/note-probe.md', pathBound: true, cachedContent: '我自己记的极限笔记' },
      },
    },
    edges: [
      { from: rootId, to: childId, createdAt: NOW },
      { from: childId, to: 'note-probe', createdAt: NOW },
    ],
    goals: [{ id: goalId, title: '微积分', rootNodeId: rootId, question: '我想弄懂微积分', createdAt: NOW, updatedAt: NOW }],
    conversations: [{ id: 'c1', goalId, messages: [], createdAt: NOW, updatedAt: NOW }],
    relay: {},
    resources: {},
    activeGoalId: goalId,
    activeNodeId: rootId,
    activeConversationId: 'c1',
    docArea: emptyDocs(),
    localFiles: [],
  }
}
/* ---------- 2. Path addressing ---------- */

const st = baseStore()
const scope = { goalId, currentNodeId: childId }
const resolve = (p: string) => { const r = resolveDoc(st, scope, p); return r.ok ? r.value : r.message }
const v0 = resolve('') as { node: { id: string }; kind: string }
ok(v0.node.id === childId && v0.kind === 'teaching', '省略 path = 当前节点的教学文档', v0)
const v1 = resolve('notes') as { node: { id: string }; kind: string }
ok(v1.node.id === childId && v1.kind === 'note', '「笔记」= 当前节点的笔记文档', v1)
const v2 = resolve('微积分') as { node: { id: string }; kind: string }
ok(v2.node.id === rootId && v2.kind === 'teaching', '按标题找到别的节点', v2)
const v3 = resolve('微积分/极限/notes') as { node: { id: string }; kind: string }
ok(v3.node.id === childId && v3.kind === 'note', '多段路径 + 文档后缀', v3)
const v4 = resolve('#n2/notes') as { node: { id: string }; kind: string }
ok(v4.node.id === childId && v4.kind === 'note', '#id 写法', v4)
const v5 = resolve('this/teaching') as { node: { id: string }; kind: string }
ok(v5.node.id === childId, '「当前」别名', v5)
const bad = resolve('不存在的标题')
ok(typeof bad === 'string' && bad.includes('微积分'), '找不到时列出候选', bad)
ok(nodePathOf(st, goalId, childId) === '微积分/极限', 'nodePathOf', nodePathOf(st, goalId, childId))
ok(docPathOf(st, goalId, childId, 'note') === '微积分/极限/notes', 'docPathOf', docPathOf(st, goalId, childId, 'note'))
ok(
  docPathOf(st, goalId, childId, 'note', '错题本') === '微积分/极限/notes/错题本',
  'docPathOf 指名某一份笔记',
  docPathOf(st, goalId, childId, 'note', '错题本'),
)
const vNote = resolve('notes/错题本') as { node: { id: string }; kind: string; note?: string }
ok(
  vNote.node.id === childId && vNote.kind === 'note' && vNote.note === '错题本',
  '「笔记/名字」指到具体那一份',
  vNote,
)
ok(!resolveNode(st, scope, '不存在').ok, 'resolveNode 失败时有 message')


/* ---------- 3. execute tool (fake sandbox runner) ---------- */

/**
 * Runner isomorphic to the real Worker: evaluates the body as a function, and turns api.x.y(...) into
 * callApi via a Proxy. The real sandbox only adds 'runs in a Worker + terminate on timeout'; the
 * host-side logic is identical.
 */
export const fakeRunner = async (req: SandboxRequest): Promise<SandboxReply> => {
  try {
    const fn = new Function('api', 'return (' + req.body + ')')() as (api: unknown) => unknown
    // Callable proxy of arbitrary depth: api.x / api.x.y / api.x.y.z all work, and .__help() can be drilled down —
    // isomorphic to the real Worker's makeApi (there each layer's function carries __help).
    const proxyFor = (full: string): unknown =>
      new Proxy((...args: unknown[]) => req.callApi(full, args), {
        get: (_t, method: string) => proxyFor(full + '.' + String(method)),
      })
    const api = new Proxy({}, {
      get: (_t, group: string) => proxyFor(String(group)),
    })
    const value = await fn(api)
    return { ok: true, value, ms: 0 }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export const harness = (init: LearnStore, current: string) => {
  let s = init
  const ops = createAgentOps({
    getLatest: () => s,
    set: (n) => { s = n },
    nodeId: () => current,
    goalId: () => goalId,
  })
  let probeTask: WorkTask | undefined
  const tool = createExecuteTool({
    ...ops,
    // The probe covers the work task surface absent from role
    task: createTaskOps(
      () => probeTask,
      (task) => { probeTask = task },
      () => 'probe-task',
    ),
    runSandbox: fakeRunner,
  })
  return {
    run: async (body: string) => {
      const r = await tool.run({ description: '测试', body }, { nodeId: current, goalId })
      if (!r.ok) console.log('PROBE-FAIL >>', body.slice(0, 120), '=>', r.content.slice(0, 240))
      return r
    },
    store: () => s,
  }
}

/* ---------- 6. Resource library (static) and tool attachment channels ---------- */

/**
 * This section guards two things that break quietly:
 * 1. **The listing and the files must match.** The listing lives in the store (persisted with the
 *    documents), the files under static/; the two are separate mechanisms. 'listed but file never
 *    written' and 'file deleted but entry kept' are invisible in the UI; they only surface as a
 *    'file unreadable' when the Agent follows the listing.
 * 2. **Images go through the image channel only.** Figures / screenshots returned must never put base64
 *    in the return value (it would be destroyed by the 32k-character truncation and hold context
 *    forever); instead they hang off the tool result and the runtime passes them on the next hop.
 *    History replay must also be byte-identical to what was actually sent, otherwise prefix caching
 *    is invalidated wholesale.
 */

export const PNG_UUID = '3f2a1b4c-0000-4000-8000-000000000001'
export const MD_UUID = '7c9d0e11-0000-4000-8000-000000000002'
export const PNG_REL = 'goals/g1/static/' + PNG_UUID + '.png'
export const MD_REL = 'docs/微积分/static/' + MD_UUID + '.md'

export function staticStore(): LearnStore {
  let s = baseStore()
  s = addResource(s, goalId, makeResource({ uuid: PNG_UUID, name: '题图', ext: 'png', bytes: 2048, description: '第二题的插图', now: NOW }))
  s = addResource(s, goalId, makeResource({ uuid: MD_UUID, name: '公式速查', ext: 'md', bytes: 40, now: NOW }))
  return s
}



