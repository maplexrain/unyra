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
        'FOREGROUND_RESTRICTED：前台层（role）没有 api.ask。要用户拍板/补信息的，派 work 去问：' +
        'work.send({ id, refMessageIds: [消息id], text: "用 api.ask 向用户确认 <问题>" })；' +
        '不需要用户回答的，直接 chat.send 给结论。',
    }
  }
  // node write channels: anything not in the read-only roster is out of scope (create / update / delete / link ...)
  if (name.startsWith('node.')) {
    const method = name.slice('node.'.length)
    if (method !== 'list' && method !== 'get' && method !== 'search') {
      return {
        ok: false,
        content:
          'FOREGROUND_RESTRICTED：前台层只能读节点（api.node.list / api.node.get / api.node.search）。' +
          '改结构、改正文、删节点都要派 work：work.send({ id, refMessageIds: [用户原话的 id], text: "在 <节点> 上做 <改动>" })。',
      }
    }
  }
  return null
}

/* ---------- Tool itself ---------- */
const DESCRIPTION_FIELD = {
  type: 'object' as const,
  description: '这段代码要做什么（一句话，给人看的，也会显示在界面上）',
}

const EXECUTE_PARAMETERS = {
  type: 'object',
  properties: {
    description: DESCRIPTION_FIELD,
    body: {
      type: 'string',
      description:
        '一段匿名函数源码，形如 ((api)=>{ ... return 结果 })，也可以写成 ((api)=>{...})()。可以用 await；' +
        '**可以直接写 TypeScript**（类型标注、接口、泛型都行，不做类型检查）；' +
        '返回值会被回给你（超过 3.2 万字符会截断）。' +
        '**写操作的失败不抛异常**：回 { ok:false, content:"哪一步没做成、该怎么改" }，并汇总在结果最前面' +
        '那份「没有生效」清单里——判断成败看清单，不要用 try/catch，也不要追加读接口确认。' +
        '**先查再用**：每个组、每条 api 都挂着 __help()——await api.<组>.__help() 看这一组有哪些 api，' +
        'await api.<组>.<api>.__help() 看这一条的参数、返回与示例；动节点前先 api.node.help(kind) 查该类型的字段与连接规则，' +
        '再 const v = await api.node.get(uuid) 看它的 data 与上下游——**字段随类型不同，别凭记忆写**。' +
        '应用数据一律走对应 api 组（节点与内容 = api.node.*，试卷判分 = api.exam.*…）；' +
        'api.files.* 只用于 @workspace/、@files/、@goal/static/ 与外部文件，碰应用数据会被拒绝并提示该用哪一组。' +
        '调试用 api.log(...)，输出随结果一起回给你。' +
        '沙箱里没有 window / document / fetch。',
    },
  },
  required: ['description', 'body'],
  additionalProperties: false,
}

/** Skeleton of the sub-agent body description: discipline at the front and back, an api list generated per session authorization in the middle (see apiBriefForGroups) */
const SUB_BODY_PREFIX =
  '一段匿名函数源码，形如 ((api)=>{ ... return 结果 })，也可以写成 ((api)=>{...})()。可以用 await；' +
  '返回值会被回给你（超过 3.2 万字符会截断）。api 上挂着（本次会话只开放了下面这些）：\n'
const SUB_BODY_SUFFIX =
  '\n写操作的失败不抛异常：返回值是 { ok:false, content:"哪一步没做成、怎么改" }，' +
  '并汇总在结果最前面的「没有生效」清单里——判断成败看清单，不要用 try/catch，也不要追加读接口确认。' +
  '调试用 api.log(...)，输出随结果一起回给你。沙箱里没有 window / document / fetch。'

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
    state.lastBody = body
    state.lastDescription = description

    /*
     * Check shape and syntax once before handing over to the sandbox: when the sandbox throws
     * a syntax error, the line number points at its own wrapper code, and phrases like "await
     * is only valid in async functions" give the model no direction (see compileBody).
     */
    const compiled = compileBody(body)
    if (!compiled.ok) {
      const res: AgentToolResult = { ok: false, content: compiled.content }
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
                '\n\n［注意：api.' +
                groupKey +
                ' 本层未开放（或未挂载），上面的注册表说明不可直接照抄；当前可用的组：' +
                visibleGroupKeys(api, opts.apiAllow).join('、') +
                '］'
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
            '沙箱里没有这个 api：' + name + '。本次会话只开放了这些 api 组：' + opts.apiAllow.join('、'),
          )
        }
        const methodAllow = opts.apiMethods?.[name.split('.')[0]]
        if (methodAllow && name.includes('.')) {
          const method = name.split('.')[1]
          if (!methodAllow.includes(method)) {
            throw new Error(
              '沙箱里没有这个 api：' + name + '。这一组在本会话只读开放：' + methodAllow.join(' / ') + '。',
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
            throw new Error('文档区现在没有可访问的 DOM：请先打开一份文档（api.ui.point 可以打开一个页签）')
          }
          const sid = 'dom-' + crypto.randomUUID()
          domSessions.set(sid, root)
          return sid
        }
        if (name === 'ui.dom.op') {
          const [sid, op, opArgs] = callArgs as [string, string, unknown[]]
          const root = typeof sid === 'string' ? domSessions.get(sid) : undefined
          if (!root) throw new Error('ui.dom 会话已失效（文档被切换或关闭了），请重新调 api.ui.dom')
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
            throw new Error('api.ui.dom 需要传入一个回调函数：await api.ui.dom(async (root) => { ... })')
          }
          const root = opts.ui?.domRoot?.() ?? null
          if (!root) {
            throw new Error('文档区现在没有可访问的 DOM：请先打开一份文档（api.ui.point 可以打开一个页签）')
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
              '沙箱里没有这个 api：api.' +
                groupKey +
                '（本层没有开放这一组；当前可用的组：' +
                visibleGroupKeys(api, opts.apiAllow).join('、') +
                '）。这不是名字写错，是当前层没有这项能力；先 await api.__help() 看当前 api，再按可用的组改路子。',
            )
          }
          const methods =
            group && (typeof group === 'object' || typeof group === 'function')
              ? Object.keys(group as Record<string, unknown>).filter((key) => key !== '__help')
              : []
          throw new Error(
            'api.' +
              groupKey +
              ' 已挂载，但没有「' +
              segs.slice(1).join('.') +
              '」这个方法；现有方法：' +
              (methods.length ? methods.join(' / ') : '（无）') +
              '。先 await api.' +
              groupKey +
              '.__help() 看签名。',
          )
        }
        let value: unknown
        try {
          value = await fn(...callArgs)
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
        value = apiResultOf(name, value)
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
      const detail = description ? '（这段代码的说明：' + description + '）' : ''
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
          ? '\n💡【语法提示】：长篇中文或多行文本一律使用反引号模板字符串（`...`）或 String.raw，避免使用引号数组（["行1", "行2"]）拼接，极易引发 Invalid or unexpected token 解析错误。'
          : ''
      const advice = repeated
        ? '\n这条报错与上一次**完全同类**，同样的写法再试也不会有不同结果：请换一种策略，' +
          '或先用最小调用（例如 return 1）确认沙箱语义，再回来改这段。连续失败两次以上就先停下来告诉我卡在哪。'
        : syntaxAdvice
      const head = failureHeader(log)
      const tail = [whatHappened(log), logs.length ? '日志：\n' + logs.join('\n') : ''].filter(Boolean).join('\n')
      const rexecuteTip = '\n💡【高效修复提示】：可直接调用 rexecute(pattern, replacement) 进行局部正则替换并重跑本次代码，无需重新发送完整长代码。**重跑前先看回执里哪些调用已经 ok:true / 已经落库**：已生效的业务必须先摘掉，否则重跑会重复写文件、重复发消息。'
      const res: AgentToolResult = {
        ok: false,
        content: clip(head + '执行失败' + detail + '：' + reply.error + advice + rexecuteTip + (tail ? '\n\n' + tail : '')),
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
        ? '（这段代码没有 return 任何值）'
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
    const tail = [whatHappened(log), logs.length ? '日志：\n' + logs.join('\n') : ''].filter(Boolean).join('\n')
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
      ...(attached.length
        ? {
            images: attached,
            // State in the receipt that "images arrive in the next hop": otherwise the model thinks image reading gave it nothing
            content: clip(
              head +
                result +
                (tail ? '\n\n' + tail : '') +
                '\n\n（这次附上了 ' +
                attached.length +
                ' 张图片，它们会出现在你的下一步里。）',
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
      ? '执行一段 JS/TS 来完成任务：api 按本会话的授权开放（完整签名见参数说明，也可用 api.<组>.__help() 现查）。' +
        '多步、批量、需要判断或循环的活用代码一次做完，不要把中间结果写进对话；' +
        '体量大的中间数据用 await api.tmp.set 暂存或 api.workspace.write 落盘，只把结论带回来；api.tmp.get 也必须 await 后再取 .value。' +
        '若执行报错或需局部修正，后续可直接调用伴生的 rexecute 工具进行局部正则替换重试，避免重发完整长代码。'
      : '执行一段 JS/TS 来操作学习数据——**核心执行工具**。节点与内容的读写全走节点宇宙：' +
        'api.node.list() 查全图（带 uuid）→ const n = await api.node.get(uuid) → api.node.help(n.kind) 看这一类节点的字段与通用连接规则（**动态的，别凭记忆写**）→ ' +
        'api.node.update(uuid, { data }) 写回、api.node.link(a, b) 连线（任何类型都能连；每个节点最多 1 个上游，下游不限）。' +
        '其余：试卷判分与讲解（api.exam.*）、任务清单（api.task.*）、人机协作与界面操作各自的组。' +
        '多步、批量、需要判断或循环的活用代码一次做完，不要把中间结果写进对话。' +
        '**每个组、每条 api 都有 __help()**：先查再用。应用数据不走 api.files.*——它只用于工作区、静态资源与外部文件。' +
        '若执行报错或需局部修正，后续可直接调用伴生的 rexecute 工具进行局部正则替换重试，避免重发完整长代码。',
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
    lines.push('  - ' + f.name + (f.message ? '：' + f.message : ''))
  }
  return (
    '⛔ 本次有 ' +
    failures.length +
    ' 次调用**没有生效**（上面 result 里对应的那一项就是它）：\n' +
    lines.join('\n') +
    '\n请按这句话改正后重试。**写操作的失败不抛异常**（异常会带走整批调用），所以判断成败' +
    '看这份清单，不要用 try/catch——它只接得到「这段代码根本没法跑」那类错（api 名写错等）。' +
    '也不要为了确认「到底做成没有」再追加一次读接口。\n\n'
  )
}

/** Turn which apis this run called into one plain-language sentence, attached to the result, so the model can self-check for missed steps */
function whatHappened(log: SandboxCall[]): string {
  if (!log.length) return ''
  const failed = log.filter((c) => !c.ok)
  const names = [...new Set(log.map((c) => c.name))]
  return (
    '本次调用：' +
    names.join('、') +
    '（共 ' +
    log.length +
    ' 次' +
    (failed.length ? '，其中 ' + failed.length + ' 次没有生效' : '') +
    '）'
  )
}
