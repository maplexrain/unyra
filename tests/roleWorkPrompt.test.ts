import { describe, expect, it } from 'vitest'
import { buildTeacherSystem } from '../src/learn/ai/teacherSystem'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { buildDesignerSystem, buildExaminerSystem, buildResearcherSystem } from '../src/learn/ai/agentTeamSystem'
import { workDelegationSectionFor } from '../src/learn/ai/apiPromptSections'

describe('role / work 对外一体与汇报纪律', () => {
  it('role 共同提示词要求按团队整体回答能力，不甩内部层级、不先否认再改口', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('对外只有一个「我」')
    expect(text).toContain('勿先否定再改口')
    expect(text).toContain('我看一下/我来读取')
    expect(text).toContain('这项我暂时做不了')
    expect(text).toContain('绝不提 role / work / 后台 / 转交')
    expect(text).not.toContain('我这边没有 xx 工具可调用')
    expect(text).not.toContain('工具在 work 层')
  })

  it('work 状态不进正文，由界面在消息列表下方渲染；要用户拍板必须委派 work 发 ask', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('状态不要写进正文')
    expect(text).toContain('禁止在 `api.chat.send` 的 `text` 里写 `[标题](work: id)`')
    expect(text).toContain('必须委派 work 用 `api.ask` 发起结构化表单')
  })

  it('role 收到 user 入站先发一条安抚式短回复；对用户默认一两句话', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('收到后的第一动作')
    expect(text).toContain('安抚式短回复')
    expect(text).toContain('只对 `channel:user` 入站触发')
    expect(text).toContain('给用户的 `text` 默认 1~2 句话')
    expect(text).toContain('只有用户明确要细节或要交付物时')
  })

  it('role 对外内容只走 chat.send 的 text，并带结束闸门与工具诚实纪律', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('所有对外内容必须走 `api.chat.send` 的 `text`')
    expect(text).toContain('不得直接写在回复文本中')
    expect(text).toContain('每轮结束前核对回执')
    expect(text).toContain('有对外结论却无 `api.chat.send` 的 `ok:true` 回执时必须补发')
    expect(text).toContain('严禁虚报本轮回执清单里没有的工具调用')
    expect(text).toContain('工具回执后禁止再输出与 `text` 重复的文本')
  })

  it('导师 / 设计提示词不再介绍调研龟，联网改用全员固定 web api', () => {
    for (const text of [buildTeacherSystem(), buildDesignerSystem()]) {
      expect(text).not.toContain('调研龟')
      expect(text).not.toContain('researcher')
      expect(text).toContain('api.web.search')
      expect(text).toContain('api.fetch')
      expect(text).toContain('role 不参与内容生产')
      expect(text).toContain('查资料、核事实')
      expect(text).toContain('只取摘要与来源清单')
    }
  })

  it('role 复用 work 前看 100k 阈值，满上下文安全时由 send 自动换新', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('`reusable: true`')
    expect(text).toContain('`contextTokens` 少于 100000')
    expect(text).toContain('`recycledFrom`')
    expect(text).toContain('需要马上推进就另建一个新 work')
    expect(text).toContain('旧 work 留到收口 / `task.submit` 后再 `kill`')
  })

  it('work 基座不承接压缩上下文', () => {
    expect(buildWorkSystem('tutor')).not.toContain('compact({ summary')
    expect(buildWorkSystem('tutor')).not.toContain('api.compact')
  })

  it('role 接到用户任务委派必须立即回执，先回再执行', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('接单即回执（硬闸门）')
    expect(text).toContain('本轮第一个动作必须是 `api.chat.send`')
    expect(text).toContain('禁止先静默执行')
    expect(text).toContain('也禁止等做完才回复')
  })

  it('role 基座主动判断工作流：可整段委派才用，未命中和单步任务走普通派活', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('工作流主动判断')
    expect(text).toContain('可整段委派的多步外部任务')
    expect(text).toContain('api.workflow.list()')
    expect(text).toContain('api.work.send({ id, workflow: { id, params } })')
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
  })

  it('work 交付文案不把 role/work 分层写给用户看', () => {
    expect(buildWorkSystem('tutor')).toContain('对外由 role 统一成「我」')
    expect(buildWorkSystem('tutor')).not.toContain('role 只拿到附件元信息')
  })

  it('role 对用户汇报要求短句，交付物细节用 --- 分隔', () => {
    expect(buildTeacherSystem()).toContain('简短汇报')
    expect(buildTeacherSystem()).toContain('单独一行 `---`')
  })

  it('role 遇到超出职责的问题先跨 role/work 对齐上下文，不凭当前记忆硬答', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('对齐上下文与转交')
    expect(text).toContain('严禁硬答')
    expect(text).toContain('仅用户私聊来源的跨 role 协作才走')
    expect(text).toContain('群聊')
    expect(text).toContain('api.work.status')
    expect(text).toContain('只补上下文、不要执行新任务')
    expect(text).toContain('等待时先回用户')
    expect(text).toContain('我去确认一下，稍等')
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
    expect(text).toContain('data.slots')
    expect(text).toContain('禁止建完再回读同一节点')
  })

  it('work 主动用 ask，并知道调研缺口要交回 role', () => {
    const text = buildWorkSystem('tutor')
    expect(text).toContain('决策确认（`api.ask`）')
    expect(text).toContain('联网检索')
    expect(text).toContain('【需要转交】')
    expect(text).toContain('建议哪个 role')
  })

  it('work 知道服务端联网工具，不会用客户端 curl 冒充', () => {
    for (const role of ['tutor', 'designer', 'dispatcher'] as const) {
      const text = buildWorkSystem(role)
      expect(text).toContain('deepseek_web_search')
      expect(text).toContain('deepseek_read_url')
      expect(text).toContain('直接调用它们')
      expect(text).toContain('抓网页来代替服务端搜索')
      expect(text).toContain('服务端联网工具未声明')
      expect(text).toContain('不要用客户端 curl / api.process 伪装成服务端搜索')
    }
  })

  it('role 提示词写入汇报/抄送、群聊三态与交付账，波浪线规则已撤', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('汇报与抄送分离')
    expect(text).toContain('直接向用户汇报')
    expect(text).toContain('cc:["委派方roleId"]')
    expect(text).toContain('只汇报用户')
    expect(text).toContain('汇报 + 抄送委派方')
    expect(text).toContain('纯抄送')
    expect(text).toContain('楼层自动路由')
    expect(text).toContain('交付账随 `host.send({ delivery })` 一并回传')
    expect(text).toContain('整份交付账快照')
    expect(text).not.toContain('波浪线转义')
    expect(text).not.toContain('\\~')
  })

  it('role 看得到 work 的能力面，但明确自己调不到、只能委派', () => {
    const tutor = buildTeacherSystem()
    expect(tutor).toContain('### work 能做什么（除 `node.list / node.get` 外只能委派，role 自己调不到）')
    expect(tutor).toContain('`node`（节点宇宙）')
    expect(tutor).toContain('**这些领域 api 不在 role 的沙箱里**')
    expect(tutor).toContain('`node.list / node.get`（只读）、`memory / tmp / web / work / chat / agent / delivery / workflow`')
    expect(tutor).toContain('api.work.create')
    expect(tutor).toContain('api.work.send')
    expect(tutor).toContain('api.host.send')
    expect(tutor).toContain('直接调用领域方法会被判')
    expect(tutor).not.toContain('api.exam.read() / api.browser.waitFor()')

    const examSurface = workDelegationSectionFor('examiner')
    expect(examSurface).toContain('`exam`（')
    expect(examSurface).toContain('顶层 `see / fetch / ask / compact`')
    expect(workDelegationSectionFor('tutor')).not.toContain('`browser`（')
    const researchSurface = workDelegationSectionFor('researcher')
    expect(researchSurface).toContain('`browser`（智能体后台浏览器）')
    expect(researchSurface).not.toContain('`exam`（')
    expect(buildResearcherSystem()).toContain('`browser`（智能体后台浏览器）')
    expect(buildExaminerSystem()).toContain('`exam`（')
  })
})
