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
import type { ComponentType, CSSProperties, ReactNode, RefAttributes } from 'react'
import type { ExternalComponentProps } from './externalModules/types'
import type { ClassroomComponentDef } from '../learn/classroom/registry'
import type {
  PluginFileEntry,
  PluginFilePickerOptions,
  PluginHttpRequest,
  PluginHttpResult,
  PluginManifest,
  PluginPermission,
  PluginWebViewCookie,
} from '../../shared/ipc'
import type { Transcript, VideoSource } from '../video/types'

/** 宿主当前暴露的 unyra API 大版本；与 manifest.apiVersion 比较。
 * 4：新增 page（页面上下文/装饰）、ui.surface（界面插槽）、speech（朗读）。 */
export const PLUGIN_API_VERSION = '4'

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

/** `ui.notify` 的 action：只有带 action 时才走应用内 toast（系统通知无法跨平台回传按钮）。 */
export interface PluginNotifyAction {
  label: string
  onClick: () => void
}

export interface PluginConfirmOptions {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
}

export interface PluginPromptOptions {
  title: string
  message?: string
  defaultValue?: string
  placeholder?: string
  password?: boolean
  confirmLabel?: string
  cancelLabel?: string
}

/** 插件日志级别；`log(...)` 本身等价 info。 */
export type PluginLogLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * 插件运行日志。除 DevTools 外还会进入宿主内存环形缓冲，
 * 在插件详情页「运行日志」里可见；不落盘。
 */
export interface PluginLogger {
  (...args: unknown[]): void
  debug(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

/** 插件 UI 通道：提示、系统通知、宿主确认框与打开浏览器。 */
export interface PluginUi {
  /** 应用内 toast；未挂载宿主时退回 console */
  toast(message: string, opts?: PluginToastOptions): void
  /** 系统通知；带 action 时退化为可点击的应用内 toast（跨平台一致） */
  notify(payload: { title: string; body?: string; action?: PluginNotifyAction }): Promise<{ ok: boolean; error?: string }>
  /** 宿主确认框；返回用户是否确认 */
  confirm(opts: PluginConfirmOptions | string): Promise<boolean>
  /** 宿主输入框；取消返回 null */
  prompt(opts: PluginPromptOptions | string): Promise<string | null>
  /** 用系统浏览器打开 http(s) / mailto；需要声明 openExternal */
  openExternal(url: string): Promise<void>
  /** 宿主界面插槽：工具条按钮、页签浮层、划词菜单项；需要声明 page */
  readonly surface: PluginSurface
}

/** 插件页面导航：打开自己的某个页面页签。 */
export interface PluginPages {
  /** 打开本插件的页面；不传 id 时打开第一页。返回是否找到了宿主入口 */
  open(id?: string): boolean
  /** 当前插件已注册的页面 id */
  list(): string[]
}

/** 插件私有 files/：相对路径，根目录外一律拒绝。 */
export interface PluginFiles {
  /** 返回 files/ 的绝对目录与配额（只用于展示；读写仍只接受相对路径） */
  home(): Promise<{ root: string; maxBytes: number; fileMaxBytes: number }>
  list(relPath?: string): Promise<PluginFileEntry[]>
  readText(relPath: string): Promise<string>
  writeText(relPath: string, text: string): Promise<void>
  mkdir(relPath: string): Promise<void>
  remove(relPath: string, opts?: { recursive?: boolean }): Promise<void>
  /** 打开系统对话框；返回用户选中的句柄，不返回任意路径读写能力 */
  pick(opts?: PluginFilePickerOptions): Promise<PluginFileHandle[]>
  /** pick({mode:'save'}) 的快捷方式；取消返回 null */
  save(opts?: Omit<PluginFilePickerOptions, 'mode' | 'multiple'>): Promise<PluginFileHandle | null>
}

export interface PluginFileHandle {
  readonly token: string
  readonly name: string
  readonly mode: 'open' | 'save'
  readText(): Promise<string>
  writeText(text: string): Promise<void>
  stat(): Promise<{ name: string; mode: 'open' | 'save'; size: number; mtime: number }>
  release(): Promise<void>
}

/** 当前文档的只读快照；content 是保存过的那一份，不含未保存草稿。 */
export interface PluginDocSnapshot {
  tabId: string
  nodeId: string
  title: string
  kind: string
  note?: string
  content: string
  dirty: boolean
  canInsert: boolean
}

export interface PluginDocs {
  /** 当前焦点格的文档；没有文档时 null */
  active(): PluginDocSnapshot | null
  /** 在文档末尾/开头插入文本；会先弹宿主确认，写入暂存区而不是直接落盘 */
  insert(text: string, opts?: { position?: 'start' | 'end' }): Promise<boolean>
}

/** 插件只读事件；返回取消订阅函数。 */
export interface PluginEvents {
  on(name: string, listener: (payload: unknown) => void): () => void
  readonly names: readonly string[]
}

/** 插件文档组件：在 ```component 围栏里用 <Tag>。 */
export interface PluginDocComponentDef {
  tag: string
  name: string
  description: string
  example?: string
  category?: 'callout' | 'layout' | 'formula' | 'timeline' | 'data' | 'quiz' | 'custom'
  slots?: Array<{ name: string; description: string; required?: boolean }>
  attrs?: Array<{ name: string; description: string; type?: string; default?: string }>
  markdown?: string[]
  math?: string[]
  component: (props: ExternalComponentProps) => ReactNode
}

/** 插件课堂视图：一个可在课堂 HTML 里用的 <ui-*> / <x-*> 组件。 */
export interface PluginClassroomViewDef {
  tag: string
  name: string
  description?: string
  category?: 'layout' | 'content' | 'interactive' | 'visual' | 'custom'
  defaultProps?: Record<string, string>
  example?: string
  component: NonNullable<ClassroomComponentDef['component']>
}

/** 插件课堂动作：时间轴 visual 动作的自定义 verb。 */
export interface PluginClassroomActionDef {
  verb: string
  name: string
  description?: string
  duration?: number
  run(target: HTMLElement, params?: Record<string, unknown>): void | Promise<void>
}

export interface PluginDesign {
  registerDocComponent(def: PluginDocComponentDef): () => void
}

export interface PluginClassroom {
  registerView(def: PluginClassroomViewDef): () => void
  registerAction(def: PluginClassroomActionDef): () => void
}

export interface PluginMedia {
  /** 顶层 registerMediaSource 的别名 */
  registerSource(source: PluginMediaSourceDef): void
  list(): Array<{ pluginId: string; id: string; name: string; kinds: PluginMediaSourceKind[]; provides: PluginMediaProvides[] }>
  /** 调来源自己的 onTest；来源没有提供测试时返回 ok:false */
  test(sourceId?: string): Promise<{ ok: boolean; message?: string }>
  /** 认领并解析一个输入；没有来源认领返回 null */
  resolve(input: string): Promise<VideoSource | null>
}

export interface PluginClipboard {
  /** 只写；读剪贴板不开放 */
  writeText(text: string): Promise<void>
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

/* ------------------------------------------------------------------ *
 * 泛化能力（v4）：页面上下文 / 页面装饰 / 界面插槽 / 朗读
 *
 * 这四组都不绑定某个插件：任何插件都能读「用户正在看的网页、划了哪段词」，
 * 都能往页面上加自己的标记，都能在宿主已有的工具条/浮层/划词菜单里占一格。
 * 需要 manifest.permissions 声明 page（前三组）与 speech（朗读）。
 * ------------------------------------------------------------------ */

/** 插件可以投放的宿主界面；现在只有网页页签，将来文档页/画布加值时形状不变 */
export type PluginSurfaceId = 'web'

export interface PluginPageInfo {
  tabId: string
  url: string
  title: string
}

/** 一次划词：text 是原样选中，term 是归一化词条（去首尾标点、压缩空白） */
export interface PluginPageSelection extends PluginPageInfo {
  text: string
  term: string
  /** 同一页里第几次出现（宿主在 guest 里数的，插件不用自己找） */
  occurrence: number
}

/** 标记卡片上的一枚按钮 */
export interface PluginMarkAction {
  id: string
  label: string
}

export interface PluginMarkCard {
  title?: string
  body?: string
  actions?: PluginMarkAction[]
}

/**
 * 一条页面标记。`term` 是锚点：宿主在正文里找这个词（第 occurrence 次出现）并包一层 span。
 * 找不到就整条不画，不会退化成浮层。
 */
export interface PluginMarkDef {
  term: string
  occurrence?: number
  /** 悬停卡片的正文（也可以只给 card.body） */
  body?: string
  card?: PluginMarkCard
}

export interface PluginMark extends PluginMarkDef {
  readonly id: string
}

export interface PluginPageMarks {
  /** 在当前网页页签上加一条；返回 id（同一插件内唯一）。没有打开的网页时抛错 */
  add(def: PluginMarkDef): string
  /** 改颜色/正文/卡片；term 改了会重画 */
  update(id: string, patch: Partial<PluginMarkDef>): void
  remove(id: string): void
  /** 当前页上本插件加的全部标记 */
  list(): PluginMark[]
  clear(): void
  /** 标记卡片上的按钮被点；返回取消订阅函数 */
  onAction(cb: (markId: string, actionId: string) => void): () => void
}

export interface PluginPage {
  /** 当前激活的网页页签；焦点不在网页上时 null */
  active(): PluginPageInfo | null
  /** 该页签上最近一次划词；没划过或不是同一页时 null */
  selection(): PluginPageSelection | null
  /** 页面装饰（只画在当前激活页签上） */
  readonly marks: PluginPageMarks
}

export interface PluginToolButtonDef {
  /** 同一插件内唯一 */
  id: string
  title: string
  /** 内联 SVG 字符串（16×16，用 currentColor） */
  icon?: string
  active?: boolean
  onClick?: () => void
}

export interface PluginToolButtonHandle {
  setActive(active: boolean): void
  dispose(): void
}

export interface PluginPanelDef {
  id: string
  /** 浮在页签右上角（默认）还是贴右边缘；trigger='hover' 时忽略 */
  placement?: 'top-right' | 'right'
  /**
   * 怎么出现：
   * - `click`（默认）：插件自己调 handle.open()，或工具条按钮的 onClick 打开；
   * - `hover`：鼠标经过**同 id 的工具条按钮**时贴着按钮弹出（像「注解统计」），
   *   离开按钮和卡片后自动收起。此时面板不再占用页签右上角。
   */
  trigger?: 'click' | 'hover'
  /** 面板宽度，默认 320 */
  width?: number
  openInitially?: boolean
  component: ComponentType
}

export interface PluginPanelHandle {
  open(): void
  close(): void
  toggle(): void
  isOpen(): boolean
  dispose(): void
}

/** 往划词菜单里加一项（内置四项之后顺延；数字键 1~4 仍归内置） */
export interface PluginSelectionActionDef {
  id: string
  title: string
  icon?: string
  /** 只在短词条时出现（≤40 字且不含句读），避免整段话也弹「加入单词本」 */
  shortOnly?: boolean
  onPick(sel: { text: string; term: string; occurrence: number }): void
}

export interface PluginSurface {
  /** 左侧竖工具条加一枚按钮；返回句柄用于切换选中态/撤销 */
  toolButton(def: PluginToolButtonDef): PluginToolButtonHandle
  /** 页签右上角开一块浮层；返回句柄用于开关 */
  panel(def: PluginPanelDef): PluginPanelHandle
  /** 划词菜单加一项；返回取消注册函数 */
  selectionAction(def: PluginSelectionActionDef): () => void
}

export interface PluginSpeechOptions {
  voiceId?: string
  /** 0.5 ~ 2.0 */
  rate?: number
  pitch?: number
  onStart?: () => void
  onEnd?: () => void
  onError?: (err: Error) => void
}

export interface PluginSpeechVoice {
  id: string
  name: string
  lang: string
}

export interface PluginSpeech {
  voices(): Promise<PluginSpeechVoice[]>
  /** 宿主统一排队：后念的会掐掉前一段 */
  speak(text: string, opts?: PluginSpeechOptions): Promise<void>
  stop(): void
  pause(): void
  resume(): void
  isSpeaking(): boolean
}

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
  /** 应用内提示、系统通知、确认框与打开浏览器 */
  readonly ui: PluginUi
  /** 宿主页面的上下文与装饰（网页页签的选中、标记）；需要声明 page */
  readonly page: PluginPage
  /** 宿主朗读管线；需要声明 speech */
  readonly speech: PluginSpeech
  /** 插件私有 files/ 目录与用户选择句柄；需要 manifest.permissions 声明 files */
  readonly files: PluginFiles
  /** 只写系统剪贴板；需要声明 clipboard */
  readonly clipboard: PluginClipboard
  /** 当前文档只读快照与插入；需要声明 docs */
  readonly docs: PluginDocs
  /** 宿主只读事件 */
  readonly events: PluginEvents
  /** 注册文档组件（运行时，不落 TSX 文件） */
  readonly design: PluginDesign
  /** 注册课堂视图和自定义动作 */
  readonly classroom: PluginClassroom
  /** 音视频来源的查询、测试与解析 */
  readonly media: PluginMedia
  /** 通用 HTTP 请求（方法、头、文本体）；需要 manifest.permissions 声明 network */
  readonly http: { request(req: PluginHttpRequest): Promise<PluginHttpResult> }
  /** assets/ 下的只读地址：`unyra-plugin://{uuid}/assets/foo.png` */
  asset(path: string): string
  /** @deprecated 只读 GET 的旧通道；需要方法/请求体时用 http.request */
  fetch(
    url: string,
    opts?: { headers?: Record<string, string> },
  ): Promise<PluginFetchResult>
  /** 运行日志：写 DevTools，同时进插件详情页的内存档 */
  log: PluginLogger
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
