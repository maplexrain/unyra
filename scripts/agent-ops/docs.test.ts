/**
 * 探针分组：文档 / 节点 / 执行器的 api 面（原文件第 3、4 节）。
 *
 * - toolTests（第 3 节）：用假沙箱执行器把 buildApi + learn/agentOps 整条路跑通；
 * - apiNameTests（第 4 节）：沙箱注入的 api 名单必须与真的注册了的对上，并与 api 目录对账。
 *
 * 共享 fixture（ok / baseStore / harness / fakeRunner / staticStore 与 uuid 常量）在 ./harness。
 */
import { getChildren, getNode } from '../../src/learn/v4/selectors'
import { createAgentOps } from '../../src/learn/agentOps'
import { loadAgentSettings, saveAgentSettings } from '../../src/agent/settings'
import { createExecuteTool, plainLineOf } from '../../src/agent/tools'
import { createTaskOps } from '../../src/agent/work/task'
import type { WorkTask } from '../../src/agent/types'
import type { WorkflowDefinition } from '../../src/agent/workflow/types'
import { makePermissionOps } from '../../src/agent/permissions'
import { createMemory, createMemoryOps } from '../../src/learn/memory'
import { emptySchedule } from '../../src/learn/schedule'
import { SANDBOX_API_NAMES } from '../../src/agent/sandboxWorker'
import { SANDBOX_API_CATALOG } from '../../src/agent/apiCatalog'
import { emptyProfile } from '../../src/user/types'
import {
  baseStore,
  childId,
  fakeRunner,
  fakeWorkspaceIo,
  goalId,
  harness,
  ok,
  rootId,
  staticStore,
} from './harness'

/* ---------- 3. execute 工具（假沙箱执行器）的行为（执行器与 harness 本身见 ./harness） ---------- */
export async function toolTests() {
  const h = harness(baseStore(), childId)

  /* 节点宇宙（V4 扁平通道）：list → get → help → create → update → link/unlink → delete */
  const jsonOf = (r: { content: string }): unknown => JSON.parse(r.content.slice(0, r.content.indexOf('\n本次调用')))

  const rList = await h.run("((api)=>{ const l = await api.node.list(); return { count: l.count, doc: l.nodes.find((n)=>n.title==='极限'), rootIsRoot: l.nodes.find((n)=>n.title==='微积分').isRoot } })")
  ok(rList.ok && rList.content.includes('"count":3'), 'node.list 列出全图（文档 + 附身大纲 + 笔记）', rList.content.slice(0, 260))
  const listJson = jsonOf(rList) as { doc: { id: string; parentIds: string[]; childIds: string[] } }
  const docId = listJson.doc.id
  ok(listJson.doc.parentIds[0] === rootId && listJson.doc.childIds.length === 1, 'list 每项带上下游（不返回 entry 伪节点）', listJson.doc)

  const rGet = await h.run("((api)=>{ const v = await api.node.get(" + JSON.stringify(docId) + "); return { kind: v.kind, title: v.title, teaching: v.data.teaching, kids: v.children.length } })")
  ok(rGet.ok && rGet.content.includes('"kind":"doc"') && rGet.content.includes('极限的正文'), 'node.get 一次拿全：身份 + data + 上下游', rGet.content.slice(0, 240))

  const rHelp = await h.run("((api)=>{ const h = await api.node.help('doc'); return { kids: h.allowedChildren.length, upd: h.updateFields.length } })")
  ok(rHelp.ok && rHelp.content.includes('"kids"'), 'node.help(kind) 现查字段与拓扑（从注册表派生）', rHelp.content.slice(0, 240))

  const rBadGet = await h.run("((api)=>{ return await api.node.get('entry:') })")
  ok(rBadGet.content.includes('"ok":false') && rBadGet.content.includes('没有 id 为「entry:」'), '不存在的 id 回结构化错误（无对象门面）', rBadGet.content.slice(0, 200))

  const rCreate = await h.run("((api)=>{ return await api.node.create({ kind: 'doc', title: '夹逼定理', parentId: " + JSON.stringify(docId) + " }) })")
  const madeId = (jsonOf(rCreate) as { id?: string }).id ?? ''
  ok(rCreate.ok && !!madeId && h.store().edges.some((e) => e.from === docId && e.to === madeId), 'node.create 带 parentId 即建边', rCreate.content.slice(0, 200))

  const rUpdate = await h.run("((api)=>{ return await api.node.update(" + JSON.stringify(madeId) + ", { title: '夹逼定理（正式）', data: { teaching: '## 夹逼' } }) })")
  ok(rUpdate.ok && h.store().nodes[madeId]?.title === '夹逼定理（正式）', 'node.update 改标题 + 正文（字段级 patch）', rUpdate.content.slice(0, 200))
  ok(h.store().nodes[madeId]?.data.teaching === '## 夹逼', '正文逐字落进 store')

  const rNote = await h.run("((api)=>{ return await api.node.create({ kind: 'note', title: '错题本', data: { content: '第一道错题' }, parentId: " + JSON.stringify(docId) + " }) })")
  const noteId = (jsonOf(rNote) as { id?: string }).id ?? ''
  ok(rNote.ok && getNode(h.store(), noteId)?.kind === 'note' && (getNode(h.store(), noteId)?.data as { content?: string }).content === '第一道错题', '笔记是独立节点，内容随实体', rNote.content.slice(0, 200))

  // 大纲槽位：在子文档下建大纲，再让新文档认领 slot
  const rOutline = await h.run("((api)=>{ return await api.node.create({ kind: 'outline', title: '极限大纲', parentId: " + JSON.stringify(docId) + ", data: { intro: '路线', children: [{ key: 'kou', title: '口', summary: '' }] } }) })")
  const outlineId = (jsonOf(rOutline) as { id?: string }).id ?? ''
  ok(rOutline.ok && getChildren(h.store(), docId, 'outline').some((o) => (o.data as { children?: { key: string }[] }).children?.[0]?.key === 'kou'), '建大纲 = 独立大纲节点挂到宿主下', rOutline.content.slice(0, 200))

  const rLink = await h.run("((api)=>{ const r = await api.node.create({ kind: 'doc', title: '散文档' }); const l = await api.node.link(" + JSON.stringify(rootId) + ", r.id); return { ...l, made: r.id } })")
  const linkedId = (jsonOf(rLink) as { made?: string }).made ?? ''
  ok(rLink.ok && h.store().edges.some((e) => e.from === rootId && e.to === linkedId), 'node.link 建边（游离 → 有主）', rLink.content.slice(0, 200))
  const rUnlink = await h.run("((api)=>{ return await api.node.unlink(" + JSON.stringify(rootId) + ", " + JSON.stringify(linkedId) + ") })")
  ok(rUnlink.ok && !h.store().edges.some((e) => e.to === linkedId), 'node.unlink 断边（节点不删）', rUnlink.content.slice(0, 160))

  const rDelNote = await h.run("((api)=>{ return await api.node.delete(" + JSON.stringify(noteId) + ") })")
  ok(rDelNote.ok && !h.store().nodes[noteId], 'node.delete 删笔记只删它自己', rDelNote.content.slice(0, 160))

  const rDelDoc = await h.run("((api)=>{ return await api.node.delete(" + JSON.stringify(docId) + ") })")
  ok(
    rDelDoc.ok && !h.store().nodes[docId] && !!h.store().nodes[madeId],
    '删文档不连坐子节点：下游还在（只是断线成游离）',
    rDelDoc.content.slice(0, 240),
  )
  ok(h.store().nodes[madeId]?.data.teaching !== undefined, '断线节点的正文仍完整')

  const rOldGraph = await h.run('((api)=>{ return await api.graph.list() })')
  ok(!rOldGraph.ok && rOldGraph.content.includes('api.__help()'), '旧 api 名不再给改名提示，统一指向 api.__help()', rOldGraph.content.slice(0, 200))
}

export async function apiNameTests() {
  const calls: Record<string, string> = {
    // 节点通道：V4 扁平八条（读 / 建 / 改 / 连 / 断 / 删 / 查字段 / 自查）
    // 行为用例见 toolTests 的「节点通道」与「节点宇宙」两节；这里只问「名字真的注册了吗」
    'node.list': '',
    'node.get': "'微积分'",
    'node.create': "{ kind: 'note', title: '探针笔记' }",
    'node.delete': "'探针笔记'",  // 删上一行建出来的那份笔记（找不到也回执，同样证明 api 在）
    // 改 / 连 / 断都用不存在的 id：只证明通道在、错误能被结构化回执（行为断言在 toolTests 里）
    'node.update': "'no-such-node', { data: { teaching: 'x' } }",
    'node.link': "'no-such-parent', 'no-such-child'",
    'node.unlink': "'no-such-parent', 'no-such-child'",
    'node.help': "'doc'",
    // 持久化函数（创建/列表/删除/调用）
    'method.list': '',
    'method.create': "{ name: '探针函数', code: '((api)=>{ return 1 })' }",
    'method.delete': "'探针函数'",
    'method.call': "'探针函数', 21",
    // 自描述能力索引
    'help': '',
    // 新工作流只读面 + work task 清单
    'workflow.list': '',
    'workflow.get': "'probe-flow'",
    'task.create': "{ title: '探针任务', todos: ['第一步'] }",
    'task.list': '',
    'task.add': "{ title: '第二步' }",
    'task.delete': '0',
    'task.update': "{ index: 0, flag: true }",
    'task.submit': '{}',
    'code.silent': "{ key: '0123456789abcdef', reason: '探针：只有定义' }",
    // 人机协作与界面：宿主能力是桩（见下面 createExecuteTool 的注入）
    'wait': '0',
    'ask': "{ title: '确认', questions: [{ type: 'short', prompt: '怎么继续？' }] }",
    'tiktok': '',
    'ui.toast': "'你好'",
    'ui.point': "{ line: 1 }",
    'ui.scroll': "{ to: 'top' }",
    'ui.screenshot': '',
    'ui.superdoc': "'微积分', '探针文档'",
    // ui.dom 走进程内直调通道：回调在宿主拿到门面（真沙箱由 Worker 侧建门面，行为一致）
    'ui.dom': "async (root) => ({ e: await root.exists('p'), c: await root.count('p') })",
    // 网络搜索与网页抓取（基于 DeepSeek 官方 Search API 与 Fetch API）
    'fetch': "{ url: 'https://example.com/a' }",
    'web.search': "{ query: '勾股定理' }",
    // 看图（顶层 api）：宿主给一份桩——只问「名字真的注册了吗」，
    // 取图 / 落库 / 挂下一跳的真行为在渲染层（learn/see，要 DOM 与原生桥，Node 探针跑不了）
    'see': "'https://example.com/pic.png'",
    // 子代理管理（导师专用）：宿主是桩；这组断言只问「api 在不在」——
    // 并发、等待与介入的行为在 tests/subagent.test.ts 里钉
    'subagent.create': "{ key: 'probe', name: '探针代理', system: '探针用的子代理定义，长度足以通过校验。' }",
    'subagent.run': "{ agent: 'probe', task: '探针任务' }",
    'subagent.wait': "{ seconds: 1 }",
    'subagent.view': "'probe'",
    'subagent.intervene': "'probe', '换条路走'",
    'subagent.interrupt': "'probe'",
    'subagent.resume': "'probe'",
    'subagent.delete': "'probe'",
    // 上下文压缩：真实现（纯 store 逻辑）——摘要太短会被拒，所以这里给一段够长的
    'compact': "{ summary: '极限的直觉与夹逼定理都讲完了，学习者复述时漏了有界性，已经纠正并记进错题；下一步看导数的定义。', tasks: ['把「导数」那一节的第三节补完'] }",
    // 引用 chip：生成（当场对 store 验证可定位）与交付前自查（见 learn/ops/chip）
    'chip.build': "{ type: 'doc' }",
    'chip.check': "'看：#[{type:\"doc\", path:\"微积分\"}]'",
    // 交付账：只查「名字真的注册了吗」，登记与落库由宿主管（见 useAgent 的 turnDelivery）
    'delivery.submit': "{ files: [{ path: '探针/文档', action: 'updated' }], sources: [{ title: '示例规范', url: 'https://example.com/spec' }] }",
    // 互动课堂：schema/verbs 是课堂契约自省，components/animations 查组件与入场动效库；
    // check 走节点服务（探针环境没有注入节点宿主，回「没有节点能力」同样证明注册在）；
    // register* 在 Node 探针里写内存 fallback（window 未定义），无副作用
    'classroom.schema': '',
    'classroom.verbs': '',
    'classroom.components': '',
    'classroom.animations': '',
    'classroom.sounds': '',
    'classroom.check': "{ target: 'classroom_probe' }",
    'classroom.registerComponent': "{ tag: 'ui-probe-card', name: '探针卡', description: '探针用组件', source: \"export default { kind: 'classroom-component', tag: 'ui-probe-card', component: () => <div>probe</div> }\" }",
    'classroom.registerAnimation': "{ verb: 'probeSpin', name: '探针动效', keyframes: { opacity: [0, 1] } }",
    'classroom.registerSound': "{ name: 'probe-chime', label: '探针音效', description: '探针用音效' }",
    'classroom.unregister': "{ kind: 'sound', id: 'probe-chime' }",
    // 内置浏览器：webview 元素在真实渲染层，探针给一份假的宿主（见下面 browser 桩）
    'browser.open': "'https://example.com'",
    'browser.tabs': '',
    'browser.activate': "'w:probe'",
    'browser.close': "'w:probe'",
    'browser.index': '',
    'browser.text': '1',
    'browser.inspect': '1',
    'browser.click': '1',
    'browser.fill': "1, '搜索词'",
    'browser.type': "1, '搜索词'",
    'browser.press': "'Enter'",
    'browser.scroll': '{ by: 800 }',
    'browser.query': "'button'",
    'browser.waitFor': "'button'",
    'browser.screenshot': '',
    'browser.toImage': "1, { isolate: true }",
    'browser.toMarkdown': "1",
    'browser.elementImage': "1",
    'browser.elementScreenshot': "1",
    'browser.eval': "'document.title'",
    // 外部 MCP 服务：探针里给一份假的宿主（真实现见 agent/mcp/ops）
    'mcp.list': '',
    'mcp.discover': "'探针服务'",
    'mcp.call': "'探针服务', 'probe_tool', { q: 'hello' }",
    // 基础文件系统：真实路径操作（Node 探针下回假桩，真机走主进程 IPC）
    'files.read': "''",
    'files.write': "'', '内容'",
    'files.edit': "'', { content: '新内容' }",
    'files.list': "''",
    'files.stat': "''",
    'files.mkdir': "''",
    'files.copy': "'', ''",
    'files.move': "'', ''",
    'files.delete': "''",
    'files.download': "'https://example.com/test.png', 'test.png'",
    // 基础系统进程任务
    'process.create': "{ command: 'node' }",
    'process.start': "'proc_test'",
    'process.run': "{ command: 'node' }",
    'process.wait': "'proc_test'",
    'process.status': "'proc_test'",
    'process.output': "'proc_test'",
    'process.stop': "'proc_test'",
    'process.list': '',
    'process.get': "'proc_test'",
    'process.delete': "'proc_test'",
    // 专业技能系统
    'skill.paths': "''",
    'skill.list': '',
    'skill.read': "'test-skill'",
    'skill.run': "'test-skill', 'test.js'",
    'skill.write': "{ id: 'test-skill', name: '测试' }",
    'skill.delete': "'test-skill'",
    // 视频资源与选集信息
    'video.list': '',
    'video.get': "'v-probe'",
    // 项目路径（已声明 project 节点的真实路径读写）：名单检查只问「api 在不在」；
    // 探针里没有真实声明，tree/read 等回「没有这个项目节点」的回执同样证明注册路径在
    'project.list': '',
    'project.tree': "'p1'",
    'project.read': "'p1', 'a.txt'",
    'project.write': "'p1', 'a.txt', '内容'",
    'project.edit': "'p1', 'a.txt', { content: '新内容' }",
    'project.mkdir': "'p1', 'dir'",
    'project.move': "'p1', 'a.txt', 'b.txt'",
    'project.copy': "'p1', 'a.txt', 'c.txt'",
    'project.delete': "'p1', 'a.txt'",
    // 路径放行（导师专用）：宿主给真实现（makePermissionOps + 专用桩 ask 总是选「放行」）——
    // Node 探针里设置只在内存（uid 为空，writeUserSettings 不落盘）
    'permission.list': '',
    'permission.revoke': "'C:/probe/not-allowed'",
    'permission.request': "{ path: 'C:/probe-approval', reason: '探针：外部数据集' }",
    // 名单扩张后补上的那批（数据面回归 api 组）：这批只问「名字真的注册了吗」，
    // 行为断言由各自领域的小节覆盖（examTests / methodAndSdocTests / workflowTests / workspaceTests …）
    'node.createTree': "{ tree: [{ title: '临时树节点' }] }",
    'state.read': "''",
    'state.update': "'', { mastery: 60, note: '探针' }",
    'state.mistake': "'', { pattern: '探针错法' }",
    'state.forget': "'', '探针错法'",
    'state.check': "'', { kind: 'probe', score: 80 }",
    'tmp.set': "{ key: 'probe', value: 1 }",
    'tmp.get': "'probe'",
    'tmp.has': "'probe'",
    'tmp.del': "'probe'",
    'tmp.list': '',
    'tmp.clear': '',
    'exam.read': "''",
    'exam.grade': '{ passed: true }',
    'exam.rotateSheet': '{ sheetIndex: 0, degrees: 90 }',
    'exam.previewCrop': "{ questionId: 'q1', box: [100, 50, 450, 950] }",
    'exam.cropAnswer': "{ questionId: 'q1', box: [100, 50, 450, 950] }",
    'exam.explain': "{ content: '探针讲解' }",
    'exam.delete': '{}',
    'workspace.list': "''",
    'workspace.read': "''",
    'workspace.write': "{ path: '探针.txt', content: '探针' }",
    'workspace.grep': "{ path: '探针.txt', anchors: ['探针'] }",
    'workspace.delete': "'探针.txt'",
    'workspace.move': "'探针.txt', '探针2.txt'",
    'workspace.download': "'https://example.com/test.png', 'test.png'",
    'userInfo.get': '',
    'userInfo.update': "{ nickname: '探针用户' }",
    'reading.get': "''",
    'reading.list': '',
    'reading.day': "''",
    'attention.get': "''",
    'focus.status': '',
    'web.fetch': "{ url: 'https://example.com/a' }",
    // 记忆：名单检查按注册表顺序跑（list / get 排在 create 之前），所以 store 里先种了一条
    // uuid 固定的工作记忆（见下面的 seedMemory）；这里只问「这五条真的注册了吗」
    'memory.list': '',
    'memory.get': "'probe-memory'",
    'memory.create': "{ type: 'work', title: '探针记忆二', content: '探针：再记一条' }",
    'memory.update': "'probe-memory', { content: '探针：改过的记忆' }",
    'memory.delete': "'probe-memory'",
    // 一页纸记忆（行为用例在 tests/agentApiLoopSave.test.ts）
    'memory.context': "{ scope: 'work' }",
    // 日程：同样先种一条 id 固定的（见 seedSchedule），create 之外的几条才有真对象可改
    'schedule.list': '',
    'schedule.create': "{ title: '探针新日程', time: '23:30', remindBefore: 5 }",
    'schedule.update': "'probe-schedule', { time: '22:00' }",
    'schedule.complete': "'probe-schedule'",
    'schedule.remove': "'probe-schedule'",
    // 文档设计域：组件清单 / 查询 / 注册 / 更新 / 删除（注册与更新用不存在的目标，
    // 只证明 api 真的注册了，不在探针里留外部组件状态）
    'design.component.list': '',
    'design.component.get': "'Notice'",
    'design.component.register': "{ name: '探针组件', description: '探针' }",
    'design.component.update': "{ id: 'probe-component', description: '探针' }",
    'design.component.delete': "'probe-component'",
    // 智能体名录：role 共用的只读 list（内置 + 外部 agent 的 id / 名称 / 简介）
    'agent.list': '',
    // 女娲龟专属：外部智能体的增删改查（内置 id 拒绝）
    'agentAdmin.list': '',
    'agentAdmin.get': "'probe-agent'",
    'agentAdmin.create': "{ name: '探针造物' }",
    'agentAdmin.update': "'probe-agent', { bio: '探针新简介' }",
    'agentAdmin.remove': "{ id: 'probe-agent', confirm: true }",
    // role-work：role 的 work.* / chat.*，work 的 host.*（宿主桩在 createAgentOps 里）
    'work.list': '',
    'work.status': "'调研-1'",
    'work.stop': "'调研-1'",
    'work.create': "{ name: '调研-1' }",
    'work.kill': "'调研-1'",
    'work.send': "{ name: '调研-1', text: '探针任务' }",
    'chat.send': "{ channel: 'user', text: '探针：通道检查' }",
    'host.send': "{ text: '探针交付' }",
    // 智能体团队编排（team.*）：派发器不在场时这些都要优雅应答（不能抛、不能说 api 不存在）
    'team.list': '',
    'team.status': "'tutor'",
    'team.delegate': "{ to: 'free', instruction: '探针委托' }",
    'team.complete': "{ result: '探针交付' }",
    'team.awake': '1000',
  }
  let s = staticStore()
  /*
   * 名单检查是按**注册表顺序**跑的（list → get → create → update → delete），
   * 而 memory.get / schedule.update 排在自己的 create 之前。先各料一条 uuid / id 固定的，
   * 这几条才真的读到、改到东西，而不是只证明「名字注册了」。
   */
  const seedAt = Date.now() + 3_600_000
  s = createMemory(s, { type: 'work', goalId, title: '探针记忆', content: '探针：极限讲完了' }, 'probe-memory')
  s = {
    ...s,
    schedule: {
      ...emptySchedule(),
      items: [{ id: 'probe-schedule', title: '探针日程', startAt: seedAt, remindAt: seedAt, createAt: Date.now(), updateAt: Date.now() }],
    },
  }
  let tmpStore: Record<string, unknown> = {}
  let sawTmpWrite = false
  const ops = createAgentOps({
    getLatest: () => s,
    set: (n) => { s = n },
    nodeId: () => childId,
    goalId: () => goalId,
    // 工作区同样给一份假的：名单检查只问「这三个 api 在不在」
    workspaceIo: fakeWorkspaceIo().io,
    // 项目路径同样给一份假的：名单检查只问「这九个 api 在不在」；真实现与授权口径在 learn/ops/project
    projectIo: {
      send: async (req) => {
        const path = String((req as { path?: unknown }).path ?? '')
        switch ((req as { op?: string }).op) {
          case 'list':
            return { ok: true as const, op: 'list' as const, path, entries: [] }
          case 'stat':
            return { ok: true as const, op: 'stat' as const, path, exists: false, stat: null }
          case 'read':
            return { ok: true as const, op: 'read' as const, content: '', encoding: 'utf8', size: 0 }
          case 'write':
            return { ok: true as const, op: 'write' as const, path, bytesWritten: 0 }
          case 'edit':
            return { ok: true as const, op: 'edit' as const, path, modified: false }
          default:
            return { ok: true as const, op: (req as { op: 'mkdir' | 'move' | 'copy' | 'delete' }).op, path }
        }
      },
    },
    // 读网页与搜索同样给一份假的：名单检查只问「这两个 api 在不在」
    web: {
      fetch: async (arg: unknown) => ({ title: '示例页', content: '# 示例页\n\n正文' }),
      search: async (queryOrArgs: unknown) => ({
        results: [{ rank: 1, title: '勾股定理 - 百度百科', url: 'https://example.com/pyth', snippet: '直角三角形边长关系' }],
      }),
    },
    // 画像同样给一份假的：名单检查只问「这个名字真的注册了吗」
    userInfo: {
      read: () => ({ ...emptyProfile(), nickname: '探针用户' }),
      update: async (patch) => ({ ...emptyProfile(), nickname: '探针用户', ...patch }),
    },
    tmp: () => ({ nodeId: childId, entries: tmpStore as never, onChange: (next) => { tmpStore = next; if (Object.keys(next).length) sawTmpWrite = true } }),
    // team.* 的发起方身份（探针 = 导师声部的一段会话）：名单检查只问「这五个 api 在不在」，
    // 无派发器时 delegate / status 的优雅拒绝与空状态本身就是断言对象
    teamFrom: () => ({ conversationId: 'probe-conv', agent: 'tutor', goalId }),
    // role-work 三组：工作层不在探针里真跑，只给最小宿主桩证明注册路径在
    agent: {
      list: () => [
        { id: 'tutor', name: '导师龟', bio: '探针简介' },
        { id: 'dispatcher', name: '经理龟', bio: '探针简介' },
      ],
    },
    work: {
      list: () => [],
      status: () => ({ error: '探针里没有 work 会话' }),
      stop: () => ({ ok: true }),
      create: () => ({ ok: true, name: 'probe-work' }),
      kill: () => ({ ok: true }),
      send: () => ({ ok: true, name: 'probe-work' }),
    },
    chat: { send: (input) => ({ ok: true, channel: input.channel, id: 'probe-chat' }) },
    host: { send: () => ({ ok: true, delivered: true }) },
    // 桩：这一组只查「名字真的注册了吗」，行为由 examTests 与用例各自覆盖
    exam: {
      create: () => ({ ok: true, content: '（桩）' }),
      explain: () => ({ ok: true, content: '（桩）' }),
      read: () => ({ ok: true, content: '（桩）' }),
      grade: () => ({ ok: true, content: '（桩）' }),
      rotateSheet: () => ({ ok: true, content: '（桩）' }),
      previewCrop: () => ({ ok: true, content: '（桩）' }),
      cropAnswer: () => ({ ok: true, content: '（桩）' }),
      remove: () => ({ ok: true, content: '（桩）' }),
    },
  })
  // 人机协作与界面那一组：wait / ask / tiktok / ui 都是桩（行为由界面接线保证），
  // memory 用真的 createMemoryOps（它是纯 store 逻辑，Node 里就能跑）
  let sawToast = ''
  let sawScroll: unknown = null
  let sawOpenSuper: string | null = null
  // browser 桩：名单检查只问「这九个 api 在不在」，行为断言看下面的 sawBrowserXxx
  let sawBrowserOpen = ''
  let sawBrowserActivate = ''
  let sawBrowserClose = ''
  // mcp 桩：同样只问「这三个 api 在不在」，行为断言看下面的 sawMcpCall
  let sawMcpCall = ''
  const stubRoot = { querySelectorAll: () => [] } as unknown as Element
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
    // 女娲龟的外部智能体管理面：沙箱装配只看 createExecuteTool 的入参，createAgentOps 不转发这一组
    agentAdmin: {
      list: () => [],
      get: async () => ({ ok: false, error: '探针里没有外部智能体' }),
      create: async () => ({ ok: true }),
      update: async () => ({ ok: true }),
      remove: async () => ({ ok: true }),
    },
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
    memory: createMemoryOps({ getLatest: () => s, set: (n) => { s = n }, goalId: () => goalId }),
    wait: async () => {},
    ask: async () => ({ ok: true, cancelled: false, answers: [] }),
    tiktok: async () => {},
    // 看图（顶层 api）：桩——行为断言在渲染层，这里只证明 api 存在且能通
    see: async () => ({ ok: true, uuid: 'see-probe', name: '探针图', note: '（桩）图片已附在你的下一步里', images: [] }),
    // 交付账：桩——名单检查只问「这个 api 在不在」，真正的登记与落库在宿主（useAgent 收口）
    delivery: { submit: () => ({ ok: true, files: 0, sources: 0 }) },
    ui: {
      toast: (msg) => { sawToast = msg },
      point: () => ({ located: false }),
      scroll: (req) => { sawScroll = req },
      capture: async () => ({ ok: true, images: [] }),
      domRoot: () => stubRoot,
      openSuper: ({ name }) => { sawOpenSuper = name; return { opened: true } },
    },
    browser: {
      open: async (url: string) => { sawBrowserOpen = url; return { tabId: 'w:probe', url } },
      tabs: () => ({ tabs: [{ tabId: 'w:probe', url: 'https://example.com', title: '示例页', active: true, group: 'g1' }] }),
      activate: (tabId: string) => { sawBrowserActivate = tabId; return { ok: true } },
      close: (tabId: string) => { sawBrowserClose = tabId; return { ok: true } },
      index: async () => ({ text: '[1] 示例', count: 1, title: '示例', url: 'https://example.com' }),
      text: async () => ({ ok: true, id: 1, text: '正文', totalChars: 2 }),
      inspect: async () => ({ ok: true, id: 1, tag: 'div' }),
      click: async () => ({ ok: true, tag: 'button' }),
      fill: async () => ({ ok: true, tag: 'input' }),
      type: async () => ({ ok: true, tag: 'textarea', typedChars: 3 }),
      press: async () => ({ ok: true, key: 'Enter' }),
      scroll: async () => ({ ok: true, scrollY: 0, scrollHeight: 1000, atBottom: false }),
      query: async () => ({ ok: true, selector: 'button', count: 1, matches: [] }),
      waitFor: async () => ({ ok: true, elapsedMs: 100, id: 1 }),
      screenshot: async () => ({ ok: true, url: 'moji:static/probe' }),
      toImage: async () => ({ ok: true, url: 'moji:static/probe', tag: 'article', width: 800, height: 600 }),
      elementImage: async () => ({ ok: true, url: 'moji:static/probe', tag: 'article', width: 800, height: 600 }),
      elementScreenshot: async () => ({ ok: true, url: 'moji:static/probe', tag: 'article', width: 800, height: 600 }),
      toMarkdown: async () => ({ ok: true, markdown: '# 示例', chars: 4, lines: 1 }),
      eval: async () => ({ ok: true, result: '示例' }),
    },
    // 外部 MCP 服务：桩（名单检查只问「这三个 api 在不在」；真行为见 tests/agentSkillsAndMcp.test.ts）
    mcp: {
      list: () => ({
        ok: true,
        servers: [{ id: 'probe-srv', name: '探针服务', transport: 'sse', status: 'idle', tools: [{ name: 'probe_tool', description: '探针工具' }] }],
      }),
      discover: async () => ({ ok: true, servers: [{ id: 'probe-srv', name: '探针服务', ok: true, tools: [{ name: 'probe_tool' }] }] }),
      call: async (server: string, tool: string, args?: unknown) => {
        sawMcpCall = server + ':' + tool + ':' + JSON.stringify(args ?? {})
        return { ok: true, server, tool, content: '（桩）外部结果' }
      },
    },
    // 子代理管理：桩（并发、等待与介入的行为由 tests/subagent.test.ts 用假流钉住）
    subagent: {
      create: () => ({ ok: true, key: 'probe', name: '探针代理' }),
      run: () => ({ ok: true, agent: 'probe', note: '已启动' }),
      resume: () => ({ ok: true, agent: 'probe' }),
      intervene: () => ({ ok: true, agent: 'probe', queued: 1 }),
      interrupt: () => ({ ok: true, agent: 'probe' }),
      view: () => ({ ok: true, agent: 'probe', status: 'idle', recent: [] }),
      remove: () => ({ ok: true, agent: 'probe' }),
      wait: async () => ({ deliveries: [], running: [] }),
    },
    // 路径放行：真实现（agent/permissions）+ 专用桩 ask（总是选「放行」），审批闭环在探针里走通
    permission: makePermissionOps({
      ask: async () => ({
        ok: true,
        cancelled: false,
        answers: [{ id: 'approve', type: 'single', prompt: '放行？', picked: ['放行'], pickedIds: ['yes'] }],
      }),
    }),
  })
  for (const name of SANDBOX_API_NAMES) {
    const args = calls[name]
    if (args === undefined) {
      ok(false, '名单里的 ' + name + ' 没有测试用例（新增 api 时补一条）')
      continue
    }
    const body = '((api)=>{ return await api.' + name + '(' + args + ') })'
    const r = await tool.run({ description: '名单检查', body }, { nodeId: childId, goalId })
    if (name === 'ui.superdoc' && !r.ok) console.log('DEBUG ui.superdoc →', r.content.slice(0, 300))
    ok(!r.content.includes('沙箱里没有这个 api'), '名单里的 ' + name + ' 真的存在', r.content.slice(0, 120))
  }
  // 目录对账：设置 → 开发者里那份「api 上下文管理」（agent/apiCatalog）是手工维护的第二份名单，
  // 漏跟的后果很安静——页面上列着一条不存在的 api，或者新加的 api 谁也不知道它存在。
  const catalogNames = SANDBOX_API_CATALOG.flatMap((g) => g.items.map((i) => i.name))
  const nameSet = new Set<string>(SANDBOX_API_NAMES)
  for (const n of catalogNames) ok(nameSet.has(n), 'api 目录里的 ' + n + ' 真的在沙箱名单里')
  for (const n of SANDBOX_API_NAMES) ok(catalogNames.includes(n), '沙箱名单里的 ' + n + ' 在 api 目录里有一条')
  ok(catalogNames.length === nameSet.size, '目录与名单的条数一致（没有重复、没有漏）', { catalog: catalogNames.length, names: nameSet.size })

  // 新 api 的行为抽两条钉住：ui.dom 的门面真的可用
  ok(sawToast === '你好' && !!sawScroll, 'ui.toast / ui.scroll 都到了宿主')
  ok(sawOpenSuper === '探针文档', 'ui.superdoc 把要开的文档名递给了宿主', sawOpenSuper)
  // __help 三级：组 / 单条 / 根。假沙箱把它们当普通调用转回宿主，execute 的 callApi 兜底渲染
  const groupHelp = await tool.run({ description: '组 help', body: '((api)=>{ return await api.node.__help() })' }, { nodeId: childId, goalId })
  ok(groupHelp.ok && groupHelp.content.includes('node.get'), 'api.node.__help() 列出组内 api', groupHelp.content.slice(0, 150))
  const apiHelp = await tool.run({ description: '单条 help', body: '((api)=>{ return await api.node.get.__help() })' }, { nodeId: childId, goalId })
  ok(apiHelp.ok && apiHelp.content.includes('示例：') && apiHelp.content.includes('api.node.get'), 'api.node.get.__help() 带签名与示例', apiHelp.content.slice(0, 150))
  const rootHelp = await tool.run({ description: '根 help', body: '((api)=>{ return await api.__help() })' }, { nodeId: childId, goalId })
  ok(rootHelp.ok && rootHelp.content.includes('api.node') && rootHelp.content.includes('api.<组>.<api>.__help()'), 'api.__help() 是组总览并教用法', rootHelp.content.slice(0, 150))
  const bogusHelp = await tool.run({ description: '不存在的组', body: '((api)=>{ return await api.nope.__help() })' }, { nodeId: childId, goalId })
  ok(bogusHelp.content.includes('await api.__help()'), '查不存在的组给出指路而不是空话', bogusHelp.content.slice(0, 120))
  ok(
    sawBrowserOpen === 'https://example.com' &&
      sawBrowserActivate === 'w:probe' &&
      sawBrowserClose === 'w:probe',
    'browser 这一组真的到了宿主（开站 / 切页签 / 关页签）',
    { sawBrowserOpen, sawBrowserActivate, sawBrowserClose },
  )
  ok(
    sawMcpCall === '探针服务:probe_tool:{"q":"hello"}',
    'mcp 这一组真的到了宿主（服务 / 工具 / 参数原样递过去）',
    sawMcpCall,
  )
  // permission 这一组走的是真实现（agent/permissions + 桩 ask 总是批准）：
  // 名单检查里 permission.request 已经过一次审批——这里钉「agent-用户-系统」的闭环：
  // 批准由宿主落进放行配置（Node 里是内存份），清单查得到、重复放行不再弹、撤销真的撤。
  const permList = await tool.run({ description: '放行清单', body: '((api)=>{ return await api.permission.list() })' }, { nodeId: childId, goalId })
  ok(permList.ok && permList.content.includes('C:/probe-approval'), '批准过的目录出现在 permission.list 里', permList.content.slice(0, 220))
  const permAgain = await tool.run({ description: '重复放行', body: "((api)=>{ return await api.permission.request({ path: 'C:/probe-approval' }) })" }, { nodeId: childId, goalId })
  ok(permAgain.ok && permAgain.content.includes('alreadyAccessible'), '已在作用域内时不再弹审批', permAgain.content.slice(0, 200))
  const permRevoke = await tool.run({ description: '撤销放行', body: "((api)=>{ return await api.permission.revoke('C:/probe-approval') })" }, { nodeId: childId, goalId })
  ok(permRevoke.ok && permRevoke.content.includes('"removed"'), 'permission.revoke 撤掉已放行的目录', permRevoke.content.slice(0, 200))
  // ui.point 的行号定位：源文行要先剥成渲染文本里找得到的纯文字——
  // agent 实测拿原始源文行去搜渲染结果，除了纯散文行一律 located:false
  ok(plainLineOf('## 微积分基本定理') === '微积分基本定理', '标题行剥掉井号', plainLineOf('## 微积分基本定理'))
  ok(plainLineOf('- [导数](moji:learn "变化率") 是基础') === '导数 是基础', '链接行只留链接文字', plainLineOf('- [导数](moji:learn "变化率") 是基础'))
  ok(plainLineOf('1. **重点**：看 `这里`') === '重点：看 这里', '强调与行内代码剥掉标记', plainLineOf('1. **重点**：看 `这里`'))
  // 选配的组没注入时应当不存在——用另起一个不带 exam 的工具来验，别和上面那份混着用
  const bare = createExecuteTool({ ...ops, exam: undefined, runSandbox: fakeRunner })
  const exam = await bare.run({ description: '名单检查', body: '((api)=>{ return await api.exam.read() })' }, { nodeId: childId, goalId })
  ok(exam.content.includes('沙箱里没有这个 api'), '没注入 exam 时它确实不存在', exam.content.slice(0, 120))

  // 子代理的 api 白名单（apiAllow）是通道口的硬校验，不是提示词君子协定：
  // 名单外的组当场被拒（报错里写明开放了哪些组），名单内的组照常放行。
  const sub = createExecuteTool({ ...ops, runSandbox: fakeRunner, apiAllow: ['web', 'tmp'] })
  const denied = await sub.run({ description: '越权取节点', body: '((api)=>{ return await api.node.list() })' }, { nodeId: childId, goalId })
  ok(!denied.ok && denied.content.includes('只开放了'), 'apiAllow 名单外的组当场被拒', denied.content.slice(0, 160))
  const allowed = await sub.run({ description: '搜索', body: "((api)=>{ return await api.web.search('勾股定理') })" }, { nodeId: childId, goalId })
  ok(allowed.ok && (allowed.content.includes('baidu') || allowed.content.includes('百度百科') || allowed.content.includes('勾股定理')), 'apiAllow 名单内的组照常放行', { content: allowed.content.slice(0, 120) })
  const help = await sub.run({ description: '根 help', body: '((api)=>{ return await api.help() })' }, { nodeId: childId, goalId })
  ok(help.ok && help.content.includes('api.node'), 'api.help 恒在场，不受 apiAllow 限制', help.content.slice(0, 120))

  // 动态提示词注入的触发口已退役（2026-11 全量静态提示词）：execute 不再有 onPromptModule
  // 通道，规程随系统提示词首轮在场、登记工作流的 prompt 在轮首注入（见 useAgent/hook）。
  // 这里钉的是新契约：plot 围栏写入本身照常生效（内容嗅探没了，写入语义不变）。
  const modTool = createExecuteTool({ ...ops, runSandbox: fakeRunner })
  const plotWrite = await modTool.run(
    { description: '内容写入', body: "((api)=>{ return await api.node.update('n2', { data: { description: '', teaching: '看图：\\n\\n```plot\\n{ \"data\": [] }\\n```' } }) })" },
    { nodeId: childId, goalId },
  )
  ok(plotWrite.ok === true, '写入 plot 围栏照常落盘（触发注入已退役）', plotWrite.content.slice(0, 120))

  // 引用 chip 的行为（learn/ops/chip）：build 生成必带 nodeId（点得开的保证）、
  // 编造的 path 拒绝生成、check 把坏 chip 逐颗点出来。
  const chipOk = await tool.run({ description: 'chip', body: "((api)=>{ return await api.chip.build({ type: 'doc', path: '微积分' }) })" }, { nodeId: childId, goalId })
  ok(chipOk.ok && chipOk.content.includes('nodeId') && chipOk.content.includes('n1'), 'chip.build 生成的 chip 带 nodeId（点得开的保证）', chipOk.content.slice(0, 180))
  const chipBad = await tool.run({ description: 'chip', body: "((api)=>{ return await api.chip.build({ type: 'doc', path: '【不存在】/教学' }) })" }, { nodeId: childId, goalId })
  ok(!chipBad.ok, 'chip.build 对编造的 path 拒绝生成', chipBad.content.slice(0, 160))
  const chipCk = await tool.run(
    { description: 'chip', body: "((api)=>{ return await api.chip.check('看：#[{type:\"doc\", path:\"不存在\"}]') })" },
    { nodeId: childId, goalId },
  )
  ok(chipCk.ok && chipCk.content.includes('"invalid":1'), 'chip.check 把定位不到的 chip 点出来', chipCk.content.slice(0, 220))
}

