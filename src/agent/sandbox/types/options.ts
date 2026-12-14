/**
 * 这个文件负责什么：沙箱类型契约的**总装配**——SandboxOptions，宿主向沙箱注入的
 * 全部能力面（各组的可选字段分别指向同目录各能力组文件里的接口）。
 * 原先与其它组同写在 src/agent/sandbox/types.ts，拆到这里；形状逐字未动，
 * 对外一律经门面 src/agent/sandbox/types.ts 原样转出，调用方 import 路径不变。
 */
import type { AgentToolResult } from '../../types'
import type { TmpEntry } from '../../../learn/types'
import type { ResolvedNodeRef, ResolvedDocRef } from '../refs'
import type { V4NodeHost } from '../../../learn/v4/nodeHost'
import type { SandboxRequest, SandboxReply } from './core'
import type { PathListContext } from '../pathRegistry'
import type { McpServerConfig } from '../../../../shared/ipc/mcp'
import type { AskFormPayload } from './ask'
import type { WebOps } from './web'
import type { SeeRequest } from './see'
import type { MemoryOps } from './memory'
import type { ScheduleOps } from './schedule'
import type { CompactOps } from './compact'
import type { DeliveryOps } from './delivery'
import type { MethodOps } from './method'
import type { WorkflowOps } from './workflow'
import type { TaskOps } from '../../work/task'
import type { WorkflowReadOps } from '../../workflow/types'
import type { AgentAdminOps } from '../api/agentAdmin'
import type { WorkSandboxApi, ChatSandboxApi, HostSandboxApi } from '../../roleWork/types'
import type { AgentListOps } from './agent'
import type { UserInfoOps } from './userInfo'
import type { UiOps } from './ui'
import type { BrowserOps } from './browser'

/**
 * 沙箱要用的全部宿主能力。
 *
 * 关键变化：**一切按 path 寻址**。会话上下文改成目标级之后，一次编排里 Agent 会同时
 * 碰好几个节点（给上一个节点写文档、给这一个改描述、再建一个新节点），全部隐式作用于
 * 「当前节点」的旧接口根本表达不了「改那一个」。path 的语法与解析见 learn/paths。
 */
export interface WrittenFileSync {
  nodeId: string
  kind: 'exam' | 'classroom' | 'superdoc'
  changed: boolean
  title: string
  viewerMeta?: Record<string, number | string | undefined>
  /**
   * 同步后的权威 url：内容里的标题触发了自动改名时，这里已经是新路径。
   * agent 下一步要校验 / 交付就直接用它，不要再拿写入时的 path。
   */
  url?: string
  /** 这次同步是否真的把磁盘文件改名了 */
  renamed?: boolean
  /** 文件已落盘但节点同步有瑕疵（改名失败、同文件的其它卡没跟上）时的人话说明 */
  warnings?: string[]
  /** 同步失败时只说明原因，不回滚已落盘的文件 */
  error?: string
}

export interface SandboxOptions {
  /** 会话此刻在看哪个节点；path 省略（或写「当前」）时的落点 */
  nodeId: () => string | null
  /** path → 节点；解析失败时 message 直接作为结果回给模型 */
  resolveNode: (path: string) => ResolvedNodeRef
  /** path → 节点 + 文档（ui.point / files 镜像同步还在用 path 这套寻址） */
  resolveDoc: (path: string) => ResolvedDocRef
  /**
   * 节点宇宙（api.node）：11 条扁平值通道 + 文档正文的读写面（ui.point / files 镜像用）。
   * 实现全部落在 `learn/v4/{ops,graph,registry}` 上（宿主见 learn/v4/bridge）。
   * 不注入就没有这一组。
   */
  nodes?: V4NodeHost
  /** 节点在数据根下的磁盘路径（files.* 空路径兜底与镜像对账用）；不注入就退回按标题拼 */
  docPath?: (nodeId: string) => string | null
  /**
   * 写入考试 / 课堂 / 超级文档文件后的摘要同步（files.write / files.edit 用）。
   * 返回 null 表示这个路径不是这三种文件节点；失败不影响落盘，由回执里的 sync 说明。
   */
  fileSync?: (absPath: string) => Promise<WrittenFileSync | null>
  /** 临时变量：拿最新的一份，写入时回调给 store 落盘。作用域是当前节点；不注入就没有 tmp 这一组 */
  tmp?: () => {
    nodeId?: string
    entries: Record<string, TmpEntry>
    onChange: (next: Record<string, TmpEntry>) => void
  }
  /**
   * 未注入时沙箱里没有 state 这一组。
   */
  /** 出题 / 读卷 / 判分 / 写错题讲解 / 删卷；未注入时沙箱里没有 exam 这一组 */
  exam?: {
    create: (payload: Record<string, unknown>) => AgentToolResult
    /** 读卷：给了 attemptId 就读那一次考试；offset/limit 分页（默认 30 题一页） */
    read: (query?: string | { attemptId?: string; offset?: number; limit?: number }) => AgentToolResult
    grade: (payload: Record<string, unknown>) => AgentToolResult
    rotateSheet: (payload: Record<string, unknown>) => Promise<AgentToolResult> | AgentToolResult
    previewCrop: (payload: Record<string, unknown>) => Promise<AgentToolResult> | AgentToolResult
    cropAnswer: (payload: Record<string, unknown>) => Promise<AgentToolResult> | AgentToolResult
    explain: (payload: Record<string, unknown>) => AgentToolResult
    remove: (payload: Record<string, unknown>) => AgentToolResult
  }
  /**
   * 记忆（memory.*，见 learn/memory）；未注入时沙箱里没有 memory 这一组。
   * 记忆**不会**被拼进系统提示词——agent 需要时必须主动 list/get，这是这条边界的一半；
   * 另一半（什么时候该记、记哪一类）写在提示词里。
   */
  memory?: MemoryOps
  /**
   * 日程（schedule.*，见 learn/schedule）：给用户排日程、改、删、标记完成。
   *
   * 边界：agent 负责**写**这张表，响铃与确认都在用户手里——它不能替用户「确认」。
   * 与 memory 同一条纪律：日程绝不自动进上下文，需要时自己 list。
   */
  schedule?: ScheduleOps
  /**
   * 目标级持久化函数（method.*，见 learn/methods）；未注入就没有 method 这一组。
   *
   * find 返回的是**源码**而不是执行结果：执行发生在 buildApi 的 method.call 里——
   * 那里才能拿到「当前这次编排的 api」注入给函数（函数体里 await api.node.get(uuid) 的 content
   * 用的就是它）。测试探针与超级文档的桥各自拿到的 api 不同，但执行语义一致。
   */
  methods?: MethodOps
  /** 工作流登记表（wf.*，见 learn/workflows）；未注入就没有 wf 这一组 */
  workflows?: WorkflowOps
  /** 新的只读工作流面（workflow.list / workflow.get）；role 专用，work 不注入 */
  workflow?: WorkflowReadOps
  /** work 的 task 清单（task.*）；绑定到当前 WorkSession，role 不注入 */
  task?: TaskOps
  /**
   * 学习者画像（userInfo.*，见 user/fields 与 learn/agentOps）；未注入就没有这一组。
   *
   * 与 memory 同一条边界：**画像不会被拼进系统提示词**——导师需要时自己 get。
   * 头像不走这条路（它是几百 KB 的 data URL，进上下文就是灾难）。
   */
  /** 读网页（web.*，见 learn/webDocs）；未注入就没有这一组 */
  web?: WebOps
  /**
   * 看图（see，顶层 api，见 learn/see）：把一张「模型递过来的图」转存进资源库并挂到
   * 下一跳。未注入就没有这个顶层 api（自由聊天、子代理都没有——前者没有目标资源库，
   * 后者刻意不敞）。
   *
   * 与读图类 api 是**同一条图像通道**：图片不进返回值文本（文本通道会把 base64
   * 截成乱码），宿主存好图后在返回值上挂 images，由 execute 收集、运行时送上下一跳。
   */
  see?: (input: SeeRequest) => Promise<unknown>
  /** 上下文压缩（compact，见 learn/compact）；未注入就没有它 */
  compact?: CompactOps
  userInfo?: UserInfoOps
  /** 交付账（delivery.submit，见 agent/delivery）；由当轮宿主注入，未注入就没有这一组 */
  delivery?: DeliveryOps
  /** 阻塞等待（wait，毫秒）；未注入就没有 wait */
  wait?: (ms: number) => Promise<void>
  /** 结构化表单询问（ask）：显示表单并阻塞到用户提交/取消；未注入就没有 ask */
  ask?: (form: AskFormPayload) => Promise<unknown>
  /** 提示音（tiktok）：响一声系统提示音，提醒用户来看 */
  tiktok?: () => Promise<void> | void
  /**
   * 界面操作（ui.*）：交换主栏、吐司、定位文档、滚动、截图、DOM 交互。
   * 这些 api 都要「界面在场」——文档区没有打开的文档时，部分调用会明确失败。
   */
  ui?: UiOps
  /**
   * 智能体浏览器页签（browser.*，见 learn/web/browserOps）：本 agent 作用域页签、页面读取与操作。
   * 会话在全局 host 里运行，不占文档区页签；依赖界面注入（webview 元素在渲染层），
   * 未注入就没有这一组。
   */
  browser?: BrowserOps
  /**
   * 应用路径上下文（api.pathlist 的料）：宿主每轮现填用户根 / 当前目标 / 当前 agent。
   * 给的是**函数**不是值——名册里的 resolver 在调用那一刻才问它，切换之后不会拿到旧路径。
   */
  paths?: () => PathListContext
  /**
   * 当前 agent 挂的 MCP 服务器（api.mcp 的料）：同样是**函数**，每次调用现取——
   * 用户在设置页改完服务器，下一轮就生效，不用重启 work。
   */
  mcp?: () => McpServerConfig[]
  /** 一次编排的中止信号：用户点「停止」时，正在等用户的 ask 等调用要能立刻退出 */
  signal?: AbortSignal
  timeoutMs?: number
  /** 测试可注入一个假的沙箱执行器，从而不依赖浏览器 Worker */
  runSandbox?: (req: SandboxRequest) => Promise<SandboxReply>
  /**
   * api 组白名单（子代理专用）：给出时，名单外的组在 callApi 通道口被当场拒绝——
   * 「execute 的 api 按需开放」的硬闸（不是提示词君子协定）。不设就是全量（导师）。
   */
  apiAllow?: string[]
  /**
   * 组内方法白名单：给出时只允许这些方法（如 role 的 `{ node: ['list', 'get'] }`），
   * 同组其它方法在 execute 通道口被当场拒绝。用于「只读开放一个域」。
   */
  apiMethods?: Record<string, string[]>
  /**
   * 前台层（role）标记：给出时，越界调用（api.ask、node 写入）在通道口回
   * `FOREGROUND_RESTRICTED` + 替代路径，而不是只丢一句「沙箱里没有这个 api」。
   * work 层不设它（work 才是真正该 ask / 写节点的那一层）。
   */
  foreground?: boolean
  /**
   * execute 参数说明里的 api 清单（子代理专用）：给了就替换默认的那份全量说明，
   * 让子代理只看到它真有的 api（清单从 apiCatalog 按组生成，见 subagent/groups）。
   */
  apiBrief?: string
  /**
   * role 层的已注册智能体名录（api.agent.list）。
   * 只读；work 层不注入它。
   */
  agent?: AgentListOps
  /**
   * 女娲龟专属：外部智能体的创建 / 读取 / 修改 / 删除。
   * 只注入 role 层，且只对 nvwa 开放；work 层没有这一组。
   */
  agentAdmin?: AgentAdminOps
  /**
   * role 层的 work 管理面（list / status / stop / create / kill / send）。
   * work 层不注入它——work 不能再往下派 work。
   */
  work?: WorkSandboxApi
  /**
   * role 层的通道发送面（chat.send）。
   * work 层不注入它——work 只能 host.send。
   */
  chat?: ChatSandboxApi
  /**
   * work 层的唯一回传面（host.send）。
   * role 层不注入它。
   */
  host?: HostSandboxApi
}


