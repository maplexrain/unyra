/**
 * Probe group: document / node / executor api surface (sections 3, 4 of the original file).
 *
 * - toolTests (section 3): a fake sandbox runner exercises the whole buildApi + learn/agentOps path;
 * - apiNameTests (section 4): the sandbox-injected api list must match what is actually registered, and
 *   reconcile against the api directory.
 *
 * Shared fixtures (ok / baseStore / harness / fakeRunner / staticStore and uuid constants) live in
 * ./harness.
 */
import { getChildren, getNode } from '../../src/learn/v4/selectors'
import { createAgentOps } from '../../src/learn/agentOps'
import { loadAgentSettings, saveAgentSettings } from '../../src/agent/settings'
import { createExecuteTool, plainLineOf } from '../../src/agent/tools'
import { createTaskOps } from '../../src/agent/work/task'
import type { WorkTask } from '../../src/agent/types'
import type { WorkflowDefinition } from '../../src/agent/workflow/types'
import { createMemory, createMemoryOps } from '../../src/learn/memory'
import { emptySchedule } from '../../src/learn/schedule'
import { SANDBOX_API_NAMES } from '../../src/agent/sandboxWorker'
import { SANDBOX_API_CATALOG } from '../../src/agent/apiCatalog'
import { emptyProfile } from '../../src/user/types'
import {
  baseStore,
  childId,
  fakeRunner,
  goalId,
  harness,
  jsonOf,
  ok,
  rootId,
  staticStore,
} from './harness'

/* ---------- 3. Behavior of the execute tool (fake sandbox runner) (runner and harness themselves see ./harness) ---------- */
export async function toolTests() {
  const h = harness(baseStore(), childId)

  /* Node universe (V4 flat channel): list → get → help → create → update → link/unlink → delete */

  const rList = await h.run("((api)=>{ const l = await api.node.list(); return { count: l.count, doc: l.nodes.find((n)=>n.title==='极限'), rootIsRoot: l.nodes.find((n)=>n.title==='微积分').isRoot } })")
  ok(rList.ok && rList.content.includes('"count":3'), 'node.list 列出全图（文档 + 附身大纲 + 笔记）', rList.content.slice(0, 260))
  const listJson = jsonOf(rList) as { doc: { id: string; parentIds: string[]; childIds: string[] } }
  const docId = listJson.doc.id
  ok(listJson.doc.parentIds[0] === rootId && listJson.doc.childIds.length === 1, 'list 每项带上下游（不返回 entry 伪节点）', listJson.doc)

  const rGet = await h.run("((api)=>{ const v = await api.node.get(" + JSON.stringify(docId) + "); return { kind: v.kind, title: v.title, teaching: v.data.teaching, kids: v.children.length } })")
  ok(rGet.ok && rGet.content.includes('"kind":"doc"') && rGet.content.includes('极限的正文'), 'node.get 一次拿全：身份 + data + 上下游', rGet.content.slice(0, 240))

  const rHelp = await h.run("((api)=>{ const h = await api.node.help('doc'); return { topo: h.topology, upd: h.updateFields.length } })")
  ok(rHelp.ok && rHelp.content.includes('Universal linking'), 'node.help(kind) 现查字段与通用拓扑（从注册表派生）', rHelp.content.slice(0, 240))

  const rBadGet = await h.run("((api)=>{ return await api.node.get('entry:') })")
  ok(rBadGet.content.includes('No node with id "entry:"'), '不存在的 id 回结构化错误（无对象门面）', rBadGet.content.slice(0, 200))

  const rCreate = await h.run("((api)=>{ return await api.node.create({ kind: 'doc', title: '夹逼定理', parentId: " + JSON.stringify(docId) + " }) })")
  const madeId = (jsonOf(rCreate) as { id?: string }).id ?? ''
  ok(rCreate.ok && !!madeId && h.store().edges.some((e) => e.from === docId && e.to === madeId), 'node.create 带 parentId 即建边', rCreate.content.slice(0, 200))

  const rUpdate = await h.run("((api)=>{ return await api.node.update(" + JSON.stringify(madeId) + ", { title: '夹逼定理（正式）', data: { teaching: '## 夹逼' } }) })")
  ok(rUpdate.ok && h.store().nodes[madeId]?.title === '夹逼定理（正式）', 'node.update 改标题 + 正文（字段级 patch）', rUpdate.content.slice(0, 200))
  ok(h.store().nodes[madeId]?.data.teaching === '## 夹逼', '正文逐字落进 store')

  const rFile = await h.run("((api)=>{ return await api.node.create({ kind: 'file', title: '错题本.md', data: { fileKind: 'local', url: '@files/错题本.md', cachedContent: '第一道错题' }, parentId: " + JSON.stringify(docId) + " }) })")
  const fileId = (jsonOf(rFile) as { id?: string }).id ?? ''
  ok(rFile.ok && getNode(h.store(), fileId)?.kind === 'file' && (getNode(h.store(), fileId)?.data as { cachedContent?: string }).cachedContent === '第一道错题', '文件节点是独立节点，缓存正文随实体', rFile.content.slice(0, 200))

  // Universal interlink: any type can be mounted as an ordinary downstream (a summary node here verifies the registry no longer has an allowlist)
  const rGroup = await h.run("((api)=>{ return await api.node.create({ kind: 'group', title: '极限归纳', parentId: " + JSON.stringify(docId) + ", data: { memberIds: [] } }) })")
  const groupId = (jsonOf(rGroup) as { id?: string }).id ?? ''
  ok(rGroup.ok && getChildren(h.store(), docId, 'group').some((n) => n.id === groupId), '任意类型都能挂：归纳节点也能作为普通下游', rGroup.content.slice(0, 200))

  const rLink = await h.run("((api)=>{ const r = await api.node.create({ kind: 'doc', title: '散文档' }); const l = await api.node.link(" + JSON.stringify(rootId) + ", r.id); return { ...l, made: r.id } })")
  const linkedId = (jsonOf(rLink) as { made?: string }).made ?? ''
  ok(rLink.ok && h.store().edges.some((e) => e.from === rootId && e.to === linkedId), 'node.link 建边（游离 → 有主）', rLink.content.slice(0, 200))
  const rUnlink = await h.run("((api)=>{ return await api.node.unlink(" + JSON.stringify(rootId) + ", " + JSON.stringify(linkedId) + ") })")
  ok(rUnlink.ok && !h.store().edges.some((e) => e.to === linkedId), 'node.unlink 断边（节点不删）', rUnlink.content.slice(0, 160))

  const rDelFile = await h.run("((api)=>{ return await api.node.delete(" + JSON.stringify(fileId) + ") })")
  ok(rDelFile.ok && !h.store().nodes[fileId], 'node.delete 删文件节点只删它自己', rDelFile.content.slice(0, 160))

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
    // Top-level path roster: no args, returns one text block (prefix + indented tree; the host fills context each turn)
    pathlist: '',
    // Node channel: twelve V4 flat calls (read / search / create / update / partial edit / link / unlink / delete / summary add-remove / field lookup)
    // Behavioral cases are in the 'node channel' and 'node universe' sections of toolTests; here only 'is the name really registered' is asked
    'node.list': '',
    'node.get': "'微积分'",
    'node.search': "'微积分'",
    'node.create': "{ kind: 'file', title: '探针笔记.md', data: { fileKind: 'local', url: '@files/探针笔记.md' } }",
    'node.createMany': "{ items: [{ kind: 'doc', title: '探针批量', tags: ['探针'] }] }",
    'node.delete': "'探针笔记.md'",  // Delete the file node created on the line above (receipt even when missing; likewise proves the api is present)
    // update / link / unlink all use a non-existent id: only proves the channel exists and the error can be reported structurally (behavioral assertions live in toolTests)
    'node.update': "'no-such-node', { data: { teaching: 'x' } }",
    'node.edit': "'no-such-node', { append: 'x' }",
    'node.link': "'no-such-parent', 'no-such-child'",
    'node.unlink': "'no-such-parent', 'no-such-child'",
    'node.groupAdd': "'no-such-group', 'no-such-member'",
    'node.groupRemove': "'no-such-group', 'no-such-member'",
    'node.help': "'doc'",
    // File content generation specs and workflow definitions live in built-in skills now;
    // the retired fileSpec / workflow API groups are intentionally absent from this probe.
    // Paper and classroom XML: registered as standalone sandbox capabilities; behavior is pinned by fileContent / classroom unit tests
    'exam.create': "{ title: '探针卷', kind: 'quiz', level: 'easy', minutes: 0, questions: [] }",
    'classroom.xml': "{}",
    'classroom.parse': "'<lesson version=\"1\"></lesson>'",
    // Persistence functions (create / list / delete / call)
    'method.list': '',
    'method.create': "{ name: '探针函数', code: '((api)=>{ return 1 })' }",
    'method.delete': "'探针函数'",
    'method.call': "'探针函数', 21",
    // Self-describing capability index
    'help': '',
    // work task list (workflow definitions moved to built-in skills; no workflow API group)
    'task.create': "{ title: '探针任务', todos: ['第一步'] }",
    'task.list': '',
    'task.add': "{ title: '第二步' }",
    'task.delete': '0',
    'task.update': "{ index: 0, flag: true }",
    'task.submit': '{}',
    'code.silent': "{ key: '0123456789abcdef', reason: '探针：只有定义' }",
    // Human-machine collaboration and UI: host capabilities are stubs (see the injection below in createExecuteTool)
    'wait': '0',
    'ask': "{ title: '确认', questions: [{ type: 'short', prompt: '怎么继续？' }] }",
    'tiktok': '',
    'ui.toast': "'你好'",
    'ui.point': "{ line: 1 }",
    'ui.scroll': "{ to: 'top' }",
    'ui.screenshot': '',
    'ui.superdoc': "'微积分', '探针文档'",
    // ui.dom goes through the in-process direct-call channel: the callback gets the facade on the host side (the real sandbox builds the facade on the Worker side; behavior matches)
    'ui.dom': "async (root) => ({ e: await root.exists('p'), c: await root.count('p') })",
    // Web search and page fetch (based on the official DeepSeek Search API and Fetch API)
    'fetch': "{ url: 'https://example.com/a' }",
    'web.search': "{ query: '勾股定理' }",
    'web.images': "{ query: '勾股定理 图形' }",
    // Figure reading (top-level api): the host supplies a stub — only 'is the name really registered' is asked,
    // the real behavior of fetching / storing / hanging off the next hop lives in the renderer (learn/see, needs the DOM and native bridge; the Node probe can't run it)
    'see': "'https://example.com/pic.png'",
    // Subagent management (tutor-only): the host is a stub; this group of assertions only asks 'does the api exist' —
    // concurrency, waiting, and intervention behavior are pinned in tests/subagent.test.ts
    'subagent.create': "{ key: 'probe', name: '探针代理', system: '探针用的子代理定义，长度足以通过校验。' }",
    'subagent.run': "{ agent: 'probe', task: '探针任务' }",
    'subagent.wait': "{ seconds: 1 }",
    'subagent.view': "'probe'",
    'subagent.intervene': "'probe', '换条路走'",
    'subagent.interrupt': "'probe'",
    'subagent.resume': "'probe'",
    'subagent.delete': "'probe'",
    // Context compaction: the real implementation (pure store logic) — an over-short summary gets rejected, so this gives a long enough one
    'compact': "{ summary: '极限的直觉与夹逼定理都讲完了，学习者复述时漏了有界性，已经纠正并记进错题；下一步看导数的定义。', tasks: ['把「导数」那一节的第三节补完'] }",
    // Delivery ledger: only checks 'is the name really registered'; registration and persistence are the host's job (see useAgent's turnDelivery)
    'delivery.submit': "{ files: [{ path: '探针/文档', action: 'updated' }], sources: [{ title: '示例规范', url: 'https://example.com/spec' }] }",
    // Interactive classroom: schema/verbs introspect the classroom contract, components/animations check component and entrance-animation libraries;
    // check goes through the node service (the probe environment has no injected node host; a 'no node capability' receipt likewise proves registration);
    // register* writes an in-memory fallback in the Node probe (window is undefined), with no side effects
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
    // Built-in browser: the webview element lives in the real renderer; the probe supplies a fake host (see the browser stub below)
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
    'browser.handoff': "{ title: '请登录', description: '扫码登录后继续' }",
    // Base filesystem: real path operations (under the Node probe a fake stub returns; on a real device it goes through the main-process IPC)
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
    'files.imagesToPdf': "{ images: [], output: 'probe.pdf' }",
    // Base system process tasks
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
    // MCP: fixed work apis, all via the main-process client (no bridge under the Node probe, returns ok:false)
    'mcp.servers': '',
    'mcp.tools': "'mcp_test'",
    'mcp.call': "'mcp_test', 'echo', { text: 'hi' }",
    'mcp.resources': "'mcp_test'",
    'mcp.readResource': "'mcp_test', 'file:///a.txt'",
    'mcp.prompts': "'mcp_test'",
    'mcp.prompt': "'mcp_test', 'greet', { name: 'hi' }",
    'mcp.ping': "'mcp_test'",
    'mcp.close': "'mcp_test'",
    'mcp.raw': "'mcp_test', 'tools/list', {}",
    // Professional skill system
    'skill.paths': "''",
    'skill.list': '',
    'skill.read': "'test-skill'",
    'skill.run': "'test-skill', 'test.js'",
    'skill.write': "{ id: 'test-skill', name: '测试' }",
    'skill.delete': "'test-skill'",
    // Video resources and episode information
    'video.list': '',
    'video.get': "'v-probe'",
    // Project paths (real path read/write of declared project nodes): the list check only asks 'does the api exist';
    // there is no real declaration in the probe; a 'no such project node' receipt from tree/read likewise proves the registration path exists
    // The batch added after the list expansion (data-surface regression api group): this batch only asks 'is the name really registered',
    // behavioral assertions are covered by each domain's own section (examTests / methodAndSdocTests / workflowTests …)
    'node.createTree': "{ tree: [{ title: '临时树节点' }] }",
    'state.read': "''",
    'state.update': "'', { mastery: 60, note: '探针' }",
    'state.mistake': "'', { pattern: '探针错法' }",
    'state.forget': "'', '探针错法'",
    'state.check': "'', { kind: 'probe', score: 80 }",
    'relay.put': "{ name: 'probe', data: 1 }",
    'relay.get': "'probe'",
    'relay.has': "'probe'",
    'relay.update': "{ name: 'probe', description: '探针' }",
    'relay.list': '',
    'relay.logs': "{ name: 'probe' }",
    'relay.remove': "'probe'",
    'exam.read': "''",
    'exam.bank': '{ limit: 100 }',
    'exam.grade': '{ passed: true }',
    'exam.rotateSheet': '{ sheetIndex: 0, degrees: 90 }',
    'exam.previewCrop': "{ questionId: 'q1', box: [100, 50, 450, 950] }",
    'exam.cropAnswer': "{ questionId: 'q1', box: [100, 50, 450, 950] }",
    'exam.explain': "{ content: '探针讲解' }",
    'exam.delete': '{}',
    'userInfo.get': '',
    'userInfo.update': "{ nickname: '探针用户' }",
    'userInfo.setAvatar': "'@files/avatar.png'",
    'reading.get': "''",
    'reading.list': '',
    'reading.day': "''",
    'attention.get': "''",
    'focus.status': '',
    'web.fetch': "{ url: 'https://example.com/a' }",
    // Memory: the list check runs in registry order (list / get come before create), so one entry is seeded into the store first
    // a fixed-uuid working memory (see seedMemory below); here only 'are these five really registered' is asked
    'memory.list': '',
    'memory.get': "'probe-memory'",
    'memory.create': "{ type: 'work', title: '探针记忆二', content: '探针：再记一条' }",
    'memory.update': "'probe-memory', { content: '探针：改过的记忆' }",
    'memory.delete': "'probe-memory'",
    // One-page memory (behavioral cases in tests/agentApiLoopSave.test.ts)
    'memory.context': "{ scope: 'work' }",
    // Schedule: likewise seed one with a fixed id first (see seedSchedule); the entries besides create have a real object to modify
    'schedule.list': '',
    'schedule.create': "{ title: '探针新日程', time: '23:30', remindBefore: 5 }",
    'schedule.update': "'probe-schedule', { time: '22:00' }",
    'schedule.complete': "'probe-schedule'",
    'schedule.remove': "'probe-schedule'",
    // Document design domain: component listing / query / register / update / delete (register and update use a non-existent target,
    // only proving the api is really registered; no external component state is left behind in the probe)
    'design.component.list': '',
    'design.component.get': "'Notice'",
    'design.component.register': "{ name: '探针组件', description: '探针' }",
    'design.component.update': "{ id: 'probe-component', description: '探针' }",
    'design.component.delete': "'probe-component'",
    // Agent directory: the read-only list shared by role (built-in + external agent id / name / summary)
    'agent.list': '',
    // Agent self-service strategy: the probe host has no agent identity, so the list check only proves the
    // names are mounted; the real claim / strategy semantics live in tests/nodeClaim.test.ts and
    // tests/agentStrategyBubble.test.tsx
    'agent.strategies': '',
    'agent.setStrategy': "{ role: { depth: 'balanced' } }, '探针：调一下策略'",
    // Creator-role-only creation: the probe host stubs persistence so only the mounted name/arguments are checked
    'agent.create': "{ name: '探针智能体', bio: '探针简介', rolePrompt: '你是探针智能体。' }",
    // Node claim (write lease): same host has no actor, so these answer the actionable refusal instead of
    // claiming; the read-back / blocking behavior is pinned in tests/nodeClaim.test.ts
    'node.claim': JSON.stringify(childId),
    'node.release': JSON.stringify(childId),
    // role-work: role's work.* / chat.*, work's host.* (host stub lives in createAgentOps)
    'work.list': '',
    'work.status': "'调研-1'",
    'work.stop': "'调研-1'",
    'work.create': "{ name: '调研-1' }",
    'work.kill': "'调研-1'",
    'work.send': "{ name: '调研-1', text: '探针任务' }",
    'chat.send': "{ channel: 'user', text: '探针：通道检查' }",
    'host.send': "{ text: '探针交付' }",
    // Agent team orchestration (team.*): without the dispatcher present these must answer gracefully (no throw, no 'api does not exist')
    'team.list': '',
    'team.status': "'tutor'",
    'team.delegate': "{ to: 'free', instruction: '探针委托' }",
    'team.complete': "{ result: '探针交付' }",
    'team.awake': '1000',
    // Setting module center: fixed role/work group; the probe stubs the host side (real behavior in tests/settingCenter.test.ts)
    'setting.list': '',
    'setting.search': "'音量'",
    'setting.set': "'appearance.theme', { theme: 'dark' }, '探针：切换深色主题'",
    // Agent scheduled starts (role only): the probe stubs the host side (real behavior in tests/agentSchedule.test.ts)
    'agentSchedule.list': '',
    'agentSchedule.create': "{ purpose: '探针：检查今日计划', count: 1, intervalMinutes: 30 }",
    'agentSchedule.cancel': "'probe-agent-schedule'",
  }
  let s = staticStore()
  /*
   * The list check runs in **registry order** (list → get → create → update → delete), and
   * memory.get / schedule.update come before their own create. Seed one entry each with fixed uuid /
   * id first, so these entries actually read and modify something, rather than only proving 'the name
   * is registered'.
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
  let relayBook: Record<string, unknown> = {}
  const ops = createAgentOps({
    getLatest: () => s,
    set: (n) => { s = n },
    nodeId: () => childId,
    goalId: () => goalId,
    // Page reading and search likewise get a fake: the list check only asks 'do these two apis exist'
    web: {
      fetch: async (arg: unknown) => ({ title: '示例页', content: '# 示例页\n\n正文' }),
      search: async (queryOrArgs: unknown) => ({
        results: [{ rank: 1, title: '勾股定理 - 百度百科', url: 'https://example.com/pyth', snippet: '直角三角形边长关系' }],
      }),
      images: async () => ({ ok: false, found: [], error: '（桩）' }),
    },
    // Profile likewise gets a fake: the list check only asks 'is this name really registered'
    userInfo: {
      read: () => ({ ...emptyProfile(), nickname: '探针用户' }),
      update: async (patch) => ({ ...emptyProfile(), nickname: '探针用户', ...patch }),
    },
    relay: () => ({ goalId, book: relayBook as never, onChange: (next) => { relayBook = next } }),
    // The team.* initiator identity (probe = one turn of the tutor voice): the list check only asks 'do these five apis exist',
    // without a dispatcher, delegate / status's graceful rejection and empty state are themselves the assertion target
    teamFrom: () => ({ conversationId: 'probe-conv', agent: 'tutor', goalId }),
    // role-work three groups: the work layer isn't really run in the probe; only a minimal host stub proves the registration path exists
    agent: {
      list: () => [
        { id: 'tutor', name: '导师龟', bio: '探针简介' },
        { id: 'dispatcher', name: '助理龟', bio: '探针简介' },
      ],
      // Bound to the calling entity in production (src/learn/roleWork/agentOps.ts): the stub returns the
      // same serializable view shape, so the list check only proves the two names are mounted
      strategies: () => ({ role: [], work: [] }),
      setStrategy: (selection: unknown) => ({ ok: true, selection }),
      create: (input: unknown) => ({ ok: true, agent: { id: 'probe-agent', name: (input as { name?: string })?.name ?? '' } }),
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
    // Stub: this group only checks 'is the name really registered'; behavior is covered by examTests and each case
    exam: {
      create: () => ({ ok: true, content: '（桩）' }),
      bank: () => ({ ok: true, content: '（桩）' }),
      explain: () => ({ ok: true, content: '（桩）' }),
      read: () => ({ ok: true, content: '（桩）' }),
      grade: () => ({ ok: true, content: '（桩）' }),
      rotateSheet: () => ({ ok: true, content: '（桩）' }),
      previewCrop: () => ({ ok: true, content: '（桩）' }),
      cropAnswer: () => ({ ok: true, content: '（桩）' }),
      remove: () => ({ ok: true, content: '（桩）' }),
    },
  })
  // Human-machine collaboration and UI group: wait / ask / tiktok / ui are all stubs (behavior guaranteed by the UI wiring),
  // memory uses the real createMemoryOps (it is pure store logic, runnable in Node)
  let sawToast = ''
  let sawScroll: unknown = null
  let sawOpenSuper: string | null = null
  // browser stub: the list check only asks 'do these nine apis exist'; behavioral assertions see the sawBrowserXxx below
  let sawBrowserOpen = ''
  let sawBrowserActivate = ''
  let sawBrowserClose = ''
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
    // Agent scheduled starts: stub — the list check only proves agentSchedule.list / create / cancel are mounted (real behavior in tests/agentSchedule.test.ts)
    agentSchedule: {
      list: () => ({ ok: true, agentId: 'probe-agent', schedules: [] }),
      create: (input: unknown) => ({ ok: true, schedule: { id: 'probe-agent-schedule', input } }),
      cancel: (id: string) => ({ ok: true, schedule: { id } }),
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
    // Figure reading (top-level api): stub — behavioral assertions are in the renderer; here only proving the api exists and responds
    see: async () => ({ ok: true, uuid: 'see-probe', name: '探针图', note: '（桩）图片已附在你的下一步里', images: [] }),
    // Delivery ledger: stub — the list check only asks 'does this api exist'; real registration and persistence are on the host (useAgent closes it out)
    delivery: { submit: () => ({ ok: true, files: 0, sources: 0 }) },
    // Setting module center: stub — the list check only proves setting.list / search / set are mounted (real behavior in tests/settingCenter.test.ts)
    setting: {
      list: () => ({ ok: true, modules: [{ id: 'appearance.theme', signature: 'api.setting.set("appearance.theme", { theme?: string })' }] }),
      search: (pattern: string) => ({ ok: true, modules: [{ id: 'notify.agent' }], pattern }),
      set: (id: string, patch: Record<string, unknown>, description?: string) => ({ ok: true, id, applied: patch, description }),
    },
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
      handoff: async () => ({ ok: true, waiting: true }),
    },
    // Subagent management: stub (concurrency, waiting, and intervention behavior are pinned with a fake stream in tests/subagent.test.ts)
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
    ok(!r.content.includes('No such api in the sandbox'), '名单里的 ' + name + ' 真的存在', r.content.slice(0, 120))
  }
  // Directory reconciliation: the 'api context management' list under Settings → Developer (agent/apiCatalog) is a hand-maintained second list,
  // missing it fails quietly — a non-existent api listed on the page, or no one knowing a newly added api exists.
  const catalogNames = SANDBOX_API_CATALOG.flatMap((g) => g.items.map((i) => i.name))
  const nameSet = new Set<string>(SANDBOX_API_NAMES)
  for (const n of catalogNames) ok(nameSet.has(n), 'api 目录里的 ' + n + ' 真的在沙箱名单里')
  for (const n of SANDBOX_API_NAMES) ok(catalogNames.includes(n), '沙箱名单里的 ' + n + ' 在 api 目录里有一条')
  ok(catalogNames.length === nameSet.size, '目录与名单的条数一致（没有重复、没有漏）', { catalog: catalogNames.length, names: nameSet.size })

  // Two behaviors of the new api are pinned: the ui.dom facade is really usable
  ok(sawToast === '你好' && !!sawScroll, 'ui.toast / ui.scroll 都到了宿主')
  ok(sawOpenSuper === '探针文档', 'ui.superdoc 把要开的文档名递给了宿主', sawOpenSuper)
  // __help three levels: group / single entry / root. The fake sandbox turns them into ordinary calls back to the host; execute's callApi falls back to render
  const groupHelp = await tool.run({ description: '组 help', body: '((api)=>{ return await api.node.__help() })' }, { nodeId: childId, goalId })
  ok(groupHelp.ok && groupHelp.content.includes('node.get'), 'api.node.__help() 列出组内 api', groupHelp.content.slice(0, 150))
  const apiHelp = await tool.run({ description: '单条 help', body: '((api)=>{ return await api.node.get.__help() })' }, { nodeId: childId, goalId })
  ok(apiHelp.ok && apiHelp.content.includes('Example:') && apiHelp.content.includes('api.node.get'), 'api.node.get.__help() 带签名与示例', apiHelp.content.slice(0, 150))
  const rootHelp = await tool.run({ description: '根 help', body: '((api)=>{ return await api.__help() })' }, { nodeId: childId, goalId })
  ok(rootHelp.ok && rootHelp.content.includes('api.node') && rootHelp.content.includes('api.<group>.<api>.__help()'), 'api.__help() 是组总览并教用法', rootHelp.content.slice(0, 150))
  const bogusHelp = await tool.run({ description: '不存在的组', body: '((api)=>{ return await api.nope.__help() })' }, { nodeId: childId, goalId })
  ok(bogusHelp.content.includes('await api.__help()'), '查不存在的组给出指路而不是空话', bogusHelp.content.slice(0, 120))
  ok(
    sawBrowserOpen === 'https://example.com' &&
      sawBrowserActivate === 'w:probe' &&
      sawBrowserClose === 'w:probe',
    'browser 这一组真的到了宿主（开站 / 切页签 / 关页签）',
    { sawBrowserOpen, sawBrowserActivate, sawBrowserClose },
  )
  // ui.point line-number location: the source line must first be stripped to plain text findable in the rendered result —
  // the agent once searched the rendered result with the raw source line, and every non-plain-prose line was located:false
  ok(plainLineOf('## 微积分基本定理') === '微积分基本定理', '标题行剥掉井号', plainLineOf('## 微积分基本定理'))
  ok(plainLineOf('- [导数](moji:learn "变化率") 是基础') === '导数 是基础', '链接行只留链接文字', plainLineOf('- [导数](moji:learn "变化率") 是基础'))
  ok(plainLineOf('1. **重点**：看 `这里`') === '重点：看 这里', '强调与行内代码剥掉标记', plainLineOf('1. **重点**：看 `这里`'))
  // A non-injected optional group should not exist — verify with a separate tool that doesn't include exam; don't mix with the one above
  const bare = createExecuteTool({ ...ops, exam: undefined, runSandbox: fakeRunner })
  const exam = await bare.run({ description: '名单检查', body: '((api)=>{ return await api.exam.read() })' }, { nodeId: childId, goalId })
  ok(exam.content.includes('No such api in the sandbox'), '没注入 exam 时它确实不存在', exam.content.slice(0, 120))

  // The subagent api allowlist (apiAllow) is a hard check at the channel gate, not a prompt gentleman's agreement:
  // groups outside the list are rejected outright (the error states which groups are open); groups inside pass as usual.
  const sub = createExecuteTool({ ...ops, runSandbox: fakeRunner, apiAllow: ['web', 'relay'] })
  const denied = await sub.run({ description: '越权取节点', body: '((api)=>{ return await api.node.list() })' }, { nodeId: childId, goalId })
  ok(!denied.ok && denied.content.includes('Only these api groups are open'), 'apiAllow 名单外的组当场被拒', denied.content.slice(0, 160))
  const allowed = await sub.run({ description: '搜索', body: "((api)=>{ return await api.web.search('勾股定理') })" }, { nodeId: childId, goalId })
  ok(allowed.ok && (allowed.content.includes('baidu') || allowed.content.includes('百度百科') || allowed.content.includes('勾股定理')), 'apiAllow 名单内的组照常放行', { content: allowed.content.slice(0, 120) })
  const help = await sub.run({ description: '根 help', body: '((api)=>{ return await api.help() })' }, { nodeId: childId, goalId })
  ok(help.ok && help.content.includes('api.node'), 'api.help 恒在场，不受 apiAllow 限制', help.content.slice(0, 120))

  // The dynamic prompt injection trigger is retired (2026-11, fully static prompts): execute no longer has an onPromptModule
  // channel; the protocol is present with the system prompt on the first turn, and the workflow-registering prompt is injected at turn start (see useAgent/hook).
  // What this pins is the new contract: plot fence writes still take effect as before (content sniffing is gone; write semantics are unchanged).
  const modTool = createExecuteTool({ ...ops, runSandbox: fakeRunner })
  const plotWrite = await modTool.run(
    { description: '内容写入', body: "((api)=>{ return await api.node.update('n2', { data: { description: '', teaching: '看图：\\n\\n```plot\\n{ \"data\": [] }\\n```' } }) })" },
    { nodeId: childId, goalId },
  )
  ok(plotWrite.ok === true, '写入 plot 围栏照常落盘（触发注入已退役）', plotWrite.content.slice(0, 120))
}

