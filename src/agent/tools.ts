/**
 * The agent's tool set: now only one execute remains — the model writes a piece of JS and
 * orchestrates everything through the api in the sandbox.
 *
 * Why it changed this way: when the model calls tools one by one, multi-step moves like "read
 * a section, edit it, read it back to verify" cost a round-trip each step, with intermediate
 * results all stuffed into context; but loops, conditions, and batch edits are things code
 * should express in the first place. Now note read/write, descriptions, exams, and temporary
 * variables all become sandbox apis.
 *
 * The trade-off is stated plainly: there is no more JSON Schema-level argument validation
 * (api validates at runtime instead), and a model weak at coding makes mistakes more easily —
 * so error messages are written as specifically as possible.
 */

/*
 * This file is now just a barrel: implementations moved into ./sandbox/ by responsibility;
 * below they are re-exported verbatim, so callers taking these symbols from './tools' (or
 * '../agent/tools') do not change a line.
 */

/* ---------- types: all contracts (sandbox/types, sandbox/refs) ---------- */
export type {
  AskAnswer,
  AskAnswers,
  AskFileAttachment,
  AskFormPayload,
  AskOption,
  AskQuestion,
  AskQuestionType,
  CompactOps,
  CreateExamPayload,
  ExamAction,
  ExamToolDeps,
  ExecuteTool,
  MemoryOps,
  MethodOps,
  ScheduleOps,
  SandboxCall,
  SandboxDocKind,
  SandboxOptions,
  SandboxReply,
  SandboxRequest,
  SeeRequest,
  UiCaptureResult,
  UiOps,
  UiPointRequest,
  UiScrollRequest,
  UserInfoOps,
  WebOps,
  WorkflowOps,
  WorkSandboxApi,
  ChatSandboxApi,
  HostSandboxApi,
} from './sandbox/types'
export { EXAM_ACTIONS } from './sandbox/types'

export type { DocRef, NodeRef, ResolvedDocRef, ResolvedNodeRef } from './sandbox/refs'

/* ---------- argument helpers and doc jump rules (sandbox/refs) ---------- */
export { asExamPayload, asIndex, asOptionalPath, asRecord, asText } from './sandbox/refs'
/* plainLineOf / needleForDoc and doc jump types remain reachable from here (relayed from lib/docDom) */
export { needleForDoc, plainLineOf } from './sandbox/refs'
export type { DocJumpTarget } from './sandbox/refs'

/* ---------- body shape normalization and compile check (sandbox/body) ---------- */
export { compileBody, normalizeBody } from './sandbox/body'
export type { CompileBodyResult } from './sandbox/body'

/* ---------- ask form (sandbox/askForm) ---------- */
export { normalizeAskForm, safeJson } from './sandbox/askForm'

/* ---------- sandbox api (sandbox/api, sandbox/standalone) ---------- */
export { buildApi, clip, imagesOf } from './sandbox/api'
export { buildStandaloneApi } from './sandbox/standalone'

/* ---------- executors (sandbox/worker, sandbox/execute, sandbox/rexecute) ---------- */
export { makeDomFacade, runInWorker } from './sandbox/worker'
export { createExecuteTool, createExecuteTools } from './sandbox/execute'
export { createRexecuteTool } from './sandbox/rexecute'