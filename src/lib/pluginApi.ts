/**
 * `import * as unyra from 'unyra'` 的公共契约。
 *
 * 插件入口是 main.js / jsx / ts / tsx，由宿主用 Sucrase 编译成 CJS 后执行；
 * 编译时把 `unyra` 这个模块 id 指向这里定义的 API 对象。插件能拿到的外部能力
 * 全部收在 `UnyraApi` 里：没有文件系统、没有窗口、没有其他插件的数据。
 *
 * 注册类 API：
 * - registerPage / registerSettingsPage：插件页面（可多页，旧名保留）；
 * - registerMediaSource：音视频来源，给「视频学习」页签提供流与字幕；
 * - commands.register：插件命令，出现在顶栏插件菜单里。
 *
 * 运行时能力：`storage`（data.jsonl + kv）、`theme`、`asset()`、`http.request`、
 * `fetch`（旧只读 GET）、`ui`（toast / 通知 / 打开浏览器）、`pages.open`、
 * `log` 与 `onDispose`。权限声明见 manifest.permissions。
 */
import type { ComponentType, CSSProperties, RefAttributes } from 'react'
import type {
  PluginHttpRequest,
  PluginHttpResult,
  PluginManifest,
  PluginPermission,
  PluginWebViewCookie,
} from '../../shared/ipc'
import type { Transcript, VideoSource } from '../video/types'

/** 宿主当前暴露的 unyra API 大版本；与 manifest.apiVersion 比较。 */
export const PLUGIN_API_VERSION = '2'

export type { PluginHttpRequest, PluginHttpResult, PluginPermission }

export type PluginSettingType = 'text' | 'password' | 'number' | 'select' | 'boolean' | 'textarea' | 'static'

/** 音视频来源创建时逐条填写的字段（如画质、课程密码）。 */
export interface PluginSettingField {
  key: string
  type: PluginSettingType
  label: string
  placeholder?: string
  help?: string
  default?: string | number | boolean
  options?: Array<{ value: string; label: string }>
  required?: boolean
}

/** 插件配置页：插件自己提供一个 React 组件，宿主只负责开页签与给容器。 */
export interface PluginSettingsPageDef {
  /** 页内 id；同一插件不能重复，省略时补成 'settings' */
  id?: string
  title: string
  description?: string
  /** 真正渲染的 React 组件；插件可用 hooks、事件与自己的样式 */
  component: ComponentType
}

/** 注册后由宿主补齐 pluginId 的配置页记录。 */
export interface PluginSettingsPage extends PluginSettingsPageDef {
  pluginId: string
  /** 注册后一定有 id（省略时补成 'settings'） */
  id: string
}

export type PluginMediaSourceKind = 'video' | 'audio'
export type PluginMediaProvides = 'stream' | 'transcript'

/** `unyra.registerMediaSource({...})` 的入参。 */
export interface PluginMediaSourceDef {
  /** 来源 id；插件只有一路来源时可省略 */
  id?: string
  name?: string
  /** 默认 ['video'] */
  kinds?: PluginMediaSourceKind[]
  /** 默认 ['stream'] */
  provides?: PluginMediaProvides[]
  /** 创建视频时逐条填写的字段 */
  createFields?: PluginSettingField[]
  /** 认领输入；不认识的返回 null */
  match(input: string): { input: string } | null
  /** 解析流与字幕；失败抛 Error，原话直达界面 */
  resolve(ctx: UnyraApi, matched: { input: string }): Promise<VideoSource>
  /** 只取转录（合集批量导出用）；省略时宿主用 resolve 后挑 transcript */
  resolveTranscript?(ctx: UnyraApi, matched: { input: string }): Promise<Transcript>
  /** 可选：插件自己的连接测试，宿主不强制调用 */
  onTest?(ctx: UnyraApi): Promise<{ ok: boolean; message?: string }>
}

/** 注册后由宿主补齐 pluginId 的来源记录。 */
export interface PluginMediaSource extends PluginMediaSourceDef {
  pluginId: string
  pluginName: string
  id: string
  version?: string
  kinds: PluginMediaSourceKind[]
  provides: PluginMediaProvides[]
}

/** 插件私有数据：`plugins/{uuid}/data.jsonl`，一行一个 JSON 值；kv 是键值小存储。 */
export interface PluginStorage {
  read<T = unknown>(): Promise<T[]>
  /** 整份替换（等价于旧 data.replace） */
  write(values: unknown[]): Promise<void>
  append(value: unknown): Promise<void>
  readonly kv: PluginKvStore
}

/** 旧名 `data` 的形状；运行时与 storage 是同一份数据。 */
export interface PluginDataStore extends PluginStorage {
  replace(values: unknown[]): Promise<void>
}

/**
 * 键值存储：`plugins/{uuid}/kv.json`，适合配置、游标、缓存索引这类小对象。
 * 值必须能 JSON 序列化；整份文件上限 2 MB，超了写入失败。
 */
export interface PluginKvStore {
  get<T = unknown>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  keys(): Promise<string[]>
}

/** `commands.register({...})` 的入参；run 可以返回 Promise，异常会回到调用方。 */
export interface PluginCommandDef {
  id: string
  title: string
  description?: string
  run(): void | Promise<void>
}

/** 注册后由宿主补齐插件信息的命令记录。 */
export interface PluginCommand extends PluginCommandDef {
  pluginId: string
  pluginName: string
}

/** `ui.toast` 的可选动作；点击后关闭气泡并执行回调。 */
export interface PluginToastOptions {
  action?: { label: string; onClick: () => void }
}

/** 插件 UI 通道：只有提示、系统通知与打开浏览器，没有窗口控制。 */
export interface PluginUi {
  /** 应用内 toast；未挂载宿主时退回 console */
  toast(message: string, opts?: PluginToastOptions): void
  /** 系统通知；需要 manifest.permissions 声明 notifications */
  notify(payload: { title: string; body?: string }): Promise<{ ok: boolean; error?: string }>
  /** 用系统浏览器打开 http(s) / mailto；需要声明 openExternal */
  openExternal(url: string): Promise<void>
}

/** 插件页面导航：打开自己的某个页面页签。 */
export interface PluginPages {
  /** 打开本插件的页面；不传 id 时打开第一页。返回是否找到了宿主入口 */
  open(id?: string): boolean
  /** 当前插件已注册的页面 id */
  list(): string[]
}

export interface PluginThemeColors {
  canvas: string
  canvasDeep: string
  card: string
  sunken: string
  inset: string
  elevated: string
  code: string
  text: string
  textStrong: string
  textSoft: string
  textFaint: string
  border: string
  borderStrong: string
  accent: string
  accentStrong: string
  success: string
  successStrong: string
  successText: string
  warning: string
  warningStrong: string
  danger: string
  mask: string
  scroll: string
  quoteText: string
  mark: string
}

/**
 * 应用主题的只读视图。颜色 / 字体是 CSS 变量引用（`var(--color-*)`），
 * 插件 inline style 直接使用时切主题实时生效；`subscribe` 给需要 JS 分支的 UI。
 */
export interface PluginTheme {
  readonly colors: Readonly<PluginThemeColors>
  readonly fonts: Readonly<{ sans: string; mono: string }>
  readonly radius: Readonly<{ sm: string; md: string; lg: string }>
  readonly mode: string
  isDark(): boolean
  cssVar(name: string, fallback?: string): string
  subscribe(listener: () => void): () => void
}

/** `unyra.WebView` 的 ref：只暴露跳转与读取 Cookie 两件事。 */
export interface PluginWebViewHandle {
  /** 跳到指定 http(s) 地址；非法地址会抛错 */
  navigate(url: string): void
  /** 读当前 webview 所在分区、指定 URL 的 Cookie；不传 URL 则读全部分区 Cookie */
  getCookies(url?: string): Promise<PluginWebViewCookie[]>
}

/** `unyra.WebView` 的 props；分区由宿主按插件 uuid 固定，不能由插件指定。 */
export interface PluginWebViewProps {
  src?: string
  title?: string
  className?: string
  style?: CSSProperties
}

export type PluginWebViewComponent = ComponentType<PluginWebViewProps & RefAttributes<PluginWebViewHandle>>

export type PluginFetchResult = PluginHttpResult

/**
 * 插件运行时 API。`fields` 只在音视频来源的 resolve 里按视频合并；
 * 配置页里它永远是空对象。
 */
export interface UnyraApi {
  /** 宿主当前 unyra API 版本（如 "2"） */
  readonly apiVersion: string
  /** 应用版本号，如 "1.2.3"；用于插件提示与兼容判断 */
  readonly appVersion: string
  /** 当前界面语言（zh / en） */
  readonly locale: string
  /** 宿主平台（win32 / darwin / linux；非 Electron 环境为 web） */
  readonly platform: string
  /** manifest.json 的内容（只读） */
  readonly manifest: Readonly<PluginManifest>
  /** 视频创建时填写的字段（仅 resolve 时有值） */
  readonly fields: Readonly<Record<string, string | number | boolean>>
  /** 读写 data.jsonl：read / write / append；另有 storage.kv */
  readonly storage: PluginStorage
  /** @deprecated 旧名；运行时与 storage 等价（read / append / replace） */
  readonly data: PluginDataStore
  /** 应用主题令牌（颜色是 CSS 变量引用） */
  readonly theme: PluginTheme
  /**
   * 插件专属网页窗口。固定使用 `persist:plugin-{插件 uuid}` 分区；
   * 当前只提供 navigate / getCookies，无任意分区或任意 session 入口。
   */
  readonly WebView: PluginWebViewComponent
  /** 插件页面导航与已注册页面查询 */
  readonly pages: PluginPages
  /** 插件命令：注册与执行 */
  readonly commands: {
    register(command: PluginCommandDef): void
    execute(id: string): Promise<void>
    list(): Array<{ id: string; title: string; description?: string }>
  }
  /** 应用内提示、系统通知与打开浏览器 */
  readonly ui: PluginUi
  /** 通用 HTTP 请求（方法、头、文本体）；需要 manifest.permissions 声明 network */
  readonly http: { request(req: PluginHttpRequest): Promise<PluginHttpResult> }
  /** assets/ 下的只读地址：`unyra-plugin://{uuid}/assets/foo.png` */
  asset(path: string): string
  /** @deprecated 只读 GET 的旧通道；需要方法/请求体时用 http.request */
  fetch(
    url: string,
    opts?: { headers?: Record<string, string> },
  ): Promise<PluginFetchResult>
  log(...args: unknown[]): void
  /** 注册插件页面；可多次调用，不同页面必须用不同 id。返回取消注册函数。 */
  registerPage(page: PluginSettingsPageDef): () => void
  /** @deprecated 旧名，等价于 registerPage；现在也支持多页。 */
  registerSettingsPage(page: PluginSettingsPageDef): void
  registerMediaSource(source: PluginMediaSourceDef): void
  /** 卸载 / 重新加载时执行清理；返回取消注册函数 */
  onDispose(fn: () => void): () => void
}

/** 管理器给一次插件编译提供的注册落点。 */
export interface PluginRegistrationHost {
  registerPage(pluginId: string, page: PluginSettingsPageDef): void
  unregisterPage?(pluginId: string, pageId: string): void
  registerSettingsPage(pluginId: string, page: PluginSettingsPageDef): void
  registerMediaSource(pluginId: string, source: PluginMediaSourceDef): void
  registerCommand(pluginId: string, command: PluginCommandDef): void
  unregisterCommand?(pluginId: string, commandId: string): void
  onDispose(pluginId: string, fn: () => void): void
  removeDisposer?(pluginId: string, fn: () => void): void
}
