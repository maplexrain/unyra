/**
 * 这个文件负责什么：IPC 契约的**插件目录（{root}/plugins/）**通道组。
 *
 * 2026-12 起插件从单文件改成目录：
 *   plugins/{uuid}/
 *     manifest.json
 *     main.{js|jsx|ts|tsx}
 *     src/                     可选的模块目录（任意层级）
 *     unyra.d.ts               宿主 API 类型声明（可从设置页重建）
 *     cover.{png|jpg|jpeg|webp|svg}
 *     assets/
 *     data.jsonl
 *     kv.json                  键值小存储（pluginExtras 通道）
 *
 * 主进程只做目录扫描、源码递送（入口 + 它用得到的源码文件）、封面读取、
 * 启用清单、data.jsonl 与 kv.json 读写；插件代码在渲染层编译执行
 * （见 src/lib/plugins.ts）。
 */

/**
 * 插件可以声明的权限。它目前是**产品边界**而不是硬沙箱：插件仍与应用同渲染
 * 上下文（见 docs/plugins.md「权限」），但新 API 会按声明放行，未声明的调用
 * 当场抛错，至少让「插件偷偷用了什么」在 manifest 里可见。
 *
 * 这里是唯一真源：主进程的 manifest 白名单也用它，避免两边各写一份、新权限
 * 声明了却被主进程当未知项丢掉。
 */
export const PLUGIN_PERMISSIONS = [
  'network',
  'notifications',
  'openExternal',
  'files',
  'clipboard',
  'docs',
  'page',
  'speech',
] as const

export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number]

export interface PluginManifest {
  /** 给人看的名字；缺省用目录名（uuid） */
  name?: string
  version?: string
  description?: string
  author?: string
  /** 可选入口文件名；缺省自动找 main.tsx / main.ts / main.jsx / main.js */
  main?: string
  /**
   * 插件要求的宿主 API 大版本（如 "2"）。缺省按兼容处理；大于宿主当前版本时
   * 装载失败，提示用户升级应用，而不是跑到一半才发现 API 不存在。
   */
  apiVersion?: string
  /** 额外的运行时权限；未声明时相应 API 不可用（见 PluginPermission） */
  permissions?: PluginPermission[]
}

/** 插件目录里的一个插件目录。 */
export interface PluginEntry {
  /** 目录名，也是插件唯一标识（uuid） */
  id: string
  /** 绝对目录路径（设置页展示与「在文件管理器里打开」用） */
  dir: string
  /** manifest.json 的解析结果；文件缺失 / 坏掉时为空对象 */
  manifest: PluginManifest
  /** 展示名：manifest.name 或 uuid */
  name: string
  version?: string
  description?: string
  author?: string
  /** 入口文件名（相对插件目录）；没有可用入口时是 null */
  main: string | null
  /** manifest 声明的 API 大版本；缺省为空（按兼容处理） */
  apiVersion?: string
  /** manifest 声明的运行时权限（只保留已知项；旧条目可能没有这个字段） */
  permissions?: PluginPermission[]
  /** 封面 data URL（cover.*，读不到就没有） */
  cover?: string
  /** 入口文件的字节数 */
  bytes: number
  /** 入口文件的修改时间（毫秒时间戳） */
  mtime: number
  enabled: boolean
  /** 目录结构问题（缺入口、manifest 坏掉……）；有它时这一行不该被启用 */
  error?: string
}

/** 列出插件目录的结果。 */
export type PluginListResult =
  | { ok: true; dir: string; entries: PluginEntry[] }
  | { ok: false; error: string }

/** 插件源码里的一个文件（path 是相对插件目录的正斜杠路径）。 */
export interface PluginSourceFile {
  path: string
  content: string
}

/**
 * 读一个插件源码的结果。
 *
 * `content` 是入口文件，保留给老调用方；`files` 是入口 + 它 import 的模块
 * （含 .json 数据模块）。渲染层按相对路径解析 import，所以插件可以拆成
 * 多文件、多目录。
 */
export type PluginSourceResult =
  | { ok: true; content: string; files: PluginSourceFile[] }
  | { ok: false; error: string }

/** plugins/{uuid}/data.jsonl 的读取结果：一行一个 JSON 值。 */
export type PluginDataResult = { ok: true; values: unknown[] } | { ok: false; error: string }

/** 脚手架创建结果。 */
export type PluginCreateResult =
  | { ok: true; id: string; dir: string }
  | { ok: false; error: string }

/** 把内置的 unyra.d.ts 模板写到插件目录。 */
export type PluginWriteTypesResult =
  | { ok: true; path: string }
  | { ok: false; error: string }

/** 插件 package.json 里的一条 npm script。 */
export interface PluginScript {
  name: string
  command: string
}

/** 插件详情页需要的本机工具与 package.json 环境。 */
export interface PluginEnvironment {
  node: { available: boolean; version?: string; error?: string }
  npm: { available: boolean; version?: string; error?: string }
  /** 插件目录里是否已有 node_modules；没有就先显示「安装依赖」 */
  nodeModules: boolean
  packageJson: { exists: boolean; path: string; scripts: PluginScript[]; error?: string }
}

export type PluginEnvironmentResult = { ok: true; env: PluginEnvironment } | { ok: false; error: string }

/** 外部 .uxt 拖入后的安装结果；默认安装但不启用。 */
export type PluginInstallResult =
  | { ok: true; id: string; name: string; dir: string; enabled: false }
  | { ok: false; error: string }

/** 删除插件目录的结果。 */
export type PluginDeleteResult = { ok: true } | { ok: false; error: string }

/** 一键执行 npm script 的结果；output 已截断，供详情页展示。 */
export interface PluginScriptRunResult {
  ok: boolean
  code: number
  output: string
  error?: string
}

/** `unyra.WebView` 读到的 Cookie（只来自该插件自己的 persist:plugin-uuid 分区）。 */
export interface PluginWebViewCookie {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  session: boolean
  expirationDate?: number
  sameSite?: string
}

export type PluginWebViewCookiesResult =
  | { ok: true; cookies: PluginWebViewCookie[] }
  | { ok: false; error: string }

/* ---------- 插件 KV（plugins/{uuid}/kv.json） ---------- */

/** 读一个键；value 不做 JSON 之外的类型承诺（只可能是 JSON 可序列化的值） */
export type PluginKvGetResult = { ok: true; value?: unknown } | { ok: false; error: string }
export type PluginKvKeysResult = { ok: true; keys: string[] } | { ok: false; error: string }

/* ---------- 插件通用 HTTP（plugins:http） ---------- */

export type PluginHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'

export interface PluginHttpRequest {
  url: string
  method?: PluginHttpMethod
  /** 请求头；主进程会丢弃 hop-by-hop 头（host / content-length 等） */
  headers?: Record<string, string>
  /** 文本请求体；上限 1 MB */
  body?: string
  /** 超时毫秒，默认 20 秒，范围 1–60 秒 */
  timeoutMs?: number
}

export type PluginHttpResult =
  | { ok: true; status: number; finalUrl: string; body: string; truncated?: boolean }
  | { ok: false; error: string }

/* ---------- 插件文件（plugins/{uuid}/files/ 与用户选择的句柄） ---------- */

/** 插件私有文件目录里的一个条目；path 是相对 files/ 的正斜杠路径。 */
export interface PluginFileEntry {
  name: string
  path: string
  kind: 'file' | 'dir'
  size: number
  mtime: number
}

/** files.pick / files.save 的原生对话框参数。 */
export interface PluginFilePickerOptions {
  mode?: 'open' | 'save'
  title?: string
  /** 保存对话框里的默认文件名 */
  defaultName?: string
  multiple?: boolean
  filters?: Array<{ name: string; extensions: string[] }>
}

/** 用户通过系统对话框选中的一个文件；token 是主进程里的能力句柄，不是路径。 */
export interface PluginFileHandleInfo {
  token: string
  name: string
  mode: 'open' | 'save'
}

export type PluginFilesHomeResult =
  | { ok: true; root: string; maxBytes: number; fileMaxBytes: number }
  | { ok: false; error: string }

export type PluginFilesListResult =
  | { ok: true; entries: PluginFileEntry[] }
  | { ok: false; error: string }

export type PluginFilesTextResult = { ok: true; text: string } | { ok: false; error: string }

export type PluginFilesPickResult =
  | { ok: true; handles: PluginFileHandleInfo[] }
  | { ok: false; error: string }

export type PluginFileHandleStatResult =
  | { ok: true; name: string; mode: 'open' | 'save'; size: number; mtime: number }
  | { ok: false; error: string }
