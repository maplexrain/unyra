/**
 * 探针的共享底座：ok() 计数器 + 模块级 fixture（原 scripts/agent-ops.test.ts 里模块求值时跑掉的那一段）。
 *
 * 入口 scripts/agent-ops.test.ts 第一个就 import 它，因此下面这些语句仍然在**所有测试函数之前**、
 * 按原来的相对顺序执行一次：存储往返 / 旧布局迁移 / 路径寻址的断言在这一步就记进 pass。
 * ok() 的 pass / fails 只有这一份，其余分组 import 同一个函数（各抄一份汇总数字就错了）。
 */
import type { LearnStore } from '../../src/learn/types'
import { emptyDocs } from '../../src/learn/groups'
import { createAgentOps, type WorkspaceIo } from '../../src/learn/agentOps'
import { addResource, makeResource } from '../../src/learn/static'
import { docPathOf, nodePathOf, resolveDoc, resolveNode } from '../../src/learn/paths'
import { createExecuteTool, type SandboxRequest, type SandboxReply } from '../../src/agent/tools'
import { createTaskOps } from '../../src/agent/work/task'
import type { WorkTask } from '../../src/agent/types'
import type { WorkflowDefinition } from '../../src/agent/workflow/types'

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

export function baseStore(): LearnStore {
  return {
    version: 2,
    drafts: {},
    docScroll: {},
    nodes: {
      [rootId]: {
        id: rootId, goalId, kind: 'doc', title: '微积分', createdAt: NOW, updatedAt: NOW,
        legacyKey: '微积分',
        data: { teaching: '# 大纲\n\n目标与边界', description: '微积分是什么', status: 'learning', annotations: [], origin: 'user' },
      },
      [childId]: {
        id: childId, goalId, kind: 'doc', title: '极限', createdAt: NOW, updatedAt: NOW,
        legacyKey: '极限',
        data: { teaching: '极限的正文，先讲直觉。', description: '极限的描述', status: 'learning', annotations: [], origin: 'ai' },
      },
      'note-probe': {
        id: 'note-probe', goalId, kind: 'note', title: '笔记', createdAt: NOW, updatedAt: NOW,
        data: { content: '我自己记的极限笔记' },
      },
    },
    edges: [
      { from: rootId, to: childId, createdAt: NOW },
      { from: childId, to: 'note-probe', createdAt: NOW },
    ],
    goals: [{ id: goalId, title: '微积分', rootNodeId: rootId, question: '我想弄懂微积分', createdAt: NOW, updatedAt: NOW }],
    conversations: [{ id: 'c1', goalId, messages: [], createdAt: NOW, updatedAt: NOW }],
    tmp: {},
    resources: {},
    activeGoalId: goalId,
    activeNodeId: rootId,
    activeConversationId: 'c1',
    docArea: emptyDocs(),
    localFiles: [],
  }
}
/* ---------- 2. 路径寻址 ---------- */

const st = baseStore()
const scope = { goalId, currentNodeId: childId }
const resolve = (p: string) => { const r = resolveDoc(st, scope, p); return r.ok ? r.value : r.message }
const v0 = resolve('') as { node: { id: string }; kind: string }
ok(v0.node.id === childId && v0.kind === 'teaching', '省略 path = 当前节点的教学文档', v0)
const v1 = resolve('笔记') as { node: { id: string }; kind: string }
ok(v1.node.id === childId && v1.kind === 'note', '「笔记」= 当前节点的笔记文档', v1)
const v2 = resolve('微积分') as { node: { id: string }; kind: string }
ok(v2.node.id === rootId && v2.kind === 'teaching', '按标题找到别的节点', v2)
const v3 = resolve('微积分/极限/笔记') as { node: { id: string }; kind: string }
ok(v3.node.id === childId && v3.kind === 'note', '多段路径 + 文档后缀', v3)
const v4 = resolve('#n2/笔记') as { node: { id: string }; kind: string }
ok(v4.node.id === childId && v4.kind === 'note', '#id 写法', v4)
const v5 = resolve('当前/教学') as { node: { id: string }; kind: string }
ok(v5.node.id === childId, '「当前」别名', v5)
const bad = resolve('不存在的标题')
ok(typeof bad === 'string' && bad.includes('微积分'), '找不到时列出候选', bad)
ok(nodePathOf(st, goalId, childId) === '微积分/极限', 'nodePathOf', nodePathOf(st, goalId, childId))
ok(docPathOf(st, goalId, childId, 'note') === '微积分/极限/笔记', 'docPathOf', docPathOf(st, goalId, childId, 'note'))
ok(
  docPathOf(st, goalId, childId, 'note', '错题本') === '微积分/极限/笔记/错题本',
  'docPathOf 指名某一份笔记',
  docPathOf(st, goalId, childId, 'note', '错题本'),
)
const vNote = resolve('笔记/错题本') as { node: { id: string }; kind: string; note?: string }
ok(
  vNote.node.id === childId && vNote.kind === 'note' && vNote.note === '错题本',
  '「笔记/名字」指到具体那一份',
  vNote,
)
ok(!resolveNode(st, scope, '不存在').ok, 'resolveNode 失败时有 message')


/* ---------- 3. execute 工具（假沙箱执行器） ---------- */

/**
 * 与真实 Worker 同构的执行器：把 body 当函数求值，用 Proxy 把 api.x.y(...) 转成 callApi。
 * 真实沙箱多的只是「跑在 Worker 里 + 超时 terminate」，宿主这侧的逻辑完全一致。
 */
export const fakeRunner = async (req: SandboxRequest): Promise<SandboxReply> => {
  try {
    const fn = new Function('api', 'return (' + req.body + ')')() as (api: unknown) => unknown
    // 任意深度的可调用代理：api.x / api.x.y / api.x.y.z 都能调，也能 .__help() 一路查下去——
    // 与真实 Worker 的 makeApi 同构（那里每层函数都挂了 __help）。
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
  const ws = fakeWorkspaceIo()
  const ops = createAgentOps({
    getLatest: () => s,
    set: (n) => { s = n },
    nodeId: () => current,
    goalId: () => goalId,
    // 工作区那一组要磁盘：给一份假的（见 fakeWorkspaceIo），workspace.* 的探针才有靶子
    workspaceIo: ws.io,
  })
  let probeTask: WorkTask | undefined
  const probeWorkflow: WorkflowDefinition = {
    id: 'probe-flow',
    name: '探针工作流',
    description: '只给探针用',
    params: [{ name: 'docId', description: '文档 id' }],
    todoList: ['读取 {{docId}}', '写 {{docId}} 的大纲'],
  }
  const tool = createExecuteTool({
    ...ops,
    // 探针同时覆盖 role 没有的 task 面与 role 的只读 workflow 面
    task: createTaskOps(
      () => probeTask,
      (task) => { probeTask = task },
      () => 'probe-task',
    ),
    workflow: {
      list: () => [probeWorkflow],
      get: (id: string) => (id === probeWorkflow.id ? probeWorkflow : null),
    },
    runSandbox: fakeRunner,
  })
  return {
    run: async (body: string) => {
      const r = await tool.run({ description: '测试', body }, { nodeId: current, goalId })
      if (!r.ok) console.log('PROBE-FAIL >>', body.slice(0, 120), '=>', r.content.slice(0, 240))
      return r
    },
    store: () => s,
    /** 假工作区的文件表：探针据此核对「api 说写了」与「盘上真有」 */
    ws: ws.files,
  }
}

/**
 * 假的工作区磁盘：内存里的一棵文件树。
 *
 * 与主进程同一套口径：list 对「目录不存在」回空清单（不报错）、read 对「文件不存在」
 * 回 content: null、write 无条件成功——探针里真正要钉住的是 ops 层的定位与措辞。
 */
export function fakeWorkspaceIo() {
  const files = new Map<string, string>()
  const io: WorkspaceIo = {
    list: async (rel) => {
      const prefix = rel.replace(/\/+$/, '') + '/'
      const seen = new Map<string, boolean>()
      for (const path of files.keys()) {
        if (!path.startsWith(prefix)) continue
        const tail = path.slice(prefix.length)
        if (!tail) continue
        seen.set(tail.split('/')[0], tail.includes('/'))
      }
      return { ok: true, entries: [...seen].map(([name, dir]) => ({ name, dir })) }
    },
    read: async (rel) => ({ ok: true, content: files.get(rel) ?? null }),
    write: async (rel, content) => {
      files.set(rel, content)
      return { ok: true }
    },
    delete: async (rel) => {
      files.delete(rel)
      return { ok: true }
    },
    move: async (fromRel, toRel) => {
      const val = files.get(fromRel)
      if (val !== undefined) {
        files.set(toRel, val)
        files.delete(fromRel)
      }
      return { ok: true }
    },
    writeBinary: async (rel, _data) => {
      files.set(rel, 'binary_data')
      return { ok: true }
    },
  }
  return { io, files }
}

/* ---------- 6. 资源库（static）与工具附图的通道 ---------- */

/**
 * 这一段守两件容易悄悄坏掉的事：
 * 1. **清单与文件必须一致**。清单在 store 里（跟着文档一起落盘）、文件在 static/ 下，
 *    两者分属两套机制；「登记了但没写文件」「删了文件没删条目」在界面上都看不出来，
 *    只会在 Agent 照着清单去读的时候得到一句「文件读不到」。
 * 2. **图片只走图像通道**。看图 / 截图返回的图绝不把 base64 放进返回值（会被 3.2 万字符的
 *    截断毁掉、还永久占着上下文），而是挂在工具结果上由运行时送上下一跳；
 *    历史还原还要与实发的那一条逐字节一致，否则前缀缓存整段作废。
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

