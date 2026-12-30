/**
 * Host facade for the execute tool.
 *
 * The generic kernel lives in sandbox/core/execute.ts and knows nothing about learning APIs.
 * This file adapts the legacy SandboxOptions host contract into the default execute API session
 * (business modules + named services + catalog), supplies the default Worker runner, and keeps
 * the existing createExecuteTool / createExecuteTools API stable.
 */
import type { ExecuteTool, SandboxOptions, SandboxRequest, SandboxReply } from './types'
import { createDefaultExecuteApiSession } from '../executeApi/session'
import { createExecuteKernelTool, createExecuteKernelTools } from './core/execute'
import type { ExecuteKernelOptions } from './core/contract'
import { runInWorker } from './worker'

export { formatElapsed } from './core/execute'

function kernelOptions(opts: SandboxOptions): ExecuteKernelOptions {
  return {
    session: createDefaultExecuteApiSession(opts),
    timeoutMs: opts.timeoutMs,
    signal: opts.signal,
    apiAllow: opts.apiAllow,
    apiMethods: opts.apiMethods,
    apiBrief: opts.apiBrief,
    foreground: opts.foreground,
    runSandbox: opts.runSandbox ?? ((req: SandboxRequest): Promise<SandboxReply> => runInWorker(req)),
    onApiResult: opts.onApiResult,
  }
}

/**
 * The single tool: execute a JS orchestration. The description shows as the tool card title,
 * so the model is asked to write plain language rather than restate the code.
 */
export function createExecuteTool(opts: SandboxOptions): ExecuteTool {
  return createExecuteKernelTool(kernelOptions(opts))
}

/** Create the execute tool and its companion rexecute tool together (array form, for tools injection) */
export function createExecuteTools(opts: SandboxOptions): [ExecuteTool, import('../types').AgentTool] {
  return createExecuteKernelTools(kernelOptions(opts))
}
