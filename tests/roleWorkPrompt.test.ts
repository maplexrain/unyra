import { describe, expect, it } from 'vitest'
import { buildTeacherSystem } from '../src/learn/ai/teacherSystem'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { buildDesignerSystem, buildExaminerSystem } from '../src/learn/ai/agentTeamSystem'
import { workDelegationSectionFor } from '../src/learn/ai/apiPromptSections'

describe('公共基座与说话方式的边界（2026-12-02 三份模板）', () => {
  it('公共基座带 ok:false 早退纪律，且不再写说话方式', () => {
    for (const text of [buildTeacherSystem(), buildWorkSystem('tutor')]) {
      expect(text).toContain('<agent_common>')
      expect(text).toContain('if (!res.ok) return res')
      expect(text).toContain('严禁拿失败结果继续往下执行')
    }
    // work does not speak externally: the tone section lives only on the role side
    expect(buildWorkSystem('tutor')).not.toContain('<speaking_style>')
    expect(buildTeacherSystem()).toContain('<speaking_style>')
  })

  it('能力图的第二段叫「后台执行项」，不是「我派出去的 work 能做什么」', () => {
    expect(buildTeacherSystem()).toContain('### 后台执行项')
    expect(buildTeacherSystem()).not.toContain('我派出去的 work 能做什么')
  })
})

describe('role / work 对外一体与汇报纪律', () => {
  it('role 共同提示词要求按团队整体回答能力，不甩内部层级、不先否认再改口', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('对外只有一个「我」')
    expect(text).toContain('勿先否定再改口')
    expect(text).toContain('我先看一下这个文件')
    expect(text).toContain('这项我暂时做不了')
    expect(text).toContain('绝不提 role / work / 后台 / 转交')
    expect(text).not.toContain('我这边没有 xx 工具可调用')
    expect(text).not.toContain('工具在 work 层')
    // Capability self-description included: when the user asks "what can you do", answer in first person directly, do not look up help on the spot
    expect(text).toContain('<my_capabilities>')
    expect(text).toContain('我是 导师龟')
    expect(text).toContain('不需要调 api.help()')
  })

  it('work 状态不进正文，由界面在消息列表下方渲染；要用户拍板必须委派 work 发 ask', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('状态不要写进正文')
    expect(text).toContain('禁止在 `text` 里写 `[标题](work: id)`')
    expect(text).toContain('你手上没有 `api.ask`')
    expect(text).toContain('派 work 调 `api.ask` 弹表单')
    expect(text).toContain('不要在 `text` 里把问题再问一遍')
  })

  it('role 收到 user 入站先发一条短回执；对用户默认一两句话', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('收到需切入后台或长耗时的任务')
    expect(text).toContain('短回执')
    expect(text).toContain('`channel:agent`、`channel:work`、纯抄送或同行群聊指派不触发这类安抚回执')
    expect(text).toContain('发给用户的 `text` 默认一两句话')
    expect(text).toContain('仅当本次产出了明确交付物时')
  })

  it('role 对外内容只走 chat.send 的 text，并带结束闸门与工具诚实纪律', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('所有对外内容必须走 `api.chat.send` 的 `text`')
    expect(text).toContain('`text` 是你自主说话的地方')
    expect(text).toContain('每轮结束前核对回执')
    expect(text).toContain('有对外结论却无 `api.chat.send` 的 `ok:true` 回执时必须补发')
    expect(text).toContain('严禁虚报本轮回执清单里没有的工具调用')
    expect(text).toContain('工具回执后禁止再输出与 `text` 重复的文本')
    expect(text).toContain('`final:true`')
    expect(text).toContain('不代表有没有交付物')
  })

  it('role 速查把 suggest 放进 chat.send 签名，避免模型只看到长文说明', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('title?, suggest?, messageId?')
    expect(text).toContain('用户口吻，最多 4 条 / 每条 ≤60 字')
    expect(text).toContain('每轮最终对外回复只要存在自然的下一步')
  })

  it('导师 / 设计提示词不再介绍调研龟，联网改用全员固定 web api', () => {
    for (const text of [buildTeacherSystem(), buildDesignerSystem()]) {
      expect(text).not.toContain('调研龟')
      expect(text).not.toContain('researcher')
      expect(text).toContain('api.web.search')
      expect(text).toContain('api.fetch')
      expect(text).toContain('禁止在前台 `chat.send` 里直接手写长成品')
      expect(text).toContain('能一两句话直接答完的轻量问答')
      expect(text).toContain('立刻止损交权')
    }
  })

  it('role 复用 work 前看 100k 阈值，满上下文安全时由 send 自动换新', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('`reusable: true`')
    expect(text).toContain('`contextTokens` 少于 100000')
    expect(text).toContain('`recycledFrom`')
    // On rejection, follow the structured error code; do not coach the model to "force-fit / blindly retry"
    expect(text).toContain('`WORK_FULL_IN_PROGRESS`')
    expect(text).toContain('`WORK_HAS_UNSUBMITTED_TASK`')
    expect(text).toContain('急就另建一个新 work')
  })

  it('work 基座不承接压缩上下文', () => {
    expect(buildWorkSystem('tutor')).not.toContain('compact({ summary')
    expect(buildWorkSystem('tutor')).not.toContain('api.compact')
  })

  it('role 接到用户任务委派必须回执，且回执与派单同在一段 execute', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('接单即回执（硬闸门，只发一次）')
    expect(text).toContain('同一段 `execute` 里')
    expect(text).toContain('先 `api.chat.send` 一句')
    expect(text).toContain('再调用 `api.work.send` 派单')
    expect(text).toContain('禁止先静默执行')
  })

  it('role 基座主动判断工作流：可整段委派才用，未命中和单步任务走普通派活', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('工作流主动判断')
    expect(text).toContain('可整段委派的多步外部任务')
    expect(text).toContain('api.workflow.list()')
    expect(text).toContain('api.work.send({ id, refMessageIds, text?, workflow')
    expect(text).toContain('未命中')
    expect(text).toContain('不要硬套工作流')
    expect(text).toContain('api.workflow.get(id)')
    expect(text).toContain('带 `default` 的参数可省略')
    expect(text).toContain('绝不提工作流、task、todo')
  })

  it('导师只在对具体知识点产生系统性学习意图时触发学习路线规划', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('学习路线规划（learning-path）')
    expect(text).toContain('具体知识点')
    expect(text).toContain('系统学')
    expect(text).toContain('单题问答')
    expect(text).toContain('一律不触发')
    expect(text).toContain('`topic` 必须写用户提出的具体知识点')
    expect(text).toContain('导入学习资料（import-materials）')
    expect(text).toContain('复制进当前目标的 workspaces')
    expect(text).toContain('图片转 PDF（images-to-pdf）')
    expect(text).toContain('同一篇文章的散页图片')
    expect(text).toContain('绝不逐张图片建节点')
    const work = buildWorkSystem('tutor')
    expect(work).toContain('归纳节点挂在父级下，收纳同父兄弟')
    expect(work).toContain('node.groupAdd(groupId, 同父子节点id)')
  })

  it('work 交付文案不把 role/work 分层写给用户看', () => {
    expect(buildWorkSystem('tutor')).toContain('role 会统一成「我」')
    expect(buildWorkSystem('tutor')).not.toContain('role 只拿到附件元信息')
  })

  it('role 对用户汇报要求短句，交付物细节用 --- 分隔', () => {
    expect(buildTeacherSystem()).toContain('简短汇报')
    expect(buildTeacherSystem()).toContain('单独一行 `---`')
  })

  it('role 遇到超出职责的问题先跨 role/work 对齐上下文，不凭当前记忆硬答', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('对齐上下文与回报模式')
    expect(text).toContain('严禁硬答')
    expect(text).toContain('回复走 `agent` 通道，`to` 填发信人 `roleId`')
    expect(text).toContain('群聊')
    expect(text).toContain('api.work.status')
    expect(text).toContain('只补上下文、不要执行新任务')
    expect(text).toContain('等待时先回用户')
    expect(text).toContain('我核对一下，稍等')
  })

  it('work 基座开工先查 task，外部声明 task 不重造，完成一条立刻回填', () => {
    const text = buildWorkSystem('tutor')
    expect(text).toContain('<task_rules>')
    expect(text).toContain('每轮开始先 `api.task.list()`')
    expect(text).toContain('未提交 task')
    expect(text).toContain('禁止再 `task.create` 覆盖或另建一条同任务')
    expect(text).toContain('每做完一个 todo 立即 `api.task.update({ index, flag: true')
    expect(text).toContain('交付前再 `api.task.list()`')
    expect(text).toContain('`api.task.submit()`')
  })

  it('work 基座要求一次装载、正确读节点字段并禁止建完回读', () => {
    const text = buildWorkSystem('tutor')
    expect(text).toContain('一次装载与批量读')
    expect(text).toContain('data.teaching')
    expect(text).toContain('禁止建完再回读同一节点')
  })

  it('work 主动用 ask，缺能力时发 handoff（取代旧的【需要转交】话术）', () => {
    const text = buildWorkSystem('tutor')
    expect(text).toContain('决策确认（`api.ask`）')
    expect(text).toContain('kind: "handoff"')
    expect(text).toContain('handoff: { missingCapability')
    expect(text).toContain('role 据此去补人补能力')
    expect(text).not.toContain('【需要转交】')
  })

  it('work 的联网策略按本轮工具面自适应，不硬编码任何提供商函数名', () => {
    for (const role of ['tutor', 'designer', 'dispatcher'] as const) {
      const text = buildWorkSystem(role)
      expect(text).toContain('<web_search_policy>')
      expect(text).toContain('服务端检索工具')
      expect(text).toContain('服务端联网工具未声明')
      expect(text).toContain('抓网页冒充服务端搜索')
      // Execution spec 3.3: the tool name of any specific provider is no longer hard-coded
      expect(text).not.toContain('deepseek_web_search')
      expect(text).not.toContain('deepseek_read_url')
    }
  })

  it('role 提示词写入汇报/抄送、群聊三态与交付账，波浪线规则已撤', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('汇报谁，看 `replyMode`')
    expect(text).toContain('replyMode:user_facing')
    expect(text).toContain('replyMode:internal_assist')
    expect(text).toContain('cc:["委派方roleId"]')
    expect(text).toContain('只汇报用户')
    expect(text).toContain('汇报 + 抄送委派方')
    expect(text).toContain('纯抄送')
    expect(text).toContain('楼层自动路由')
    expect(text).toContain('`internalNotes`')
    expect(text).toContain('整份交付账快照')
    expect(text).not.toContain('波浪线转义')
    expect(text).not.toContain('\\~')
  })

  it('role 的能力图写明后台执行项有哪些、自己调不到，只能委派', () => {
    const tutor = buildTeacherSystem()
    expect(tutor).toContain('### 后台执行项')
    expect(tutor).toContain('节点宇宙（`node` 组）')
    expect(tutor).toContain('这些领域 api **不在我手上**')
    expect(tutor).toContain('api.work.send')
    expect(tutor).toContain('改节点：`api.node.create / update / delete` 只有 work 有')
    expect(tutor).not.toContain('api.exam.read() / api.browser.waitFor()')

    const examSurface = workDelegationSectionFor('examiner')
    expect(examSurface).toContain('`exam`（')
    expect(examSurface).toContain('顶层 `see / fetch / compact`')
    // research and repair merge into the tutor: the browser surface now lives on the tutor's work
    const tutorSurface = workDelegationSectionFor('tutor')
    expect(tutorSurface).toContain('`browser`（智能体浏览器页签）')
    expect(tutorSurface).not.toContain('`exam`（')
    expect(buildTeacherSystem()).toContain('智能体浏览器页签')
    expect(buildExaminerSystem()).toContain('考试（出卷 / 作答侧）')
  })
})
