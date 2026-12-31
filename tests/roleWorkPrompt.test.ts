import { describe, expect, it } from 'vitest'
import { buildTeacherSystem } from '../src/learn/ai/teacherSystem'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { buildDesignerSystem, buildExaminerSystem } from '../src/learn/ai/agentTeamSystem'
import { workDelegationSectionFor } from '../src/learn/ai/apiPromptSections'
import { registerV4NodeApi } from '../src/agent/sandbox/api/node'

describe('公共基座与说话方式的边界（2026-12-02 三份模板）', () => {
  it('公共基座带 ok:false 早退纪律，且不再写说话方式', () => {
    for (const text of [buildTeacherSystem(), buildWorkSystem('tutor')]) {
      expect(text).toContain('<agent_common>')
      expect(text).toContain('if (!res.ok) return res')
      expect(text).toContain('never continue with a failed result')
    }
    // work does not speak externally: the tone section lives only on the role side
    expect(buildWorkSystem('tutor')).not.toContain('<speaking_style>')
    expect(buildTeacherSystem()).toContain('<speaking_style>')
  })

  it('能力图的第二段叫「后台执行项」，不是「我派出去的 work 能做什么」', () => {
    expect(buildTeacherSystem()).toContain('### Background execution areas')
    expect(buildTeacherSystem()).not.toContain('我派出去的 work 能做什么')
  })
})

describe('role / work 对外一体与汇报纪律', () => {
  it('role 共同提示词要求按团队整体回答能力，不甩内部层级、不先否认再改口', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('only one "I"')
    expect(text).toContain('do not deny first and then correct yourself')
    expect(text).toContain('let me take a look')
    expect(text).toContain('I cannot do this right now')
    expect(text).toContain('never mention role / work / background / handoff / skill / task / todo')
    expect(text).not.toContain('我这边没有 xx 工具可调用')
    expect(text).not.toContain('工具在 work 层')
    // Capability self-description included: when the user asks "what can you do", answer in first person directly, do not look up help on the spot
    expect(text).toContain('<my_capabilities>')
    expect(text).toContain('I am ')
    expect(text).toContain('without calling api.help()')
  })

  it('work 状态不进正文，由界面在消息列表下方渲染；要用户拍板必须委派 work 发 ask', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('Do not put status into body text')
    expect(text).toContain('never write `[title](work: id)`')
    expect(text).toContain('you do not have `api.ask`')
    expect(text).toContain('dispatch work to call `api.ask` for a form')
    expect(text).toContain('do not repeat the question in `text`')
  })

  it('role 收到 user 入站先发一条短回执；对用户默认一两句话', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('Acknowledge on receipt')
    expect(text).toContain('short action acknowledgement')
    expect(text).toContain('`channel:agent`, `channel:work`, pure cc, or peer group assignments do not trigger this kind of reassurance acknowledgement')
    expect(text).toContain('`text` sent to the user defaults to one or two sentences')
    expect(text).toContain('Only when this turn produced a clear deliverable')
  })

  it('role 对外内容只走 chat.send 的 text，并带结束闸门与工具诚实纪律', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('All external content must go through')
    expect(text).toContain('`text` is where you speak on your own')
    expect(text).toContain('before ending each turn check receipts')
    expect(text).toContain('if there is an external conclusion but no `ok:true` receipt from `api.chat.send`, you must send it')
    expect(text).toContain("Never claim tool calls that are not in this turn's receipt list.")
    expect(text).toContain('after tool receipts, do not output text repeating `text`')
    expect(text).toContain('`final:true`')
    expect(text).toContain('does not indicate whether there is a deliverable')
  })

  it('role 速查把 suggest 放进 chat.send 签名，避免模型只看到长文说明', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('title?, tags?, suggest?, messageId?')
    expect(text).toContain('visible message labels')
    expect(text).toContain('at most 4 items')
    expect(text).toContain('on every final external reply of a turn, if there is a natural next step')
  })

  it('导师 / 设计提示词不再介绍调研龟，联网改用全员固定 web api', () => {
    for (const text of [buildTeacherSystem(), buildDesignerSystem()]) {
      expect(text).not.toContain('调研龟')
      expect(text).not.toContain('researcher')
      expect(text).toContain('api.web.search')
      expect(text).toContain('api.fetch')
      expect(text).toContain('never hand-write long finished deliverables')
      expect(text).toContain('lightweight Q&A answerable in one or two sentences')
      expect(text).toContain('stop immediately and hand over the original message')
    }
  })

  it('role 复用 work 前看 100k 阈值，满上下文安全时由 send 自动换新', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('`reusable: true`')
    expect(text).toContain('`contextTokens` under 100000')
    expect(text).toContain('`contextPressure`')
    expect(text).toContain('`watch` (50–70%)')
    expect(text).toContain('`lastRunOutcome`')
    expect(text).toContain('`forceRecycle:true`')
    expect(text).toContain('if `high`, do not send it: start a fresh work and leave the stale task')
    expect(text).toContain('if `full`, do not send it either')
    expect(text).toContain('`recycledFrom`')
    // On rejection, follow the structured error code; do not coach the model to "force-fit / blindly retry"
    expect(text).toContain('`WORK_FULL_IN_PROGRESS`')
    expect(text).toContain('`WORK_HAS_UNSUBMITTED_TASK`')
    expect(text).toContain('plain follow-up')
    expect(text).toContain('role has no `api.task`')
    expect(text).toContain('`WORK_NOT_FOUND`')
  })

  it('work 基座不承接压缩上下文', () => {
    expect(buildWorkSystem('tutor')).not.toContain('compact({ summary')
    expect(buildWorkSystem('tutor')).not.toContain('api.compact')
  })

  it('role 接到用户任务委派必须回执，且回执与派单同在一段 execute', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('Acknowledge on receipt (hard gate')
    expect(text).toContain('in the same `execute` block')
    expect(text).toContain('first send a short action acknowledgement via `api.chat.send`')
    expect(text).toContain('then immediately call `api.work.send` to dispatch')
    expect(text).toContain('never execute silently first')
  })

  it('role 基座通过 skill 索引派活：skill=<id> 交给 work 按需读正文，不再暴露 workflow API', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('Skill dispatch')
    expect(text).toContain('lightweight skill index')
    expect(text).toContain('skill=<id>')
    expect(text).toContain('api.work.send({ id, refMessageIds')
    expect(text).toContain('If no skill matches')
    expect(text).toContain('never force a skill')
    expect(text).toContain('never mention skill, task, or todo')
    expect(text).not.toContain('api.workflow')
    expect(text).not.toContain('api.fileSpec')
  })

  it('导师职责通过技能索引匹配教学/路线/资料/图片/研究/修复等能力', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('When a built-in skill matches the request')
    expect(text).toContain('teaching document, learning route structure, material import, images to PDF, browser operations, web research, function plot fix, selected-text explanation')
    expect(text).toContain('Single-question Q&A')
    expect(text).toContain('never trigger a heavy skill')
    expect(text).toContain('Learning route structure acceptance')
    const work = buildWorkSystem('tutor')
    expect(work).toContain('Group nodes sit under a parent and collect siblings')
    expect(work).toContain('node.groupAdd(groupId, siblingChildId)')
  })

  it('work 交付文案不把 role/work 分层写给用户看', () => {
    expect(buildWorkSystem('tutor')).toContain('the role will unify everything as "I"')
    expect(buildWorkSystem('tutor')).not.toContain('role 只拿到附件元信息')
  })

  it('role 对外消息语言必须跟随用户明确要求或用户画像设置', () => {
    for (const text of [buildTeacherSystem(), buildDesignerSystem()]) {
      expect(text).toContain('Message language (hard rule)')
      expect(text).toContain('must use the language the user explicitly requested')
      // Role 沙箱没有 api.userInfo：语言规则只能引用画像消息里的 Preferred language 字段，不能引用 role 调不到的 API
      expect(text).toContain('`Preferred language` in the user profile')
      expect(text).not.toContain('userInfo.get().language')
      expect(text).toContain('Explicit user requests always override the profile')
    }
  })

  it('设计龟提示词要求所有颜色从宿主主题变量动态计算', () => {
    const role = buildDesignerSystem()
    expect(role).toContain('All colors must be derived from host theme tokens')
    expect(role).toContain('color-mix')
    expect(role).toContain('never hard-code hex')
    const work = buildWorkSystem('designer')
    expect(work).toContain('All colors must be derived from host theme tokens')
    expect(work).toContain('--color-paper')
    expect(work).toContain('color-mix')
    expect(work).toContain('Never hard-code hex')
  })

  it('role 对用户汇报要求短句，交付物细节用 --- 分隔', () => {
    expect(buildTeacherSystem()).toContain('Brief report')
    expect(buildTeacherSystem()).toContain('standalone `---` separator')
  })

  it('role 遇到超出职责的问题先跨 role/work 对齐上下文，不凭当前记忆硬答', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('Aligning context and reply mode')
    expect(text).toContain('never force an answer')
    expect(text).toContain('reply on the `agent` channel with `to` set to the sender `roleId`')
    expect(text).toContain('group')
    expect(text).toContain('api.work.status')
    expect(text).toContain('context only, do not execute a new task')
    expect(text).toContain('While waiting, first tell the user')
    expect(text).toContain('let me verify, one moment')
  })

  it('work 基座开工先查 task，外部声明 task 不重造，完成一条立刻回填', () => {
    const text = buildWorkSystem('tutor')
    expect(text).toContain('<task_rules>')
    expect(text).toContain('at the start of each turn call `api.task.list()`')
    expect(text).toContain('unsubmitted task')
    expect(text).toContain('never call `task.create` to overwrite or create a duplicate')
    expect(text).toContain('after finishing each todo immediately call `api.task.update({ index, flag: true')
    expect(text).toContain('call `api.task.list()` again before delivery')
    expect(text).toContain('`api.task.submit()`')
  })

  it('work 基座要求一次装载、正确读节点字段并以 persisted 回执为准', () => {
    const text = buildWorkSystem('tutor')
    expect(text).toContain('Load once and batch reads')
    expect(text).toContain('data.teaching')
    expect(text).toContain('the `persisted:true` receipt from `node.create/update/edit` is the assertion basis')
    expect(text).toContain('NODE_WRITE_LOST')
  })

  it('work 主动用 ask，缺能力时发 handoff（取代旧的【需要转交】话术）', () => {
    const text = buildWorkSystem('tutor')
    expect(text).toContain('Decision confirmation (`api.ask`)')
    expect(text).toContain('kind: "handoff"')
    expect(text).toContain('handoff: { missingCapability')
    expect(text).toContain('The role fills the gap')
    expect(text).not.toContain('【需要转交】')
  })

  it('work 的联网策略按本轮工具面自适应，不硬编码任何提供商函数名', () => {
    for (const role of ['tutor', 'examiner', 'designer'] as const) {
      const text = buildWorkSystem(role)
      expect(text).toContain('<web_search_policy>')
      expect(text).toContain('server-side retrieval tool')
      expect(text).toContain('server-side web tools are not declared')
      expect(text).toContain('use client curl / `api.process` to fetch web pages and pass it off as server search')
      // Execution spec 3.3: the tool name of any specific provider is no longer hard-coded
      expect(text).not.toContain('deepseek_web_search')
      expect(text).not.toContain('deepseek_read_url')
    }
  })

  it('role 提示词写入汇报/抄送、群聊三态与交付账，波浪线规则已撤', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('Whom to report to depends on `replyMode`')
    expect(text).toContain('replyMode:user_facing')
    expect(text).toContain('replyMode:internal_assist')
    expect(text).toContain('cc:["delegator roleId"]')
    expect(text).toContain('Report to user only')
    expect(text).toContain('Report + cc delegator')
    expect(text).toContain('Pure cc')
    expect(text).toContain('Floor auto-routing')
    expect(text).toContain('`internalNotes`')
    expect(text).toContain('full delivery ledger snapshot')
    expect(text).not.toContain('波浪线转义')
    expect(text).not.toContain('\\~')
  })

  it('role 的能力图写明后台执行项有哪些、自己调不到，只能委派', () => {
    const tutor = buildTeacherSystem()
    expect(tutor).toContain('### Background execution areas')
    expect(tutor).toContain('(`node` group)')
    expect(tutor).toContain('These domain APIs are not in my hands')
    expect(tutor).toContain('api.work.send')
    expect(tutor).toContain('Modify nodes: `api.node.create / update / delete` belong to work only')
    expect(tutor).not.toContain('api.exam.read() / api.browser.waitFor()')

    const examSurface = workDelegationSectionFor('examiner')
    expect(examSurface).toContain('`exam` (')
    expect(examSurface).toContain('Groups:')
    // research and repair merge into the tutor: the browser surface now lives on the tutor's work
    const tutorSurface = workDelegationSectionFor('tutor')
    expect(tutorSurface).toContain('`browser` (browser tabs)')
    expect(tutorSurface).not.toContain('`exam` (')
    expect(buildTeacherSystem()).toContain('browser tabs')
    expect(buildExaminerSystem()).toContain('exam')
  })
})

describe('基座提示词硬伤修复（P0）', () => {
  it('work 速查以紧凑签名呈现，反直觉 alias 提示不丢', () => {
    const text = buildWorkSystem('tutor')
    // 紧凑签名不再铺逐方法摘要，但 fetch 别名 / relay 返回值等反直觉提示保留
    expect(text).toContain('`fetch(url | { url } | urls[], { maxChars? })`')
    expect(text).toContain('`fetch` = `web.fetch` alias')
    expect(text).toContain('all async (await); `get` returns `{ found, data }`')
    expect(text).not.toContain('(alias of web\n')
  })

  it('work 速查补齐 host.send 完整字段（kind / internalNotes / handoff）', () => {
    const text = buildWorkSystem('tutor')
    expect(text).toContain('send({ text, kind?, internalNotes?, handoff?, delivery?, messageId?, extra? })')
  })

  it('work 速查标明固定组之外还有按角色追加的 Non-fixed 组', () => {
    const text = buildWorkSystem('tutor')
    expect(text).toContain('### Fixed groups (held by every work layer)')
    expect(text).toContain('Non-fixed groups')
    expect(text).toContain('#### api.node')
  })

  it('role 不出现自相矛盾的示范句：不说 execution side，不用被禁的 Got it 开场', () => {
    const text = buildTeacherSystem()
    expect(text).not.toContain('run it through the execution side')
    expect(text).not.toContain('Got it —')
    expect(text).toContain('I will handle this for you and bring you the result')
    expect(text).toContain('On it — let me take a look, back shortly')
  })

  it('work 执行纪律不引用 work 层不存在的 API 名', () => {
    const text = buildWorkSystem('tutor')
    expect(text).not.toContain('res.read')
    expect(text).not.toContain('`chat.send` / `work.create`')
    expect(text).toContain('read text / data files with `api.files.read`')
    // 通用 await 纪律已上移到通用执行基座（不再重复点名 learning API）
    expect(text).toContain('Always await async APIs')
    expect(text).toContain('forgetting `await` on an async call yields an empty `{}` receipt')
  })

  it('路径别名与 files 边界只注入 work（<files_rules>），role 公共基座不再携带', () => {
    const role = buildTeacherSystem()
    expect(role).not.toContain('<files_rules>')
    expect(role).not.toContain('@workspace/{path}')
    expect(role).not.toContain('api.pathlist()')
    expect(role).not.toContain('`files.*` only reads')
    const work = buildWorkSystem('tutor')
    expect(work).toContain('<files_rules>')
    expect(work).toContain('@files/{file}')
    expect(work).toContain('api.files.*')
    expect(work).toContain('api.node.help(kind)')
  })

  it('学习路线验收规则从通用 role 协作规则下沉到导师角色本身', () => {
    expect(buildTeacherSystem()).toContain('Learning route structure acceptance')
    expect(buildTeacherSystem()).toContain('exactly one route teaching document')
    expect(buildExaminerSystem()).not.toContain('exactly one route teaching document')
    expect(buildDesignerSystem()).not.toContain('exactly one route teaching document')
  })

  it('kind: group 的拓扑规则可经 api.node.help("group") 查到', () => {
    const api: Record<string, unknown> = {}
    registerV4NodeApi(
      api,
      { slice: () => ({ nodes: {}, edges: {}, goals: [] }), goalId: () => 'g1' } as never,
      [],
    )
    const help = (api.node as { help: (kind: string) => { ok: boolean; groupTopology?: string } }).help
    const group = help('group')
    expect(group.ok).toBe(true)
    expect(group.groupTopology).toContain('more than 5 direct children')
    expect(group.groupTopology).toContain('node.groupAdd(groupId, siblingId)')
    expect(group.groupTopology).toContain('node.link(parentId, groupId)')
    expect(help('doc').groupTopology).toBeUndefined()
  })
})

