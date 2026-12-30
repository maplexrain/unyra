/**
 * Business-agnostic execute tool kernel.
 *
 * What it knows: compile a function body, build the api object from the supplied business
 * session, run the sandbox, enforce generic allowlists, pass callback-style calls to the
 * session interceptors, collect images/failures and assemble the tool result.
 * What it does NOT know: learning nodes, exams, role/work rules, concrete providers, or any
 * specific API group. Host/business packs supply modules, services, catalog and hooks.
 */
import { MAX_TOOL_IMAGES, type AgentContext, type AgentTool, type AgentToolResult, type MessageImage } from '../../types'
import { visibleApiNames, visibleGroupKeys } from '../apiNames'
import { compileBody } from '../body'
import { asText } from '../refs'
import { DEFAULT_SANDBOX_TIMEOUT_MS, MAX_LOGGED_CALLS } from '../limits'
import type { ExecuteTool, SandboxCall } from '../types/core'
import { createRexecuteTool, type ExecutionState } from '../rexecute'
import { buildExecuteApi } from './apiBuilder'
import type { ExecuteApiCatalog, ExecuteApiSession, ExecuteApiToolPresentation, ExecuteKernelOptions } from './contract'
import type { SandboxHelpPayload } from '../types/core'
import { apiResultOf, clip, imagesOf } from './wrap'

const DESCRIPTION_FIELD = {
  type: 'object' as const,
  description: 'What this code does (one sentence for humans; also shown in the UI)',
}

/** Generic fallback body contract; business packs may override the whole tool presentation. */
const GENERIC_EXECUTE_PARAMETERS = {
  type: 'object',
  properties: {
    description: DESCRIPTION_FIELD,
    body: {
      type: 'string',
      description:
        'Source of an anonymous function, in the form ((api)=>{ ... return result }), or ((api)=>{...})() may also be used. await is allowed; ' +
        'TypeScript may be written directly (type annotations, interfaces, generics are fine; no type checking); ' +
        'the return value is sent back to you (truncated beyond 64,000 characters). ' +
        'Write failures do not throw: they return { ok:false, content:"which step failed and how to fix it" } and are summarized in the "did not take effect" list at the very front of the result — judge success by that list, do not use try/catch, and do not add extra read calls to confirm. ' +
        'Look up before use: every group and every api has __help() — await api.<group>.__help() for apis in that group, ' +
        'await api.<group>.<api>.__help() for parameters, returns, and examples. ' +
        'Use api.log(...) for debugging; output returns with the result. ' +
        'The sandbox has no window / document / fetch.',
    },
  },
  required: ['description', 'body'],
  additionalProperties: false,
}

const SUB_BODY_PREFIX =
  'Source of an anonymous function, in the form ((api)=>{ ... return result }), or ((api)=>{...})(). await is allowed; ' +
  'the return value is sent back to you (truncated beyond 64,000 characters). api contains (only these are open in this session):\n'
const SUB_BODY_SUFFIX =
  '\nWrite failures do not throw: they return { ok:false, content:"which step failed and how to fix it" }, ' +
  'and are summarized in the "did not take effect" list at the front of the result — judge success by that list, do not use try/catch, and do not add extra read calls to confirm. ' +
  'Use api.log(...) for debugging; output returns with the result. The sandbox has no window / document / fetch.'

function genericExecuteParameters(apiBrief?: string): Record<string, unknown> {
  if (!apiBrief) return GENERIC_EXECUTE_PARAMETERS
  return {
    ...GENERIC_EXECUTE_PARAMETERS,
    properties: {
      description: DESCRIPTION_FIELD,
      body: { type: 'string', description: SUB_BODY_PREFIX + apiBrief + SUB_BODY_SUFFIX },
    },
  }
}

const GENERIC_EXECUTE_DESCRIPTION =
  "Execute JS/TS to complete a task with the APIs open in this session. " +
  'Look up signatures and boundaries with api.<group>.<api>.__help() before use; finish multi-step, batch, branching, or looping work in one code run. ' +
  'If execution errors or needs local fixes, call the companion rexecute tool for local regex replacement retries instead of resending long code.'

function presentationOf(session: ExecuteApiSession, apiBrief?: string): ExecuteApiToolPresentation | undefined {
  // Later modules override earlier ones (external packs appended to a session win over built-ins).
  for (let i = session.modules.length - 1; i >= 0; i--) {
    const presentation = session.modules[i].toolPresentation?.({
      apiBrief,
      ...(session.context ? { context: session.context } : {}),
    })
    if (presentation) return presentation
  }
  return undefined
}

/** Snapshot the mounted surface's help for this run so the Worker can answer __help() synchronously. */
function buildApiHelpPayload(
  catalog: ExecuteApiCatalog,
  apiNames: readonly string[],
  groupKeys: readonly string[],
): SandboxHelpPayload {
  const groups: Record<string, string> = {}
  const apis: Record<string, string> = {}
  for (const key of groupKeys) {
    if (key === 'core') continue
    groups[key] = catalog.renderGroupHelp(key)
  }
  for (const full of apiNames) {
    apis[full] = catalog.renderApiHelp(full)
    const dot = full.indexOf('.')
    if (dot > 0) {
      const key = full.slice(0, dot)
      if (!groups[key]) groups[key] = catalog.renderGroupHelp(key)
    }
  }
  return { root: catalog.renderRootHelp(groupKeys), groups, apis }
}

/**
 * Generic execute tool. Hosts pass a fully assembled api session (business modules + services +
 * catalog) via `opts.session`; this function does not import any concrete module.
 */
export function createExecuteKernelTool(opts: ExecuteKernelOptions): ExecuteTool {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS
  const runner = opts.runSandbox
  const state: ExecutionState = {
    lastBody: '',
    lastDescription: '',
    lastCalls: [],
    lastFailure: '',
  }

  const executeBody = async (body: string, description: string, _ctx?: AgentContext): Promise<AgentToolResult> => {
    const startedAt = Date.now()
    state.lastBody = body
    state.lastDescription = description

    const compiled = compileBody(body)
    if (!compiled.ok) {
      const res: AgentToolResult = {
        ok: false,
        content: compiled.content + elapsedSuffix(startedAt),
        durationMs: Date.now() - startedAt,
        startedAt,
      }
      state.lastResult = res
      return res
    }

    const log: SandboxCall[] = []
    const built = buildExecuteApi(opts.session, log)
    const { api, catalog } = { api: built.api, catalog: opts.session.catalog }
    const apiNames = visibleApiNames(api, opts.apiAllow)
    const groupKeys = visibleGroupKeys(api, opts.apiAllow)
    const rootHelp = catalog.renderRootHelp(groupKeys)
    const apiHelp = buildApiHelpPayload(catalog, apiNames, groupKeys)

    const attached: MessageImage[] = []
    const attachedIds = new Set<string>()
    const logs: string[] = []
    const logLine = (...items: unknown[]) => {
      if (logs.length < MAX_LOGGED_CALLS) {
        logs.push(items.map((x) => (typeof x === 'string' ? x : safeJsonValue(x))).join(' '))
      }
    }

    let reply
    try {
      reply = await runner({
        body: compiled.body,
        timeoutMs,
        signal: opts.signal,
        apiNames,
        rootHelp,
        apiHelp,
        callApi: async (name, callArgs) => {
          // Host fallback for __help: the real sandbox answers synchronously, test fakes call back.
          if (name === '__help') return rootHelp
          if (name.endsWith('.__help')) {
            const target = name.slice(0, -'.__help'.length)
            const groupKey = target.split('.')[0]
            const groupAllowed =
              !opts.apiAllow?.length ||
              groupKey === 'core' ||
              groupKey === 'help' ||
              groupKey === 'log' ||
              opts.apiAllow.includes(groupKey)
            const mounted = Object.prototype.hasOwnProperty.call(api, groupKey) && groupAllowed
            const help = target.includes('.') ? catalog.renderApiHelp(target) : catalog.renderGroupHelp(target)
            return mounted
              ? help
              : help +
                  '\n\n[Note: api.' +
                  groupKey +
                  ' is not open (or not mounted) in this layer; the registry description above cannot be copied directly; currently available groups: ' +
                  visibleGroupKeys(api, opts.apiAllow).join(', ') +
                  ']'
          }
          if (opts.foreground) {
            const restricted = built.restrictForeground(name)
            if (restricted) return restricted
          }
          if (
            opts.apiAllow?.length &&
            name !== 'log' &&
            name !== 'help' &&
            !opts.apiAllow.includes(name.split('.')[0])
          ) {
            throw new Error(
              'No such api in the sandbox: ' + name + '. Only these api groups are open in this session: ' + opts.apiAllow.join(', '),
            )
          }
          const methodAllow = opts.apiMethods?.[name.split('.')[0]]
          if (methodAllow && name.includes('.')) {
            const method = name.split('.')[1]
            if (!methodAllow.includes(method)) {
              throw new Error(
                'No such api in the sandbox: ' + name + '. This group is read-only in this session: ' + methodAllow.join(' / ') + '.',
              )
            }
          }
          if (name === 'log') {
            logLine(...callArgs)
            return { ok: true, api: 'log', lines: callArgs.length }
          }
          // Callback-based channels cannot cross the Worker boundary; business modules own them.
          for (const interceptor of built.interceptors) {
            const handled = await interceptor.intercept(name, callArgs)
            if (handled?.handled) return handled.value
          }
          const segs = name.split('.')
          let targetObj: unknown = api
          for (const s of segs) {
            if (!targetObj || (typeof targetObj !== 'object' && typeof targetObj !== 'function')) {
              targetObj = undefined
              break
            }
            targetObj = (targetObj as Record<string, unknown>)[s]
          }
          const fn = typeof targetObj === 'function' ? (targetObj as (...a: unknown[]) => unknown) : undefined
          if (!fn) {
            const groupKey = segs[0]
            const group = (api as Record<string, unknown>)[groupKey]
            if (group === undefined) {
              throw new Error(
                'No such api in the sandbox: api.' +
                  groupKey +
                  ' (this layer does not open this group; currently available groups: ' +
                  visibleGroupKeys(api, opts.apiAllow).join(', ') +
                  '). This is not a typo — this layer lacks the capability; call await api.__help() first to see current apis, then adapt using available groups.',
              )
            }
            const methods =
              group && (typeof group === 'object' || typeof group === 'function')
                ? Object.keys(group as Record<string, unknown>).filter((key) => key !== '__help')
                : []
            throw new Error(
              'api.' +
                groupKey +
                ' is mounted but has no method "' +
                segs.slice(1).join('.') +
                '"; existing methods: ' +
                (methods.length ? methods.join(' / ') : '(none)') +
                '. Call await api.' +
                groupKey +
                '.__help() first to see signatures.',
            )
          }
          let value: unknown
          try {
            value = await fn(...callArgs)
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) }
          }
          value = apiResultOf(name, value)
          if (opts.onApiResult) {
            try {
              opts.onApiResult(name, callArgs, value)
            } catch {
              /* bookkeeping hook must never break the api result */
            }
          }
          const images = imagesOf(value)
          if (!images.length) return value
          for (const img of images) {
            if (attachedIds.has(img.id) || attached.length >= MAX_TOOL_IMAGES) continue
            attachedIds.add(img.id)
            attached.push(img)
          }
          const rest: Record<string, unknown> = { ...(value as Record<string, unknown>) }
          delete rest.images
          return rest
        },
      })
    } finally {
      built.dispose()
    }
    state.lastCalls = log

    if (!reply.ok) {
      const detail = description ? '(code description: ' + description + ')' : ''
      const fingerprint = reply.error.slice(0, 80) + '|' + body.replace(/\s+/g, ' ').slice(0, 120)
      const repeated = fingerprint === state.lastFailure
      state.lastFailure = fingerprint
      const isSyntaxError = /Invalid or unexpected token|SyntaxError|Unexpected token/i.test(reply.error)
      const syntaxAdvice =
        isSyntaxError && /[\u4e00-\u9fa5\n]/.test(body)
          ? '\n💡 [Syntax tip]: For long Chinese text or multi-line text, always use backtick template strings (`...`) or String.raw; avoid concatenating quoted arrays (["line 1", "line 2"]), which easily causes Invalid or unexpected token parse errors.'
          : ''
      const advice = repeated
        ? '\nThis error is exactly the same kind as the previous one; retrying the same code will not change the result: switch strategy, ' +
          'or first make a minimal call (e.g. return 1) to confirm sandbox semantics, then come back and fix this code. After two consecutive failures, stop and tell me where you are stuck.'
        : syntaxAdvice
      const head = failureHeader(log)
      const tail = [whatHappened(log, Date.now() - startedAt), logs.length ? 'Logs:\n' + logs.join('\n') : ''].filter(Boolean).join('\n')
      const rexecuteTip =
        '\n💡 [Fast fix tip]: Call rexecute(pattern, replacement) directly for a local regex replace and rerun this code — no need to resend the full long code. Before rerunning, check the receipt for calls that are already ok:true / already persisted: removes those effective operations first, otherwise the rerun will duplicate writes and messages.'
      const res: AgentToolResult = {
        ok: false,
        content: clip(head + 'Execution failed' + detail + ': ' + reply.error + advice + rexecuteTip + (tail ? '\n\n' + tail : '')),
        durationMs: Date.now() - startedAt,
        startedAt,
      }
      state.lastResult = res
      return res
    }

    state.lastFailure = ''
    const folded = reply.value === undefined ? undefined : built.foldResult(reply.value)
    const result =
      folded === undefined
        ? '(this code did not return any value)'
        : typeof folded === 'string'
          ? folded
          : safeJsonValue(folded)
    const head = failureHeader(log)
    const durationMs = Date.now() - startedAt
    const tail = [whatHappened(log, durationMs), logs.length ? 'Logs:\n' + logs.join('\n') : ''].filter(Boolean).join('\n')
    const allOk = log.every((c) => c.ok)
    const res: AgentToolResult = {
      ok: allOk,
      soft: !allOk,
      content: clip(head + result + (tail ? '\n\n' + tail : '')),
      durationMs,
      startedAt,
      ...(attached.length
        ? {
            images: attached,
            content: clip(
              head +
                result +
                (tail ? '\n\n' + tail : '') +
                '\n\n(' +
                attached.length +
                ' image(s) attached this time; they will appear in your next step.)',
            ),
          }
        : {}),
    }
    state.lastResult = res
    return res
  }

  const rexecute = createRexecuteTool(state, executeBody)
  const presentation = presentationOf(opts.session, opts.apiBrief)

  return {
    name: 'execute',
    description: presentation?.description ?? GENERIC_EXECUTE_DESCRIPTION,
    parameters: (presentation?.parameters ?? genericExecuteParameters(opts.apiBrief)) as AgentTool['parameters'],
    run: async (args, ctx) => {
      const description = asText(args.description).trim()
      const body = asText(args.body)
      return await executeBody(body, description, ctx)
    },
    lastCalls: () => state.lastCalls,
    rexecute,
    getLastBody: () => state.lastBody,
  }
}

export function createExecuteKernelTools(opts: ExecuteKernelOptions): [ExecuteTool, AgentTool] {
  const execute = createExecuteKernelTool(opts)
  return [execute, execute.rexecute!]
}

function safeJsonValue(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function failureHeader(log: SandboxCall[]): string {
  const failures = log.filter((c) => !c.ok)
  if (!failures.length) return ''
  const seen = new Set<string>()
  const lines: string[] = []
  for (const f of failures) {
    if (seen.has(f.name)) continue
    seen.add(f.name)
    lines.push('  - ' + f.name + (f.message ? ': ' + f.message : ''))
  }
  return (
    '⛔ ' +
    failures.length +
    ' call(s) did not take effect (the matching item in result above is it):\n' +
    lines.join('\n') +
    '\nFix per this message and retry. Write failures do not throw (an exception would abort the whole batch), so judge success ' +
    'by this list — do not use try/catch, which only catches "this code could not run at all" errors (wrong api name, etc.). ' +
    'Do not add another read call just to confirm "whether it was done".\n\n'
  )
}

function whatHappened(log: SandboxCall[], durationMs: number): string {
  const took = 'Run took ' + formatElapsed(durationMs)
  if (!log.length) return took
  const failed = log.filter((c) => !c.ok)
  const names = [...new Set(log.map((c) => c.name))]
  const slow = [...log]
    .filter((c) => (c.ms ?? 0) >= 800)
    .sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0))
    .slice(0, 3)
    .map((c) => c.name + ' ' + formatElapsed(c.ms ?? 0))
  return (
    took +
    '; calls: ' +
    names.join(', ') +
    ' (' +
    log.length +
    ' call(s)' +
    (failed.length ? ', of which ' + failed.length + ' did not take effect' : '') +
    ')' +
    (slow.length ? '; slowest: ' + slow.join(', ') : '')
  )
}

export function formatElapsed(ms: number): string {
  return ms < 1000 ? Math.round(ms) + 'ms' : (ms / 1000).toFixed(1) + 's'
}

function elapsedSuffix(startedAt: number): string {
  return '\n\n(execute ' + formatElapsed(Date.now() - startedAt) + ')'
}
