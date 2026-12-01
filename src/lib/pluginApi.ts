/**
 * `import * as unyra from 'unyra'` 的公共契约。
 *
 * 插件入口是 main.js / jsx / ts / tsx，由宿主用 Sucrase 编译成 CJS 后执行；
 * 编译时把 `unyra` 这个模块 id 指向这里定义的 API 对象。插件能拿到的外部能力
 * 全部收在 `UnyraApi` 里：没有文件系统、没有窗口、没有其他插件的数据。
 *
 * 目前开放两个**注册类** API：
 * - registerSettingsPage：插件配置页，插件自己画 React UI；
 * - registerMediaSource：音视频来源，给「视频学习」页签提供流与字幕。
 *
 * 另外提供 `storage`（data.jsonl）、`theme`（应用主题令牌）、`asset()`（assets/ 只读地址）
 * 与 `fetch`、`log` 运行时能力，它们不是扩展点，不需要注册。
 */
import type { ComponentType, CSSProperties, RefAttributes } from 'react'
import type { PluginManifest, PluginWebViewCookie } from '../../shared/ipc'
import type { Transcript, VideoSource } from '../video/types'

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
  /** 页内 id；一个插件只有一页时省略 */
  id?: string
  title: string
  description?: string
  /** 真正渲染的 React 组件；插件可用 hooks、事件与自己的样式 */
  component: ComponentType
}

/** 注册后由宿主补齐 pluginId 的配置页记录。 */
export interface PluginSettingsPage extends PluginSettingsPageDef {
  pluginId: string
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

/** 插件私有数据：`plugins/{uuid}/data.jsonl`，一行一个 JSON 值。 */
export interface PluginStorage {
  read<T = unknown>(): Promise<T[]>
  /** 整份替换（等价于旧 data.replace） */
  write(values: unknown[]): Promise<void>
  append(value: unknown): Promise<void>
}

/** 旧名 `data` 的形状；运行时与 storage 是同一份数据。 */
export interface PluginDataStore extends PluginStorage {
  replace(values: unknown[]): Promise<void>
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

export type PluginFetchResult =
  | { ok: true; status: number; finalUrl: string; body: string }
  | { ok: false; error: string }

/**
 * 插件运行时 API。`fields` 只在音视频来源的 resolve 里按视频合并；
 * 配置页里它永远是空对象。
 */
export interface UnyraApi {
  /** manifest.json 的内容（只读） */
  readonly manifest: Readonly<PluginManifest>
  /** 视频创建时填写的字段（仅 resolve 时有值） */
  readonly fields: Readonly<Record<string, string | number | boolean>>
  /** 读写 data.jsonl：read / write / append */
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
  /** assets/ 下的只读地址：`unyra-plugin://{uuid}/assets/foo.png` */
  asset(path: string): string
  fetch(
    url: string,
    opts?: { headers?: Record<string, string> },
  ): Promise<PluginFetchResult>
  log(...args: unknown[]): void
  registerSettingsPage(page: PluginSettingsPageDef): void
  registerMediaSource(source: PluginMediaSourceDef): void
}

/** 管理器给一次插件编译提供的注册落点。 */
export interface PluginRegistrationHost {
  registerSettingsPage(pluginId: string, page: PluginSettingsPageDef): void
  registerMediaSource(pluginId: string, source: PluginMediaSourceDef): void
}
