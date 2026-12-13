/**
 * 这个文件负责什么：**沙箱里能调到的全部 api 的门面**。buildApi 把 SandboxOptions 上的宿主能力
 * 装配成一份 api：各能力组的实现按组拆在同目录 api/*.ts（learn / web / browser / host /
 * see / ui / files / process / pathList），这里只做三件事——
 * 1) 建临时变量仓库 tmp 并注册 tmp.*（tmp 实例随 buildApi 返回，注册留在这里）；
 * 2) 按拆分前的顺序调用各组的 install*（调用顺序即注册顺序）；
 * 3) 收尾的节点宇宙：registerV4NodeApi（**扁平值通道**：回执是纯 JSON，不包对象门面）
 *    与 api.help/__help。
 * 每个 api 都是调用时才读 opts，不持有快照。
 */
import { TmpVars, type TmpInfo } from '../../lib/tmpStore'
import { MAX_RESULT_CHARS } from './limits'
import { asRecord, asText } from './refs'
import { renderRootHelp } from './apiRegistry'
import { visibleGroupKeys } from './apiNames'
import { registerV4NodeApi } from './api/node'
import { wrapApi, imagesOf } from './wrap'
import type { SandboxCall, SandboxOptions } from './types'
import { installLearn } from './api/learn'
import { installAgent } from './api/agent'
import { installAgentAdmin } from './api/agentAdmin'
import { installWeb } from './api/web'
import { installBrowser } from './api/browser'
import { installHost } from './api/host'
import { installSee } from './api/see'
import { installUi } from './api/ui'
import { installRoleWork } from './api/roleWork'
import { installFiles } from './api/files'
import { installProcess } from './api/process'
import { installPathList } from './api/pathList'
import { installMcp } from './api/mcp'
import { installClassroom } from './api/classroom'
import { installDesign } from './api/design'
import { installFileSpec } from './api/fileSpec'

/** 把结果裁到上限：宁可给模型一段被截断的内容，也不要它被 413 顶回来 */
export function clip(text: string, limit = MAX_RESULT_CHARS): string {
  if (text.length <= limit) return text
  return (
    text.slice(0, limit) +
    '\n…（结果过长已截断：共 ' +
    text.length +
    ' 字符，单次上限 ' +
    limit +
    '；未落盘，请缩小查询或分片读取）'
  )
}

/* ---------- 沙箱 api ---------- */

interface BuiltApi {
  api: Record<string, unknown>
  tmp: TmpVars | null
}

export { imagesOf }

/**
 * 组装一次编排可用的 api。
 *
 * 全部按 path 寻址（见 SandboxOptions 的说明）：解析失败不抛异常，而是把「找不到 +
 * 候选清单」当成正常返回值交回去——模型读到就能自己改对，抛异常只会得到一句栈。
 */
export function buildApi(opts: SandboxOptions, log: SandboxCall[] = []): BuiltApi {
  const api: Record<string, unknown> = {}
  const tmpView = opts.tmp?.()
  const tmp = tmpView ? new TmpVars(tmpView) : null

  // 各能力组的实现拆在同目录 api/*.ts；下面调用顺序即注册顺序（与拆分前逐行一致）

  if (tmp) {
    // 局部别名：下面几个闭包里要的是「确定非空」的那一份
    const store = tmp
    wrapApi(api, 'tmp.set', (args) => {
      const a = asRecord(args[0])
      const key = asText(a.key)
      const ttl = typeof a.ttlMs === 'number' ? a.ttlMs : undefined
      store.set(key, a.value, ttl)
      return { ok: true, key, remainingMs: store.list().find((x) => x.key === key)?.remainingMs ?? null }
    }, log)
    wrapApi(api, 'tmp.get', (args) => {
      const key = asText(args[0])
      return { key, found: store.has(key), value: store.get(key) }
    }, log)
    wrapApi(api, 'tmp.has', (args) => ({ key: asText(args[0]), found: store.has(asText(args[0])) }), log)
    wrapApi(api, 'tmp.del', (args) => ({ key: asText(args[0]), deleted: store.del(asText(args[0])) }), log)
    wrapApi(api, 'tmp.list', (): { items: TmpInfo[] } => ({ items: store.list() }), log)
    wrapApi(api, 'tmp.clear', () => ({ removed: store.clear() }), log)
  }

  installAgent(api, opts, log)
  installAgentAdmin(api, opts, log)

  // 学习编排域：exam / memory / schedule / method / wf / code / workspace / compact / delivery
  installLearn(api, opts, log)
  // 网络域：fetch / web.fetch / web.search（批量 ≤5 + maxChars 的敏感口径在 api/web.ts）
  installWeb(api, opts, log)
  // 智能体浏览器页签域：browser.*
  installBrowser(api, opts, log)
  // 宿主交互域：userInfo / wait / ask / tiktok
  installHost(api, opts, log)
  // 视觉输入域：see
  installSee(api, opts, log)
  // 页面反馈域：ui.*（docRef / nodeRef 随组进了 api/ui.ts）
  installUi(api, opts, log)
  // role-work：role 的 work.* / chat.*，work 的 host.*
  installRoleWork(api, opts, log)
  // 真实文件系统域：files.*（路径映射与 chat.json 硬挡的敏感口径在 api/files.ts）
  installFiles(api, opts, log)

  // 顶层路径名册：api.pathlist()（应用相关路径清单，公共前缀折叠省 token）
  installPathList(api, opts, log)

  // 自描述 api.help()：与 api.__help() 同义（注册表渲染，避免这里再抄一份组清单）。
  // 只列本会话**真正开放**的组：没挂载或被 apiAllow 挡住的组都不出现在总览里。
  wrapApi(api, 'help', () => {
    return { ok: true, help: renderRootHelp(visibleGroupKeys(api, opts.apiAllow)) }
  }, log)

  // 受控进程域：process.*（不走 opts，直接问原生桥）
  installProcess(api, log)
  // MCP 客户端域：mcp.*（服务器配置由 opts.mcp() 现取，连接在主进程复用）
  installMcp(api, opts, log)
  // 课堂域：schema / verbs / components / animations / register* / check
  installClassroom(api, opts, log)
  // 文档设计域：component.list / component.get / component.register / component.update / component.delete
  installDesign(api, opts, log)
  // 文件内容生成说明库：fileSpec.list（清单）/ get（详细 schema）/ validate（写后自检，work 层）
  installFileSpec(api, opts, log)

  /*
   * 节点宇宙（api.node）：11 条扁平值通道（list / search / get / create / update / delete /
   * link / unlink / groupAdd / groupRemove / help）。全部落在 learn/v4 的算子上（见
   * sandbox/api/node 与 learn/v4/bridge 的宿主）。放最后：与其它组无依赖，位置只影响
   * 调用顺序记录。
   */
  registerV4NodeApi(api, opts.nodes, log)

  // 根 help：顶层函数与各组的总览。真沙箱由 sandboxRuntime 再挂一次（同步、不花宿主往返）。
  // 这里也按「实际开放」过滤，保持一致口径。
  ;(api as unknown as { __help: () => string }).__help = () => renderRootHelp(visibleGroupKeys(api, opts.apiAllow))

  return { api, tmp }
}
