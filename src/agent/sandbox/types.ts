/**
 * What this file owns: all type contracts exposed by the sandbox — host capabilities
 * (SandboxOptions), per-group ops interfaces, and the shapes of requests/replies and the
 * execute tool. There is no implementation here (only one stage table, EXAM_ACTIONS);
 * implementations live in the same directory's api / body / askForm / worker / execute.
 *
 * The contract bodies are already split by API capability group into the ./types/ subdirectory
 * (core / exam / options / work / chat / host / ask / web / see / memory / schedule /
 * compact / chip / delivery / method / workflow / code / userInfo / ui / browser); this file
 * only **re-exports verbatim**: types via `export type { ... } from`, values (EXAM_ACTIONS)
 * via `export { ... } from` — callers referencing names from './sandbox/types' do not change
 * a line.
 */
export type { SandboxDocKind } from './refs'
export type { V4NodeHost, DocSlotKind } from '../../learn/v4/nodeHost'

/* ---------- transport core (SandboxCall / SandboxRequest / SandboxReply / ExecuteTool) ---------- */
export type { SandboxCall, SandboxRequest, SandboxReply, ExecuteTool } from './types/core'

/* ---------- exam ---------- */
export { EXAM_ACTIONS } from './types/exam'
export type { CreateExamPayload, ExamToolDeps, ExamAction } from './types/exam'

/* ---------- full assembly ---------- */
export type { SandboxOptions, WrittenFileSync } from './types/options'
export type { AgentListOps } from './types/agent'
export type {
  AgentAdminOps,
  AgentAdminSummary,
  AgentAdminDetail,
  AgentAdminCreateInput,
  AgentAdminUpdateInput,
  AgentAdminResult,
} from './api/agentAdmin'


/* ---------- roleWork: work / chat / host ---------- */
export type {
  WorkSandboxApi,
  WorkSummary,
  WorkStatusResult,
  WorkCreateInput,
  WorkSendInput,
  WorkCallResult,
  ChatSandboxApi,
  ChatSendInput,
  ChatCallResult,
  ChatAttachmentInput,
  HostSandboxApi,
  HostSendInput,
  HostCallResult,
} from '../roleWork/types'

/* ---------- ask: structured form ---------- */
export type {
  AskOption,
  AskQuestionType,
  AskFileAttachment,
  AskQuestion,
  AskFormPayload,
  AskAnswer,
  AskAnswers,
} from './types/ask'

/* ---------- web / see ---------- */
export type { WebOps } from './types/web'
export type { SettingOps } from './types/setting'
export type { AgentScheduleOps } from './types/agentSchedule'
export type { SeeRequest } from './types/see'

/* ---------- memory / schedule / compact ---------- */
export type { MemoryOps } from './types/memory'
export type { ScheduleOps } from './types/schedule'
export type { CompactOps } from './types/compact'

/* ---------- delivery / method / wf / code / userInfo ---------- */
export type { DeliveryOps } from './types/delivery'
export type { MethodOps } from './types/method'
export type { WorkflowOps } from './types/workflow'
export type { UserInfoOps } from './types/userInfo'

/* ---------- ui: interface operations ---------- */
export type { UiPointRequest, UiScrollRequest, UiCaptureResult, UiOps } from './types/ui'

/* ---------- browser: agent browser tabs ---------- */
export type {
  BrowserTabInfo,
  BrowserTarget,
  BrowserIndexOpts,
  BrowserIndexResult,
  BrowserTextOpts,
  BrowserTextResult,
  BrowserInspectOpts,
  BrowserInspectResult,
  BrowserClickOpts,
  BrowserClickResult,
  BrowserFillOpts,
  BrowserFillResult,
  BrowserTypeOpts,
  BrowserTypeResult,
  BrowserPressResult,
  BrowserScrollOpts,
  BrowserScrollResult,
  BrowserQueryItem,
  BrowserQueryOpts,
  BrowserQueryResult,
  BrowserWaitForOpts,
  BrowserWaitForResult,
  BrowserToImageOpts,
  BrowserToImageResult,
  BrowserScreenshotOpts,
  BrowserScreenshotResult,
  BrowserToMarkdownOpts,
  BrowserToMarkdownResult,
  BrowserEvalOpts,
  BrowserEvalResult,
  BrowserOps,
} from './types/browser'

