/**
 * 这个文件负责什么：唯一的工具 execute 本体——参数说明、一次编排的执行流程
 * （编译 body → 建 api → 跑沙箱 → 收失败与图片 → 拼回执）与结果顶部的失败清单，以及几个体量上限。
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
 * 前台层（role）越界调用的结构化回执：`FOREGROUND_RESTRICTED` + 该走的替代路径。
 *
 * 为什么要有这一段而不是让白名单报「沙箱里没有这个 api」：白名单只说「没有」，
 * 模型最常见的反应是换个别名再试、或者干脆假装做完了。这里直接把「该派给谁、
 * 用什么字段」说出来，一次就能改对（2026-12-02 执行书 2.1）。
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
  // node 的写通道：只读名册里没有的都是越界（create / update / delete / link ...）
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

/* ---------- 工具本体 ---------- */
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

/** 子代理版 body 说明的骨架：前后是纪律，中间按会话授权生成 api 清单（见 apiBriefForGroups） */
const SUB_BODY_PREFIX =
  '一段匿名函数源码，形如 ((api)=>{ ... return 结果 })，也可以写成 ((api)=>{...})()。可以用 await；' +
  '返回值会被回给你（超过 3.2 万字符会截断）。api 上挂着（本次会话只开放了下面这些）：\n'
const SUB_BODY_SUFFIX =
  '\n写操作的失败不抛异常：返回值是 { ok:false, content:"哪一步没做成、怎么改" }，' +
  '并汇总在结果最前面的「没有生效」清单里——判断成败看清单，不要用 try/catch，也不要追加读接口确认。' +
  '调试用 api.log(...)，输出随结果一起回给你。沙箱里没有 window / document / fetch。'

/** apiBrief（子代理按需 api）存在时换掉 body 说明，只写它真有的 api */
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
 * 唯一的工具：执行一段 JS 编排。
 * description 会作为工具卡片标题显示，因此要求模型写人话而不是复述代码。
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
   * ui.dom 的活动会话：会话 id → 文档区根元素。回调函数无法穿过 Worker 边界，
   * 所以 Worker 侧拿到的是「门面」，每个操作回到宿主来查这张表（见 callApi）。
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
     * 形状与语法在交给沙箱之前先查一次：沙箱抛语法错时，行号指向它自己的包装代码，
     * 「await is only valid in async functions」这种话对模型没有任何指向性（见 compileBody）。
     */
    const compiled = compileBody(body)
    if (!compiled.ok) {
      const res: AgentToolResult = { ok: false, content: compiled.content }
      state.lastResult = res
      return res
    }
    const log: SandboxCall[] = []
    // 进程内 runner（测试探针 / 超级文档桥的直调）才有节点对象门面；真 Worker
    // 通道的回执要过结构化克隆，api.node.get 必须回纯 manifest（见 buildApi 的
    // nodeFacade 说明）。
    const { api } = buildApi(opts, log)
    /*
     * Worker 侧的门面必须与宿主实际装配一致：没挂载的组不能出现。
     * 名单与根 help 都按这一份算（见 apiNames.ts 的说明）。
     */
    const apiNames = visibleApiNames(api, opts.apiAllow)
    const rootHelp = renderRootHelp(visibleGroupKeys(api, opts.apiAllow))
    /**
     * 本次编排里 api 附带的图片（看图 / 读图类 api 会带）。它们不能进 content
     * （文本通道会把 base64 截成乱码），随工具结果的 images 交回运行时，
     * 由运行时作为图片片段挂到下一跳。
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
      apiNames,
      rootHelp,
      callApi: async (name, callArgs) => {
        /**
         * `__help()` 的宿主兜底：真沙箱由 sandboxRuntime 同步返回（不走到这里），
         * 测试的 fakeRunner / 超级文档桥会把它当成一次普通 api 调用转回来。
         * 放在白名单之前：查帮助不该被 apiAllow 拦掉，否则子代理连「自己有什么」都看不到。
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
         * 前台层（role）的**能力越界拦截**：ask 与 node 写入不在 role 的能力面里，
         * 但只回一句「沙箱里没有这个 api」模型会改去瞎试。这里回结构化错误码
         * FOREGROUND_RESTRICTED + 正确的替换路径，一次就能改对（执行书 2.1）。
         * 放在白名单之前：白名单的文案是通用的，这里说的是「你该怎么做」。
         */
        if (opts.foreground) {
          const restricted = foregroundRestrictionOf(name)
          if (restricted) return restricted
        }
        /**
         * api 组白名单（子代理专用）的硬闸：名单外的组当场拒绝。
         * apiAllow 是「execute 按需开放」的承诺，这里才是让它算数的地方——
         * 名单内的组照常，名单外的一律「没有这个 api」，并把开放的组写进报错，
         * 模型据此改写调用而不是瞎试。log 是沙箱自己的通道，不受白名单管；
         * help 恒在场（见 apiRegistry 的 ALWAYS_CORE），不列进任何 apiAllow。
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
         * ui.dom 的**进程内直调**通道：真沙箱里回调在 Worker 侧，走上面的
         * session/op 两步；测试探针的 api 是进程内 Proxy（见 agent-ops 探针的
         * fakeRunner），回调就地在宿主建门面执行。两条通道行为一致。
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
          // 命名空间可以是函数（api.node 是可调用门面，同时挂着 get/invoke）：
          // 只认对象会把整组 api 判成「不存在」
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
        // 沙箱里看到的是回执文字，不是一串图片引用：把 images 摘掉再交回去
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
       * 重试纪律：模型很容易「换个写法再试一次」，一轮里刷出十条噪声调用。
       * 连续的同类失败在这里直接点破——换的若是同一处写法，它自己看不出区别。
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
    // 节点对象（__node 门面）进回执前折成纯数据快照（见 sandbox/fold；真沙箱在同
    // 一位置有一份自包含副本）。进程内直调没有克隆这道关，但 getter 与函数进
    // safeJson 也只会变成 {}，照样得折。
    const folded = reply.value === undefined ? undefined : foldNodes(reply.value)
    const result =
      folded === undefined
        ? '（这段代码没有 return 任何值）'
        : typeof folded === 'string'
          ? folded
          : safeJson(folded)
    /**
     * 有一次 api 调用没有生效（例如 expected 与现状不符），整次编排就算失败：
     * 光把 { ok: false } 交给模型是不够的——它可能没检查返回值就接着往下走，
     * 于是「明明没改成功」却被当成做完了。这里把它提成工具级失败，但**只标成
     * 调用级失败（soft）**：代码这一层已经跑完了，界面上是黄色的「完成」，
     * 不是红色的「失败」（见 ToolCard）。
     */
    const head = failureHeader(log)
    const tail = [whatHappened(log), logs.length ? '日志：\n' + logs.join('\n') : ''].filter(Boolean).join('\n')
    /** 这次是「跑完了，但有几步没做成」还是「这段代码根本跑不起来」，见下面的 ok / soft */
    const allOk = log.every((c) => c.ok)
    const res: AgentToolResult = {
      // 工具级的成败：有一次没生效就是失败（模型据此判断），但结果照旧交给模型去读
      ok: allOk,
      /*
       * 调用级失败：代码跑通了，只是某几次 api 调用没有生效。它与上面「编译不过 /
       * 运行抛错 / 超时」那几条 early return 是两种东西——那几条没有 soft，
       * 界面上是红的「失败」；这一条是黄的「完成」（见 ToolCard）。
       */
      soft: !allOk,
      content: clip(head + result + (tail ? '\n\n' + tail : '')),
      ...(attached.length
        ? {
            images: attached,
            // 回执里点明「图在下一跳」：否则模型会以为读图什么也没给它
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

/** 同时创建 execute 与配套的 rexecute 工具（数组形式，供 tools 注入） */
export function createExecuteTools(opts: SandboxOptions): [ExecuteTool, AgentTool] {
  const execute = createExecuteTool(opts)
  return [execute, execute.rexecute!]
}

/**
 * 没生效的那些调用，连同「为什么」一起顶到结果最前面。
 *
 * 这里刻意把话分两层说清楚，都是踩过的坑：
 * 1. **说「没有生效」而不是「出错」**：这里的失败几乎全是写操作被拒（位置校验不过、
 *    标题撞重名、题目格式不对），不是调用不进去；说「出错」会让模型以为要换写法重试。
 * 2. **把 name 与那句话一起列出来**：只说「有 N 次失败」，模型得自己回到 result 里翻，
 *    翻不到就会写 try/catch 去「判断成败」——而这条路走不通：写操作的失败不抛异常，
 *    try/catch 只接得到「这段代码根本没法跑」那类错。
 *
 * 同一类失败重复出现只列一次（同一句话写三遍只会淹没重点）。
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

/** 把这次编排调过哪些 api 说成一句人话，附在结果里，模型据此自查有没有漏做 */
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
