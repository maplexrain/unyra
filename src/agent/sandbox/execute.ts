/**
 * What this file owns: the single execute tool itself — parameter description, the execution
 * flow of one run (compile body → build api → run sandbox → collect failures and images →
 * assemble the reply), the failure list at the top of the result, and a few size limits.
 */
import { domOp } from '../../lib/docDom'
import { MAX_TOOL_IMAGES, type AgentContext, type AgentTool, type AgentToolResult, type MessageImage } from '../types'
import { buildApi, clip, imagesOf } from './api'
import { visibleApiNames, visibleGroupKeys } from './apiNames'
import { apiResultOf } from './wrap'
import { renderApiHelp, renderGroupHelp, renderRootHelp } from './apiRegistry'
import { safeJson } from './askForm'
import { compileBody } from './body'
import { foldNodes } from './fold'
import { asText } from './refs'
import { DEFAULT_SANDBOX_TIMEOUT_MS, MAX_LOGGED_CALLS } from './limits'
import type { ExecuteTool, SandboxCall, SandboxOptions } from './types'
import { makeDomFacade, runInWorker } from './worker'
import { createRexecuteTool, type ExecutionState } from './rexecute'

/**
 * Structured reply for out-of-scope calls from the foreground layer (role):
 * `FOREGROUND_RESTRICTED` + the alternative path to take.
 *
 * Why this exists instead of letting the whitelist report "no such api in the sandbox": the
 * whitelist only says "missing", and the model's most common reaction is to try an alias, or
 * just pretend it finished. This states directly "who to dispatch to and which fields to
 * use", so it can be corrected in one shot (execution book 2.1, 2026-12-02).
 */
function foregroundRestrictionOf(name: string): AgentToolResult | null {
  if (name === 'ask') {
    return {
      ok: false,
      content:
        'FOREGROUND_RESTRICTED: the foreground layer (role) has no api.ask. When the user must decide or supply information, dispatch a work to ask: ' +
        'work.send({ id, refMessageIds: [message id], text: "Use api.ask to confirm with the user: <question>" }); ' +
        'when no user answer is needed, send the conclusion directly with chat.send.',
    }
  }
  // node write channels: anything not in the read-only roster is out of scope (create / update / delete / link ...)
  if (name.startsWith('node.')) {
    const method = name.slice('node.'.length)
    if (method !== 'list' && method !== 'get' && method !== 'search') {
      return {
        ok: false,
        content:
          'FOREGROUND_RESTRICTED: the foreground layer can only read nodes (api.node.list / api.node.get / api.node.search). ' +
          'Changing structure, editing bodies, or deleting nodes must be dispatched to a work: work.send({ id, refMessageIds: [id of user\'s original message], text: "Make <change> on <node>" }).',
      }
    }
  }
  return null
}

/* ---------- Tool itself ---------- */
const DESCRIPTION_FIELD = {
  type: 'object' as const,
  description: 'What this code does (one sentence for humans; also shown in the UI)',
}

const EXECUTE_PARAMETERS = {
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
        'await api.<group>.<api>.__help() for parameters, returns, and examples; before touching nodes, call api.node.help(kind) for that type\'s fields and linking rules, ' +
        'then const v = await api.node.get(uuid) to see its data and neighbors — fields differ by type; never write from memory. ' +
        'Application data always goes through the matching api group (nodes & content = api.node.*, exam grading = api.exam.* …); ' +
        'api.files.* is only for @files/, @goal/static/ and external files; touching app data is rejected with a hint to the right group. ' +
        'Use api.log(...) for debugging; output returns with the result. ' +
        'The sandbox has no window / document / fetch.',
    },
  },
  required: ['description', 'body'],
  additionalProperties: false,
}

/** Skeleton of the sub-agent body description: discipline at the front and back, an api list generated per session authorization in the middle (see apiBriefForGroups) */
const SUB_BODY_PREFIX =
  'Source of an anonymous function, in the form ((api)=>{ ... return result }), or ((api)=>{...})(). await is allowed; ' +
  'the return value is sent back to you (truncated beyond 64,000 characters). api contains (only these are open in this session):\n'
const SUB_BODY_SUFFIX =
  '\nWrite failures do not throw: they return { ok:false, content:"which step failed and how to fix it" }, ' +
  'and are summarized in the "did not take effect" list at the front of the result — judge success by that list, do not use try/catch, and do not add extra read calls to confirm. ' +
  'Use api.log(...) for debugging; output returns with the result. The sandbox has no window / document / fetch.'

/** When apiBrief (sub-agent on-demand apis) exists, replace the body description and list only the apis it really has */
function executeParameters(apiBrief?: string): typeof EXECUTE_PARAMETERS {
  if (!apiBrief) return EXECUTE_PARAMETERS
  return {
    ...EXECUTE_PARAMETERS,
    properties: {
      description: DESCRIPTION_FIELD,
      body: { type: 'string', description: SUB_BODY_PREFIX + apiBrief + SUB_BODY_SUFFIX },
    },
  }
}

/**
 * The single tool: execute a JS orchestration. The description shows as the tool card title,
 * so the model is asked to write plain language rather than restate the code.
 */
export function createExecuteTool(opts: SandboxOptions): ExecuteTool {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS
  const runner = opts.runSandbox ?? runInWorker
  const state: ExecutionState = {
    lastBody: '',
    lastDescription: '',
    lastCalls: [],
    lastFailure: '',
  }
  /**
   * Active ui.dom sessions: session id → document-area root element. Callback functions
   * cannot cross the Worker boundary, so the Worker side gets a "facade", and each operation
   * returns to the host to look up this table (see callApi).
   */
  const domSessions = new Map<string, Element>()

  const executeBody = async (
    body: string,
    description: string,
    _ctx?: AgentContext,
  ): Promise<AgentToolResult> => {
    const startedAt = Date.now()
    state.lastBody = body
    state.lastDescription = description

    /*
     * Check shape and syntax once before handing over to the sandbox: when the sandbox throws
     * a syntax error, the line number points at its own wrapper code, and phrases like "await
     * is only valid in async functions" give the model no direction (see compileBody).
     */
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
    // Only the in-process runner (test probe / direct superdoc bridge call) has the node-object
    // facade; a real Worker channel's reply goes through structured cloning, so api.node.get
    // must return a plain manifest (see the nodeFacade note in buildApi).
    const { api } = buildApi(opts, log)
    /*
     * The Worker-side facade must match what the host actually assembles: unmounted groups
     * must not appear. The roster and root help are both computed from this copy (see the note
     * in apiNames.ts).
     */
    const apiNames = visibleApiNames(api, opts.apiAllow)
    const rootHelp = renderRootHelp(visibleGroupKeys(api, opts.apiAllow))
    /**
     * Images attached by apis in this run (view/read apis carry them). They cannot go into
     * content (the text channel truncates base64 into garbage); they are returned to the
     * runtime in the tool result's images, which attaches them as image fragments to the next
     * turn.
     */
    const attached: MessageImage[] = []
    const attachedIds = new Set<string>()
    const logs: string[] = []
    const logLine = (...items: unknown[]) => {
      if (logs.length < MAX_LOGGED_CALLS) {
        logs.push(items.map((x) => (typeof x === 'string' ? x : safeJson(x))).join(' '))
      }
    }
    const reply = await runner({
      body: compiled.body,
      timeoutMs,
      signal: opts.signal,
      apiNames,
      rootHelp,
      callApi: async (name, callArgs) => {
        /**
         * Host fallback for `__help()`: the real sandbox returns synchronously from
         * sandboxRuntime (does not reach here); the test fakeRunner / superdoc bridge turns it
         * back as an ordinary api call. Placed before the whitelist: looking up help must not
         * be blocked by apiAllow, otherwise the sub-agent cannot even see what it has.
         */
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
          const body = target.includes('.') ? renderApiHelp(target) : renderGroupHelp(target)
          return mounted
            ? body
            : body +
                '\n\n[Note: api.' +
                groupKey +
                ' is not open (or not mounted) in this layer; the registry description above cannot be copied directly; currently available groups: ' +
                visibleGroupKeys(api, opts.apiAllow).join(', ') +
                ']'
        }
        /**
         * **Capability out-of-scope interception** for the foreground layer (role): ask and
         * node writes are not in role's capability surface, but replying only "no such api in
         * the sandbox" makes the model guess blindly. Here we return the structured error code
         * FOREGROUND_RESTRICTED + the correct replacement path, so it can be fixed in one
         * shot (execution book 2.1). Placed before the whitelist: the whitelist text is generic,
         * while this says "what you should do".
         */
        if (opts.foreground) {
          const restricted = foregroundRestrictionOf(name)
          if (restricted) return restricted
        }
        /**
         * Hard gate for the api-group whitelist (sub-agent only): groups outside the roster are
         * rejected on the spot. apiAllow is the promise of "execute opens on demand"; this is
         * where it takes effect — rostered groups proceed as usual, outsiders all get "no such
         * api", with the open groups written into the error so the model rewrites the call
         * instead of guessing. log is the sandbox's own channel and is exempt; help is always
         * present (see ALWAYS_CORE in apiRegistry) and is not listed in any apiAllow.
         */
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
        if (name === 'ui.dom.session') {
          const root = opts.ui?.domRoot?.() ?? null
          if (!root) {
            throw new Error('No accessible DOM in the document area right now: open a document first (api.ui.point can open a tab)')
          }
          const sid = 'dom-' + crypto.randomUUID()
          domSessions.set(sid, root)
          return sid
        }
        if (name === 'ui.dom.op') {
          const [sid, op, opArgs] = callArgs as [string, string, unknown[]]
          const root = typeof sid === 'string' ? domSessions.get(sid) : undefined
          if (!root) throw new Error('The ui.dom session is no longer valid (document switched or closed); call api.ui.dom again')
          return apiResultOf(name, domOp(root, String(op ?? ''), Array.isArray(opArgs) ? opArgs : []))
        }
        /**
         * **In-process direct call** channel for ui.dom: in the real sandbox the callback is on
         * the Worker side, going through the two session/op steps above; the test probe's api
         * is an in-process Proxy (see the fakeRunner in the agent-ops probe), so the callback
         * builds a facade on the host and runs locally. Both channels behave the same.
         */
        if (name === 'ui.dom') {
          const fn = callArgs[0]
          if (typeof fn !== 'function') {
            throw new Error('api.ui.dom requires a callback function: await api.ui.dom(async (root) => { ... })')
          }
          const root = opts.ui?.domRoot?.() ?? null
          if (!root) {
            throw new Error('No accessible DOM in the document area right now: open a document first (api.ui.point can open a tab)')
          }
          return apiResultOf(name, await fn(makeDomFacade(root)))
        }
        const segs = name.split('.')
        let targetObj: unknown = api
        for (const s of segs) {
          // A namespace can be a function (api.node is a callable facade that also hangs get/invoke
          // off it): treating only objects as namespaces would mark the whole api group "missing"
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
        // The sandbox sees reply text, not a list of image references: strip images before handing it back
        const rest: Record<string, unknown> = { ...(value as Record<string, unknown>) }
        delete rest.images
        return rest
      },
    })
    domSessions.clear()
    state.lastCalls = log

    if (!reply.ok) {
      const detail = description ? '(code description: ' + description + ')' : ''
      /*
       * Retry discipline: the model easily "tries again with a different phrasing", flooding a
       * turn with ten noisy calls. Repeated failures of the same kind are called out here — if
       * the change is the same phrasing, it cannot see the difference itself.
       */
      const fingerprint = reply.error.slice(0, 80) + '|' + body.replace(/\s+/g, ' ').slice(0, 120)
      const repeated = fingerprint === state.lastFailure
      state.lastFailure = fingerprint
      const isSyntaxError =
        /Invalid or unexpected token|SyntaxError|Unexpected token/i.test(reply.error)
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
      const rexecuteTip = '\n💡 [Fast fix tip]: Call rexecute(pattern, replacement) directly for a local regex replace and rerun this code — no need to resend the full long code. Before rerunning, check the receipt for calls that are already ok:true / already persisted: removes those effective operations first, otherwise the rerun will duplicate writes and messages.'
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
    // Fold node objects (__node facade) into plain data snapshots before they enter the reply
    // (see sandbox/fold; the real sandbox has a self-contained copy in the same spot). The
    // in-process direct call has no cloning gate, but getters and functions in safeJson still
    // only become {}, so folding is needed anyway.
    const folded = reply.value === undefined ? undefined : foldNodes(reply.value)
    const result =
      folded === undefined
        ? '(this code did not return any value)'
        : typeof folded === 'string'
          ? folded
          : safeJson(folded)
    /**
     * If one api call did not take effect (e.g. expected does not match the current state),
     * the whole run counts as a failure: handing the model just { ok: false } is not enough —
     * it may proceed without checking the return value, and "clearly not changed" is treated
     * as done. Here this is raised to a tool-level failure, but **marked only as a
     * call-level failure (soft)**: the code layer has finished running; the UI shows a yellow
     * "done", not a red "failure" (see ToolCard).
     */
    const head = failureHeader(log)
    const durationMs = Date.now() - startedAt
    const tail = [whatHappened(log, durationMs), logs.length ? 'Logs:\n' + logs.join('\n') : ''].filter(Boolean).join('\n')
    /** Whether this is "ran but a few steps did not succeed" or "this code could not run at all": see ok / soft below */
    const allOk = log.every((c) => c.ok)
    const res: AgentToolResult = {
      // Tool-level success/failure: any call that did not take effect counts as failure (the model judges by this); the result still goes to the model to read
      ok: allOk,
      /*
       * Call-level failure: the code ran through, only a few api calls did not take effect.
       * It is a different kind from the early returns above ("failed to compile /
       * threw at runtime / timed out"): those have no soft and show a red "failure" in the UI; this one shows a yellow "completed" (see ToolCard).
       */
      soft: !allOk,
      content: clip(head + result + (tail ? '\n\n' + tail : '')),
      durationMs,
      startedAt,
      ...(attached.length
        ? {
            images: attached,
            // State in the receipt that "images arrive in the next hop": otherwise the model thinks image reading gave it nothing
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

  return {
    name: 'execute',
    description: opts.apiBrief
      ? 'Execute JS/TS to complete a task: apis are open per this session\'s authorization (see parameter docs for full signatures, or query live with api.<group>.__help()). ' +
        'Finish multi-step, batch, branching, or looping work in one code run; do not write intermediate results into the conversation; ' +
        'store large intermediate data via await api.relay.put (goal-level, name-keyed, with description/tags/logs) or api.files.write(\'@files/tmp/...\'), bringing back only conclusions; api.relay.get must also be awaited before reading .data. ' +
        'If execution errors or needs local fixes, call the companion rexecute tool for local regex replacement retries instead of resending long code.'
      : 'Execute JS/TS to operate on learning data — core execution tool. Read/write nodes and content through the node universe: ' +
        'api.node.list() lists the whole graph (with uuid) → const n = await api.node.get(uuid) → api.node.help(n.kind) for that node type\'s fields and general link rules (dynamic — never write from memory) → ' +
        'api.node.update(uuid, { data }) writes back, api.node.link(a, b) links nodes (any types can link; each node has at most 1 upstream, unlimited downstream). ' +
        'Also: exam grading and explanations (api.exam.*), task list (api.task.*), human collaboration and UI operation groups. ' +
        'Finish multi-step, batch, branching, or looping work in one code run; do not write intermediate results into the conversation. ' +
        'Every group and api has __help(): look up before use. Application data does not go through api.files.* — it is only for the goal files area (@files), static assets, and external files. ' +
        'If execution errors or needs local fixes, call the companion rexecute tool for local regex replacement retries instead of resending long code.',
    parameters: executeParameters(opts.apiBrief),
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

/** Create the execute tool and its companion rexecute tool together (array form, for tools injection) */
export function createExecuteTools(opts: SandboxOptions): [ExecuteTool, AgentTool] {
  const execute = createExecuteTool(opts)
  return [execute, execute.rexecute!]
}

/**
 * Push the calls that did not take effect, together with "why", to the very front of the
 * result.
 *
 * The wording is deliberately split into two layers; both are pitfalls already hit:
 * 1. **Say "did not take effect" rather than "errored"**: these failures are almost all writes
 *    rejected (position check failed, title collision, question format wrong), not calls that
 *    could not enter; saying "errored" makes the model think it should retry with a different
 *    phrasing.
 * 2. **List the name together with the message**: saying only "N failures" forces the model
 *    to dig back through the result, and if it cannot find them it writes try/catch to
 *    "judge success" — but that path does not work: write failures do not throw, and try/catch
 *    only catches "this code could not run at all" kinds of errors.
 *
 * Repeated failures of the same kind are listed once (writing the same sentence three times
 * only buries the point).
 */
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

/** Turn which apis this run called into one plain-language sentence, attached to the result, so the model can self-check for missed steps */
function whatHappened(log: SandboxCall[], durationMs: number): string {
  const took = 'Run took ' + formatElapsed(durationMs)
  if (!log.length) return took
  const failed = log.filter((c) => !c.ok)
  const names = [...new Set(log.map((c) => c.name))]
  /*
   * Slow calls are named with their own duration: "3 ms failure" and "5 s timeout" look the same
   * when only the total is printed, and time attribution in retrospectives depends on knowing
   * which call was the sink (ask timeout, download, fetch).
   */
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

/** Compact duration for receipts: sub-second in ms, longer in seconds with one decimal */
export function formatElapsed(ms: number): string {
  return ms < 1000 ? Math.round(ms) + 'ms' : (ms / 1000).toFixed(1) + 's'
}

/** Short suffix for early exits (compile errors) that never reach whatHappened */
function elapsedSuffix(startedAt: number): string {
  return '\n\n(execute ' + formatElapsed(Date.now() - startedAt) + ')'
}

