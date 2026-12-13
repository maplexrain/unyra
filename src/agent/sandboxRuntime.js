/**
 * 沙箱的运行时代码，**纯 JavaScript**。
 *
 * 为什么单独放一个 .js：这段代码会以字符串形式被塞进 Blob 再交给 Worker，
 * 浏览器是按 JS 解析它的，任何 TypeScript 语法（类型标注、as、接口）都会让
 * Worker 一启动就抛 SyntaxError——而且报错位置指向别处，极难自查。
 * 单独成文件后，构建器会像编译其它 .js 一样检查它的语法，写错立刻发现。
 *
 * 通信：宿主 postMessage({ kind: 'run', body, timeoutMs }) 起跑；
 * Worker 需要 api 时回 { kind: 'call', id, name, args }，宿主回 { kind: 'reply', id, ok, value/message }；
 * 跑完发 { kind: 'done', ok, value/error }。
 */
const API_NAMES = __API_NAMES__
const API_HELP = __API_HELP__

/**
 * 只给编排能力：网络与定时器统统收走。
 * 与外界交互的唯一通道是 api——否则沙箱就成了绕开应用逻辑的后门。
 */
globalThis.fetch = undefined
globalThis.XMLHttpRequest = undefined
globalThis.WebSocket = undefined
globalThis.importScripts = undefined

let seq = 0
const pending = new Map()
/** 本次 run 的超时定时器；收到任何活动（回复 / 心跳）都续命（见 run 里的 armTimer） */
let runTimer = null

self.onmessage = (ev) => {
  const msg = ev.data || {}
  if (msg.kind === 'reply') {
    const slot = pending.get(msg.id)
    if (!slot) return
    pending.delete(msg.id)
    armTimer()
    if (msg.ok) slot.resolve(msg.value)
    else slot.reject(new Error(msg.message))
    return
  }
  if (msg.kind === 'heartbeat') {
    // 宿主在等一个 api 调用（ask 等用户、wait 在睡）时会持续发心跳：
    // 「合法的慢」不该被自家的超时杀掉；超时只管「真的没进展」
    armTimer()
    return
  }
  if (msg.kind !== 'run') return
  run(msg.body, msg.timeoutMs, msg.apiNames, msg.rootHelp)
}

function armTimer() {
  if (runTimer) clearTimeout(runTimer)
  // 只在已经在跑时续命；armTimer 被复用为「重设」而不是「新建」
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
 * 参数回传也要折：toWire 只覆盖节点门面自己方法的参数，普通 api 调用的 args 没人管——
 * 模型把节点对象、没 await 的 Promise（n.content 是 getter）或函数塞进参数，结构化克隆
 * 就在 postMessage 上炸，整批调用报废且报错指不到位置。这里深折一遍：
 * - 节点对象 → 只带 uuid（按身份传，与 toWire 的 connect 语义一致）；
 * - Promise / 函数 → 人话占位（调用照常发出，由各 api 自己的校验给「缺字段」的回执）。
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
  return new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    let wire
    try {
      wire = { kind: 'call', id, name, args: foldArg(args, new Set()) }
      self.postMessage(wire)
    } catch (err) {
      // 仍有漏网的不可克隆值：与其甩一句 DataCloneError，不如点名是哪条调用、该怎么改
      reject(new Error('参数里有发不出去的值（' + (err && err.message ? err.message : '不可克隆') + '）：调用 ' + name + ' 的参数里出现了函数 / Promise / 节点对象。节点只传 uuid 字符串；Promise 先 await；要传内容就取它的纯数据字段。'))
      return
    }
  })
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
 * tmp.get 在 Worker 侧一定是 Promise。模型常见的错法是：
 *   const t = api.tmp.get('x'); t.value
 * 这时 t.value 是 undefined，后面才炸成「Cannot read properties of undefined」。
 * 在 Promise 上挂一个 getter，让错误在第一现场就说明「先 await」。
 * await 取到的是普通回执对象，不受影响。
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
   * 只建宿主实际挂载的 api。`names` 由 buildApi 装配结果反向枚举（见 apiNames.ts）；
   * 老调用方不传时退回全量注册表，保持独立脚本 / 旧测试兼容。
   */
  for (const full of names || API_NAMES) {
    // ui.dom 走下面那条特判通道：它要传回调函数，结构化克隆带不过去
    if (full === 'ui.dom') continue
    const segs = full.split('.')
    const rawFn = (...callArgs) => call(full, callArgs)
    const apiFn = full === 'tmp.get' ? guardTmpGet(rawFn) : rawFn
    if (segs.length === 1) {
      // 不带点的顶层 api（wait / ask / tiktok…）：直接挂在 api 上
      api[full] = attachApiHelp(apiFn, full)
      continue
    }
    let cur = api
    for (let i = 0; i < segs.length - 1; i++) {
      // api.node 本身就是可调用门面：后面的 node.get 要挂回这个函数，不能把它换成新对象
      cur = cur[segs[i]] || (cur[segs[i]] = {})
    }
    attachGroupHelp(api[segs[0]], segs[0])
    cur[segs[segs.length - 1]] = attachApiHelp(apiFn, full)
  }
  // 根 help：组总览。api.<组>.__help() 与 api.<组>.<api>.__help() 都是同步返回的
  api.__help = () => rootHelp || API_HELP.root
  // 暴露全局 files 与 process 变量，使得 await files.read(...) 与 await api.files.read(...) 均可直接调用
  if (api.files) {
    globalThis.files = api.files
  }
  if (api.process) {
    globalThis.process = api.process
  }
  // 别名：api.web.fetch 指向 api.fetch
  if (api.fetch) {
    api.web = attachGroupHelp(api.web || {}, 'web')
    api.web.fetch = attachApiHelp((...callArgs) => api.fetch(...callArgs), 'web.fetch')
  }
  // 别名：api.design.componet 容错别名指向 api.design.component
  if (api.design && api.design.component) {
    api.design.componet = api.design.component
  }
  // ui 组没挂载时不要造空壳：否则 api.ui（以及 ui.dom）又是一个「可发现不可调用」的假门面
  if (api.ui) {
    attachGroupHelp(api.ui, 'ui')
    /**
     * api.ui.dom(fn)：宿主先建一个「会话」，回调拿到的是一层**门面**（facade）——
     * 它的每个方法都回到宿主去操作文档区根元素。只暴露选择器级别的读写与点击，
     * 因为 DOM 节点本身同样无法穿过 Worker 边界。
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
        // attr 的参数序统一成 (sel, name, i?)，传给宿主前换成 domOp 的 (sel, i, name)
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
 * 报错兜底提示：编排代码里出现了**已退役的组名**时，把「现在该怎么写」直接附在报错后面。
 * 只在真报错时按 body 命中；条目必须指向**当前真实存在**的 api——指向不存在的名字
 * 只会把模型的纠错路径也带偏（api.memory 是正式 api，绝不能出现在这张表里）。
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
     * 编译成「async 箭头 + 立即执行」的形状：
     *
     *   ((api)=>{ ... })     → 求值得到函数 → 带着 api 调它；
     *   ((api)=>{...})()     → 自己调过了 → 得到 Promise → 直接等它。
     *
     * 外面这层 async 是关键：model 写的函数体里能不能用 await，**只由这里决定**，
     * 跟它自己写没写 async 无关。早先直接 new Function('api', 'return (' + body + ')')
     * 时，await 能不能用取决于 body 自身的形状——同一句 await 时通时不通，
     * 那种不可预测比报错更糟。现在 await 无条件可用。
     */
    const evaluated = new Function('api', 'files', 'process', 'return (' + body + ')')()
    const raw = typeof evaluated === 'function' ? await evaluated(api, api.files, api.process) : await evaluated
    timerMs = 0
    clearTimeout(runTimer)
    runTimer = null
    /*
     * 结果要能过结构化克隆。两类东西天然过不去，分两步处理：
     * 1. **节点对象（__node 门面）**：content 是 getter（吐 Promise）、方法都是函数，
     *    克隆必炸。返回值里遇到就折成一份纯数据快照（uuid/kind/title/relations）——
     *    回执照样可读，模型要再用这个节点就按 uuid 重新 get。
     * 2. 其余不可克隆的（函数、裸 Promise）：换成一句可读的说明。
     */
    /*
     * 嵌套字符串折叠阈值：见 sandbox/fold.ts 同一份说明。
     * 6000 以下不折；超过时只留首尾，并明确写「未落盘」——不回一条查不到的路径。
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
      // __node 判定放在 seen 之前：节点对象折成快照就返回（终结点），不进路径也不该挡后面再次出现
      if (v.__node === true) {
        return { __node: true, uuid: v.uuid, kind: v.kind, title: v.title, relations: v.relations }
      }
      if (seen.has(v)) return '［循环引用］'
      seen.add(v)
      // seen 记的是「当前路径」而不是「见过的全部」：同一对象出现两次是重复，不是循环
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
