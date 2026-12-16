/**
 * The sandbox runtime code, **pure JavaScript**.
 *
 * Why a separate .js: this code is injected into a Blob as a string and handed to a Worker;
 * the browser parses it as JS, so any TypeScript syntax (type annotations, as, interfaces) makes
 * the Worker throw SyntaxError at startup — and the error points elsewhere, very hard to debug.
 * In its own file, the builder checks its syntax like any other .js, so a mistake shows up at once.
 *
 * Communication: the host postMessage({ kind: run, body, timeoutMs }) to start;
 * when the Worker needs an api it replies { kind: call, id, name, args }, the host replies
 * { kind: reply, id, ok, value/message }; on completion it sends { kind: done, ok, value/error }.
 */
const API_NAMES = __API_NAMES__
const API_HELP = __API_HELP__

/**
 * Orchestration capabilities only: network and timers are all removed.
 * The only channel to the outside world is api — otherwise the sandbox becomes a backdoor around the app logic.
 */
globalThis.fetch = undefined
globalThis.XMLHttpRequest = undefined
globalThis.WebSocket = undefined
globalThis.importScripts = undefined

let seq = 0
const pending = new Map()
/** Timeout timer for the current run; any activity (reply / heartbeat) refreshes it (see armTimer in run). */
let runTimer = null

self.onmessage = (ev) => {
  const msg = ev.data || {}
  if (msg.kind === 'reply') {
    const slot = pending.get(msg.id)
    if (!slot) return
    pending.delete(msg.id)
    armTimer()
    if (msg.ok) {
      slot.complete({ ok: true })
      slot.resolve(msg.value)
    } else {
      const error = new Error(msg.message)
      slot.complete({ ok: false, error: error.message })
      slot.reject(error)
    }
    return
  }
  if (msg.kind === 'heartbeat') {
    // While the host waits on an api call (ask waiting for the user, wait sleeping), heartbeats keep coming:
    // a "legitimate slow" must not be killed by our own timeout; the timeout only watches for "no real progress".
    armTimer()
    return
  }
  if (msg.kind !== 'run') return
  run(msg.body, msg.timeoutMs, msg.apiNames, msg.rootHelp)
}

function armTimer() {
  if (runTimer) clearTimeout(runTimer)
  // Only refresh while already running; armTimer is reused as "reset", not "create new".
  if (timerMs > 0) runTimer = setTimeout(onTimeout, timerMs)
}

let timerMs = 0

function onTimeout() {
  runTimer = null
  timerMs = 0
  self.postMessage({
    kind: 'done',
    ok: false,
    error: '沙箱超时：这段代码疑似死循环或太慢，请拆小重试',
  })
}

/*
 * Argument marshaling needs folding too: toWire only covers the node facade own method args;
 * ordinary api call args are left alone — if the model passes a node object, a non-awaited Promise
 * (n.content is a getter), or a function in args, structured cloning explodes on postMessage,
 * the whole batch of calls fails, and the error points nowhere. Deep folding here:
 * - node object → carry only the uuid (passed by identity, matching toWire connect semantics);
 * - Promise / function → plain placeholder (the call still goes out; each api own validation
 *   returns a "missing field" receipt).
 */
function foldArg(v, seen) {
  if (!v || typeof v !== 'object') {
    if (typeof v === 'function') return '［函数不能作为参数：把要传的值先算出来］'
    return v
  }
  if (v.__node === true) return v.uuid
  if (typeof v.then === 'function') return '［这是个没 await 的 Promise：先 await 拿到值再传］'
  if (seen.has(v)) return '［循环引用］'
  seen.add(v)
  if (Array.isArray(v)) {
    const out = v.map((x) => foldArg(x, seen))
    seen.delete(v)
    return out
  }
  const out = {}
  for (const k of Object.keys(v)) out[k] = foldArg(v[k], seen)
  seen.delete(v)
  return out
}

function call(name, args) {
  let resolveCall
  let rejectCall
  let completeCall
  const completion = new Promise((resolve) => {
    completeCall = resolve
  })
  const result = new Promise((resolve, reject) => {
    resolveCall = resolve
    rejectCall = reject
  })
  // A fire-and-forget call still gets reported by the execution drain below; attach a
  // handler now so its rejection cannot become an unhandled-rejection process event.
  result.catch(() => {})
  const id = ++seq
  pending.set(id, {
    name,
    resolve: resolveCall,
    reject: rejectCall,
    complete: completeCall,
    completion,
  })
  let wire
  try {
    wire = { kind: 'call', id, name, args: foldArg(args, new Set()) }
    self.postMessage(wire)
  } catch (err) {
    // Still some non-clonable values slip through: name which call and how to fix it.
    const message = '参数里有发不出去的值（' + (err && err.message ? err.message : '不可克隆') + '）：调用 ' + name + ' 的参数里出现了函数 / Promise / 节点对象。节点只传 uuid 字符串；Promise 先 await；要传内容就取它的纯数据字段。'
    pending.delete(id)
    completeCall({ ok: false, error: message })
    rejectCall(new Error(message))
  }
  return result
}

async function drainPendingCalls() {
  // api.log is deliberately fire-and-forget and has no effect on task completion.
  const outstanding = [...pending.values()].filter((slot) => slot.name !== 'log')
  const results = await Promise.all(outstanding.map((slot) => slot.completion))
  const failedAt = results.findIndex((result) => !result.ok)
  if (failedAt >= 0) {
    const slot = outstanding[failedAt]
    throw new Error('未等待的 api.' + slot.name + ' 调用失败：' + results[failedAt].error)
  }
}

function groupHelp(key) {
  return API_HELP.groups[key] || '没有 api.' + key + ' 这一组。先 await api.__help() 看有哪些组。'
}

function apiHelp(full) {
  return API_HELP.apis[full] || '没有登记 api.' + full + '。先 await api.<组>.__help() 看这一组有哪些 api。'
}

function attachGroupHelp(obj, key) {
  if (obj && typeof obj.__help !== 'function') obj.__help = () => groupHelp(key)
  return obj
}

function attachApiHelp(fn, full) {
  fn.__help = () => apiHelp(full)
  return fn
}

/*
 * tmp.get is always a Promise on the Worker side. A common model mistake:
 *   const t = api.tmp.get(x); t.value
 * Here t.value is undefined, and it later blows up as "Cannot read properties of undefined".
 * A getter is hung on the Promise so the error says "await first" on the spot.
 * The ordinary receipt object from await is unaffected.
 */
function guardTmpGet(fn) {
  return (...args) => {
    const p = fn(...args)
    if (p && typeof p.then === 'function') {
      try {
        Object.defineProperty(p, 'value', {
          configurable: true,
          get() {
            throw new Error(
              'api.tmp.get 返回 Promise：请写 const { found, value } = await api.tmp.get(key)，不要在未 await 的返回值上直接取 .value。',
            )
          },
        })
      } catch {}
    }
    return p
  }
}

function makeApi(names, rootHelp) {
  const api = {}
  /*
 * Only build apis the host actually mounts. `names` is enumerated back from buildApi assembled
 * result (see apiNames.ts); old callers that do not pass it fall back to the full registry,
 * keeping standalone scripts / old tests compatible.
 */
  for (const full of names || API_NAMES) {
    // ui.dom goes through the special-case channel below: it passes a callback function that structured cloning cannot carry across.
    if (full === 'ui.dom') continue
    const segs = full.split('.')
    const rawFn = (...callArgs) => call(full, callArgs)
    const apiFn = full === 'tmp.get' ? guardTmpGet(rawFn) : rawFn
    if (segs.length === 1) {
      // Top-level apis without a dot (wait / ask / tiktok…): hang directly on api.
      api[full] = attachApiHelp(apiFn, full)
      continue
    }
    let cur = api
    for (let i = 0; i < segs.length - 1; i++) {
      // api.node itself is the callable facade: later node.get must hang back on this function; do not replace it with a new object.
      cur = cur[segs[i]] || (cur[segs[i]] = {})
    }
    attachGroupHelp(api[segs[0]], segs[0])
    cur[segs[segs.length - 1]] = attachApiHelp(apiFn, full)
  }
  // Root help: group overview. api.<group>.__help() and api.<group>.<api>.__help() both return synchronously.
  api.__help = () => rootHelp || API_HELP.root
  // Expose global files and process variables so await files.read(...) and await api.files.read(...) both work directly.
  if (api.files) {
    globalThis.files = api.files
  }
  if (api.process) {
    globalThis.process = api.process
  }
  // Alias: api.web.fetch points to api.fetch.
  if (api.fetch) {
    api.web = attachGroupHelp(api.web || {}, 'web')
    api.web.fetch = attachApiHelp((...callArgs) => api.fetch(...callArgs), 'web.fetch')
  }
  // Alias: api.design.componet is a tolerant alias pointing to api.design.component.
  if (api.design && api.design.component) {
    api.design.componet = api.design.component
  }
  // Do not create an empty shell when the ui group is not mounted: otherwise api.ui (and ui.dom) is another "discoverable but not callable" fake facade.
  if (api.ui) {
    attachGroupHelp(api.ui, 'ui')
    /**
 * api.ui.dom(fn): the host first opens a "session", and the callback receives a facade layer —
 * each of its methods returns to the host to operate on the document root element. Only
 * selector-level read/write and click are exposed, because DOM nodes themselves cannot cross
 * the Worker boundary either.
 */
    api.ui.dom = attachApiHelp(async (fn) => {
      if (typeof fn !== 'function') {
        throw new Error('api.ui.dom 需要传入一个回调函数：await api.ui.dom(async (root) => { ... })')
      }
      const session = await call('ui.dom.session', [])
      const op = (name, args) => call('ui.dom.op', [session, name, args])
      const facade = {
        exists: (sel) => op('exists', [sel]),
        count: (sel) => op('count', [sel]),
        query: (sel) => op('query', [sel]),
        text: (sel, i) => op('text', [sel, i]),
        // Unify the attr argument order to (sel, name, i?); before handing to the host, convert to domOp (sel, i, name).
        attr: (sel, name, i) => op('attr', [sel, i === undefined ? 0 : i, name]),
        html: (sel, i) => op('html', [sel, i]),
        rect: (sel, i) => op('rect', [sel, i]),
        click: (sel, i) => op('click', [sel, i]),
      }
      return await fn(facade)
    }, 'ui.dom')
  }
  api.log = (...args) => {
    const line = args
      .map((a) => {
        try {
          return typeof a === 'string' ? a : JSON.stringify(a)
        } catch {
          return String(a)
        }
      })
      .join(' ')
    call('log', [line]).catch(() => {})
  }

  return api
}

/**
 * Fallback error hints: when orchestration code names a retired group, attach "how to write it now"
 * directly after the error. Only matched by body on a real error; entries must point to apis that
 * currently exist — pointing to a missing name only misleads the model correction path (api.memory
 * is a real api and must never appear in this table).
 */
const DEPRECATED_HINTS = {
  docs: '没有 api.docs 这一组：读正文用 api.node.get(uuid) 的 data.teaching，写用 api.node.update(uuid, { data: { teaching } })。',
  description: 'api.description 已退役：改描述用 api.node.update(uuid, { data: { description } })。',
  review: '没有 api.review：复习安排写进 api.task.*，掌握状态与错法用 api.state.*。',
  retrieval: '没有 api.retrieval：联网检索请用 api.web.search。',
  note: '没有 api.note 这一组：笔记是节点——api.node.list({ kind: \'note\' }) 查 id，api.node.create / update 读写 content。',
  stats: 'api.stats 不存在：阅读事实用 api.reading.*，注意力用 api.attention.get。',
  mind: 'api.mind 不存在：知识结构用 api.node.list() / api.node.get(id)，记忆用 api.memory.*。',
  checkin: 'api.checkin 不存在：没有打卡数据这一组。',
  plot: 'api.plot 不存在：图像请写进教学文档（```plot 围栏），静态素材用 api.res.*。',
  methods: 'api.methods 不存在：方法调用请用 api.method.call(name, ...args)。',
}

async function run(body, timeoutMs, apiNames, rootHelp) {
  const started = Date.now()
  timerMs = timeoutMs
  armTimer()
  const api = makeApi(apiNames, rootHelp)
  try {
    /*
 * Compiled to the "async arrow + immediate invocation" shape:
 *
 *   ((api)=>{ ... })     → evaluates to a function → call it with api;
 *   ((api)=>{...})()     → already called → gives a Promise → await it directly.
 *
 * The outer async is the key: whether await works in the model function body is decided here
 * alone, regardless of whether it wrote async. Earlier, with a direct new Function(api, return (body)),
 * await availability depended on body own shape — the same await worked intermittently, and that
 * unpredictability is worse than an error. Now await is unconditionally available.
 */
    const evaluated = new Function('api', 'files', 'process', 'return (' + body + ')')()
    let raw
    let bodyError
    try {
      raw = typeof evaluated === 'function' ? await evaluated(api, api.files, api.process) : await evaluated
    } catch (err) {
      bodyError = err
    }
    // Keep the worker alive until outstanding host calls have returned. Otherwise a
    // mutation can finish after the model has already received a success receipt.
    await drainPendingCalls()
    if (bodyError) throw bodyError
    timerMs = 0
    clearTimeout(runTimer)
    runTimer = null
    /*
 * The result must survive structured cloning. Two types naturally do not; handled in two steps:
 * 1. **Node objects (__node facade)**: content is a getter (returns a Promise), methods are all
 *    functions, cloning explodes. Fold them into a plain data snapshot (uuid/kind/title/relations)
 *    when encountered in the return value — the receipt stays readable, and to reuse the node the
 *    model re-gets it by uuid.
 * 2. Other non-clonable values (functions, bare Promises): replaced with a readable note.
 */
    /*
 * Nested string folding threshold: see the same note in sandbox/fold.ts.
 * Below 6000 no folding; above it, keep only head and tail, and state clearly "not persisted" —
 * do not return an unfindable path.
 */
    const MAX_NESTED_STRING_CHARS = 6000
    const FOLD_HEAD_CHARS = 300
    const FOLD_TAIL_CHARS = 100
    const foldNodes = (v, seen, isRoot = true) => {
      if (!v || typeof v !== 'object') {
        if (typeof v === 'string' && !isRoot && v.length > MAX_NESTED_STRING_CHARS && !v.startsWith('data:image/')) {
          return (
            v.slice(0, FOLD_HEAD_CHARS) +
            '\n... [折叠: 字段内容共 ' + v.length + ' 字符；只保留前 ' + FOLD_HEAD_CHARS + ' / 后 ' + FOLD_TAIL_CHARS + '，未落盘。需要全文请分片读取或缩小查询] ...\n' +
            v.slice(-FOLD_TAIL_CHARS)
          )
        }
        return v
      }
      // The __node check goes before seen: node objects fold to a snapshot and return (terminal point), not entering the path, and must not block later reappearances.
      if (v.__node === true) {
        return { __node: true, uuid: v.uuid, kind: v.kind, title: v.title, relations: v.relations }
      }
      if (seen.has(v)) return '［循环引用］'
      seen.add(v)
      // seen records the "current path", not "everything seen": the same object twice is a repeat, not a cycle.
      if (Array.isArray(v)) {
        const out = v.map((x) => foldNodes(x, seen, false))
        seen.delete(v)
        return out
      }
      const out = {}
      for (const k of Object.keys(v)) out[k] = foldNodes(v[k], seen, false)
      seen.delete(v)
      return out
    }
    let value
    try {
      const folded = foldNodes(raw, new Set())
      structuredClone(folded)
      value = folded
    } catch {
      value = typeof raw === 'function' ? '[函数] ' + String(raw).slice(0, 200) : String(raw)
    }
    self.postMessage({ kind: 'done', ok: true, value, ms: Date.now() - started })
  } catch (err) {
    timerMs = 0
    clearTimeout(runTimer)
    runTimer = null
    const e = err || {}
    const stack = typeof e.stack === 'string' ? String(e.stack) : ''
    const where = stack ? stack.split('\n').slice(0, 3).join(' | ') : ''
    let message = e.message ? String(e.message) : String(err)
    for (const [key, hint] of Object.entries(DEPRECATED_HINTS)) {
      const reg = new RegExp(`\\bapi\\.${key}\\b`)
      if (reg.test(body) || message.includes(`'${key}'`) || message.includes(`"${key}"`)) {
        message += `\n［提示：${hint}］`
        break
      }
    }
    self.postMessage({ kind: 'done', ok: false, error: message + (where ? '［' + where + '］' : '') })
  }
}
