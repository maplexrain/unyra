/**
 * 统一插件管理器。
 *
 * 2026-12 起插件是 `{数据根}/plugins/{uuid}/` 下的一个目录，入口是
 * main.{js|jsx|ts|tsx}。宿主用 Sucrase 把它编译成 CJS，再把 `unyra` 模块
 * 注入到 `import * as unyra from 'unyra'`：插件能做的全部事情都在
 * lib/pluginApi 的 `UnyraApi` 里。
 *
 * 启用状态在数据目录（`{root}/plugins/enabled.json`），跟着数据目录走。
 * 插件默认关：本地插件与应用同权，得由用户点一次。
 *
 * 插件入口的副作用就是注册：
 *   unyra.registerPage({ id, title, component })      可多页
 *   unyra.registerMediaSource({ kinds, provides, ... }) 最多一个
 *   unyra.commands.register({ id, title, run })       可多条
 * 注册结果挂在插件记录上，由设置页、顶栏菜单与视频页签按需取用；卸载 /
 * 重新加载会先执行插件登记的 onDispose，避免定时器、订阅与 WebView 泄漏。
 */
import * as React from 'react'
import * as JSXRuntime from 'react/jsx-runtime'
import * as JSXDevRuntime from 'react/jsx-dev-runtime'
import { t, getLocale } from '../i18n'
import { createPluginLogger } from './pluginLogs'
import type {
  PluginDeleteResult,
  PluginInstallResult,
  PluginManifest,
  PluginEntry,
  PluginEnvironmentResult,
  PluginPermission,
  PluginScriptRunResult,
} from '../../shared/ipc'
import type {
  PluginCommand,
  PluginMediaSource,
  PluginMediaProvides,
  PluginMediaSourceKind,
  PluginRegistrationHost,
  PluginSettingField,
  PluginSettingType,
  PluginSettingsPage,
  UnyraApi,
} from './pluginApi'
import { PLUGIN_API_VERSION } from './pluginApi'
import { native } from './native'
import { createPluginExtrasApi, clearPluginContentRegistrations } from './pluginApiExtras'
import { createPluginWebApi } from './pluginWebApi'
import { clearPluginPageState, emitPageReady } from './pluginPage'
import { clearPluginSurfaces } from './pluginSurface'
import { emitPluginEvent } from './pluginEvents'
import { pluginTheme } from './pluginTheme'
import { createPluginWebView } from './pluginWebView'
import { runPluginModules } from './pluginModules'
import { openPluginPage, pluginToast, pluginConfirm, pluginPrompt } from './pluginHost'

export type {
  PluginCommand,
  PluginCommandDef,
  PluginDataStore,
  PluginKvStore,
  PluginMediaSource,
  PluginSettingField,
  PluginSettingsPage,
  PluginStorage,
  PluginTheme,
  PluginThemeColors,
  PluginWebViewComponent,
  PluginWebViewHandle,
  PluginWebViewProps,
  UnyraApi,
} from './pluginApi'

/** 插件状态行：磁盘条目 + 本次运行是否装载成功。 */
export interface PluginStatus extends PluginEntry {
  /** 本次运行里真的编译登记进来了 */
  active: boolean
  /** 插件注册的第一页；保留给旧调用方，等价于 pages[0] */
  page?: PluginSettingsPage
  /** 插件注册的全部页面 */
  pages?: PluginSettingsPage[]
  /** 插件注册的命令（顶栏插件菜单用） */
  commands?: PluginCommand[]
  /** 插件注册的音视频来源（没有就是 undefined） */
  media?: PluginMediaSource
  /** 设置页里的一行摘要 */
  summary: string[]
}

interface LoadedPlugin {
  id: string
  entry: PluginEntry
  api: UnyraApi
  page?: PluginSettingsPage
  pages: PluginSettingsPage[]
  commands: PluginCommand[]
  media?: PluginMediaSource
  disposers: Array<() => void>
}

const registry = new Map<string, LoadedPlugin>()
let statuses: PluginStatus[] = []
let listError = ''
let pluginsDirPath = ''
let loaded = false
let revision = 0
const listeners = new Set<() => void>()
const compileErrors = new Map<string, string>()

function emit(): void {
  revision += 1
  for (const listener of listeners) {
    try {
      listener()
    } catch (err) {
      console.warn('[plugins] listener failed:', err)
    }
  }
}

export function subscribePlugins(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function pluginRevision(): number {
  return revision
}

export const pluginStatuses = (): PluginStatus[] => statuses
export const pluginListError = (): string => listError
export const pluginDir = (): string => pluginsDirPath

/** 已启用的插件（顶栏悬停列表与配置页入口都按这个口径） */
export function enabledPlugins(): PluginStatus[] {
  return statuses.filter((p) => p.enabled)
}

export function pluginById(id: string): PluginStatus | undefined {
  return statuses.find((p) => p.id === id)
}

export function pluginPageOf(pluginId: string, pageId?: string): PluginSettingsPage | undefined {
  const loaded = registry.get(pluginId)
  if (!loaded) return undefined
  if (!pageId) return loaded.pages[0]
  return loaded.pages.find((page) => page.id === pageId)
}

export function pluginPageTitle(pluginId: string, pageId?: string): string {
  const page = pluginPageOf(pluginId, pageId)
  if (page) return page.title
  const plugin = pluginById(pluginId)
  return plugin?.name ?? t('插件配置')
}

/** 所有已装载插件注册的命令；顶栏插件菜单按这个口径渲染。 */
export function pluginCommands(): PluginCommand[] {
  return [...registry.values()].flatMap((loaded) => loaded.commands)
}

/**
 * 执行一条插件命令。命令抛错不吞：返回错误原话，由调用方 toast / 记录。
 * 成功返回 null。
 */
export async function runPluginCommand(pluginId: string, commandId: string): Promise<string | null> {
  const loaded = registry.get(pluginId)
  const command = loaded?.commands.find((item) => item.id === commandId)
  if (!command) return t('插件命令不存在：{0}', commandId)
  try {
    await command.run()
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

/** 视频来源插件：所有登记了 registerMediaSource 的已装载插件 */
export function pluginMediaSources(): PluginMediaSource[] {
  return [...registry.values()].flatMap((p) => (p.media ? [p.media] : []))
}

/** 给某个插件取运行时 API；音视频 resolve 可带本次视频字段。 */
export function pluginApiOf(pluginId: string, fields?: Record<string, string | number | boolean>): UnyraApi {
  const loadedPlugin = registry.get(pluginId)
  if (!loadedPlugin) throw new Error(t('插件「{0}」没有装载上下文（检查插件是否启用）', pluginId))
  if (!fields || !Object.keys(fields).length) return loadedPlugin.api
  return makePluginApi(loadedPlugin.entry, loadedPlugin.api, fields)
}

/* ---------- 编译 ---------- */

/** 只给插件入口的白名单 require；未知依赖直接报错。 */
function pluginRequire(id: string, api: UnyraApi): unknown {
  if (id === 'unyra') return api
  if (id === 'react') return React
  if (id === 'react/jsx-runtime') return JSXRuntime
  if (id === 'react/jsx-dev-runtime') return JSXDevRuntime
  throw new Error(t('插件不支持依赖「{0}」（只允许 unyra / react / react/jsx-runtime）', id))
}

const SETTING_TYPES: PluginSettingType[] = ['text', 'password', 'number', 'select', 'boolean', 'textarea', 'static']

function normalizeSettings(raw: unknown, fieldName: string): PluginSettingField[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error(t('插件的 {0} 必须是数组', fieldName))
  const out: PluginSettingField[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new Error(t('{0} 里的每一项都必须是对象', fieldName))
    const f = item as Record<string, unknown>
    const key = typeof f.key === 'string' ? f.key.trim() : ''
    const type = typeof f.type === 'string' ? (f.type as PluginSettingType) : null
    const label = typeof f.label === 'string' ? f.label : ''
    if (!key) throw new Error(t('{0} 字段缺少 key', fieldName))
    if (seen.has(key)) throw new Error(t('{0} 字段 key 重复：{1}', fieldName, key))
    if (!type || !SETTING_TYPES.includes(type)) throw new Error(t('{0} 字段「{1}」的 type 不认识', fieldName, key))
    if (!label) throw new Error(t('{0} 字段「{1}」缺少 label', fieldName, key))
    seen.add(key)
    const field: PluginSettingField = { key, type, label }
    if (typeof f.placeholder === 'string') field.placeholder = f.placeholder
    if (typeof f.help === 'string') field.help = f.help
    if (typeof f.default === 'string' || typeof f.default === 'number' || typeof f.default === 'boolean') {
      field.default = f.default
    }
    if (f.required === true) field.required = true
    if (type === 'select') {
      if (!Array.isArray(f.options) || !f.options.length) {
        throw new Error(t('{0} 字段「{1}」是 select，必须给 options', fieldName, key))
      }
      field.options = f.options
        .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
        .map((o) => ({ value: String(o.value ?? ''), label: String(o.label ?? o.value ?? '') }))
    }
    out.push(field)
  }
  return out
}

function pageOf(raw: unknown, pluginId: string): PluginSettingsPage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(t('registerPage 需要一个对象'))
  const o = raw as Record<string, unknown>
  const title = typeof o.title === 'string' ? o.title.trim() : ''
  if (!title) throw new Error(t('插件页面缺少 title'))
  if (typeof o.component !== 'function') {
    throw new Error(t('插件页面必须提供 component React 组件（可以用 JSX 写）'))
  }
  return {
    pluginId,
    id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : 'settings',
    title,
    ...(typeof o.description === 'string' && o.description.trim() ? { description: o.description.trim() } : {}),
    component: o.component as PluginSettingsPage['component'],
  }
}

function commandOf(raw: unknown, pluginId: string, pluginName: string): PluginCommand {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(t('commands.register 需要一个对象'))
  const o = raw as Record<string, unknown>
  const id = typeof o.id === 'string' ? o.id.trim() : ''
  const title = typeof o.title === 'string' ? o.title.trim() : ''
  if (!id) throw new Error(t('插件命令缺少 id'))
  if (!title) throw new Error(t('插件命令「{0}」缺少 title', id))
  if (typeof o.run !== 'function') throw new Error(t('插件命令「{0}」缺少 run() 函数', id))
  return {
    pluginId,
    pluginName,
    id,
    title,
    ...(typeof o.description === 'string' && o.description.trim() ? { description: o.description.trim() } : {}),
    run: o.run as PluginCommand['run'],
  }
}

const KINDS: PluginMediaSourceKind[] = ['video', 'audio']
const PROVIDES: PluginMediaProvides[] = ['stream', 'transcript']

function mediaSourceOf(raw: unknown, pluginId: string, pluginName: string, version?: string): PluginMediaSource {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(t('registerMediaSource 需要一个对象'))
  const o = raw as Record<string, unknown>
  if (typeof o.match !== 'function') throw new Error(t('音视频来源缺少 match(input) 函数'))
  if (typeof o.resolve !== 'function') throw new Error(t('音视频来源缺少 resolve(api, matched) 函数'))
  const kinds = (Array.isArray(o.kinds) ? o.kinds : ['video']).filter((k): k is PluginMediaSourceKind =>
    typeof k === 'string' && (KINDS as string[]).includes(k),
  )
  if (!kinds.length) throw new Error(t('音视频来源的 kinds 必须是 video / audio 之一'))
  const provides = (Array.isArray(o.provides) ? o.provides : ['stream']).filter((p): p is PluginMediaProvides =>
    typeof p === 'string' && (PROVIDES as string[]).includes(p),
  )
  if (!provides.length) throw new Error(t('音视频来源的 provides 必须是 stream / transcript 之一'))
  const createFields = normalizeSettings(o.createFields, 'createFields')
  return {
    pluginId,
    pluginName,
    ...(version ? { version } : {}),
    id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : pluginId,
    name: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : pluginName,
    kinds,
    provides,
    match: o.match as PluginMediaSource['match'],
    resolve: o.resolve as PluginMediaSource['resolve'],
    ...(typeof o.resolveTranscript === 'function'
      ? { resolveTranscript: o.resolveTranscript as PluginMediaSource['resolveTranscript'] }
      : {}),
    ...(typeof o.onTest === 'function' ? { onTest: o.onTest as PluginMediaSource['onTest'] } : {}),
    ...(createFields.length ? { createFields } : {}),
  }
}

function hasPermission(entry: PluginEntry, permission: PluginPermission): boolean {
  const declared = entry.permissions ?? entry.manifest.permissions ?? []
  return declared.includes(permission)
}

function requirePermission(entry: PluginEntry, permission: PluginPermission): void {
  if (hasPermission(entry, permission)) return
  throw new Error(
    t('插件没有声明权限「{0}」，请在 manifest.json 的 permissions 里加上后重新加载', permission),
  )
}

function makePluginApi(
  entry: PluginEntry,
  base: UnyraApi | null,
  fields: Record<string, string | number | boolean> = {},
  host?: PluginRegistrationHost,
): UnyraApi {
  const pluginId = entry.id
  let mediaRegistered = false

  const readData = async <T = unknown>(): Promise<T[]> => {
    const res = await native().plugins.dataRead(pluginId)
    if (!res.ok) throw new Error(res.error)
    return res.values as T[]
  }
  const kv: UnyraApi['storage']['kv'] = {
    async get<T = unknown>(key: string): Promise<T | undefined> {
      const res = await native().plugins.kvGet(pluginId, key)
      if (!res.ok) throw new Error(res.error)
      return res.value as T | undefined
    },
    async set(key, value) {
      const res = await native().plugins.kvSet(pluginId, key, value)
      if (!res.ok) throw new Error(res.error ?? t('插件 KV 写不进去'))
    },
    async delete(key) {
      const res = await native().plugins.kvDelete(pluginId, key)
      if (!res.ok) throw new Error(res.error ?? t('插件 KV 写不进去'))
    },
    async keys() {
      const res = await native().plugins.kvKeys(pluginId)
      if (!res.ok) throw new Error(res.error ?? t('插件 KV 读不出来'))
      return res.keys
    },
  }
  const store: UnyraApi['data'] = {
    read: readData,
    async append(value) {
      const res = await native().plugins.dataAppend(pluginId, value)
      if (!res.ok) throw new Error(res.error ?? t('插件数据写不进去'))
    },
    async replace(values) {
      const res = await native().plugins.dataReplace(pluginId, values)
      if (!res.ok) throw new Error(res.error ?? t('插件数据写不进去'))
    },
    async write(values) {
      const res = await native().plugins.dataReplace(pluginId, values)
      if (!res.ok) throw new Error(res.error ?? t('插件数据写不进去'))
    },
    kv,
  }
  const extras = createPluginExtrasApi({
    entry,
    host,
    requirePermission: (permission) => requirePermission(entry, permission),
  })
  // 四组泛化能力里属于「宿主页面」的三组：页面上下文/装饰、界面插槽、朗读。
  // 权限在调用时判（缺声明只让那一次调用抛错，不阻断插件加载）。
  const webApi = createPluginWebApi({
    pluginId,
    requirePermission: (permission) => requirePermission(entry, permission),
  })
  const api: UnyraApi = {
    apiVersion: PLUGIN_API_VERSION,    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0',
    get locale() {
      return getLocale()
    },
    platform: native().platform,
    manifest: Object.freeze({ ...entry.manifest }),
    fields: Object.freeze({ ...(base?.fields ?? {}), ...fields }),
    storage: store,
    data: store,
    page: webApi.page,
    speech: webApi.speech,
    ...extras,
    theme: pluginTheme(),
    WebView: createPluginWebView(pluginId),
    pages: {
      open(id?: string) {
        const pages = registry.get(pluginId)?.pages ?? []
        if (!pages.length) return false
        if (id && !pages.some((page) => page.id === id)) return false
        return openPluginPage(pluginId, id)
      },
      list() {
        return (registry.get(pluginId)?.pages ?? []).map((page) => page.id)
      },
    },
    commands: {
      register(command) {
        if (!host) throw new Error(t('commands.register 只能在插件入口装载期调用'))
        host.registerCommand(pluginId, command)
      },
      async execute(id) {
        const error = await runPluginCommand(pluginId, id)
        if (error) throw new Error(error)
      },
      list() {
        return (registry.get(pluginId)?.commands ?? []).map((command) => ({
          id: command.id,
          title: command.title,
          ...(command.description ? { description: command.description } : {}),
        }))
      },
    },
    ui: {
      toast(message, opts) {
        pluginToast(String(message), opts?.action)
      },
      async notify(payload) {
        requirePermission(entry, 'notifications')
        // 带按钮的系统通知无法在 Windows / Linux / macOS 统一回传点击，
        // 所以 action 走应用内 toast，语义是“可点但只在应用可见时有效”。
        if (payload.action) {
          pluginToast(payload.body ? `${payload.title}\n${payload.body}` : payload.title, payload.action)
          return { ok: true as const }
        }
        return native().window.notify({ title: payload.title, body: payload.body })
      },
      async confirm(opts) {
        return pluginConfirm(typeof opts === 'string' ? { title: opts } : opts)
      },
      async prompt(opts) {
        return pluginPrompt(typeof opts === 'string' ? { title: opts } : opts)
      },
      async openExternal(url) {
        requirePermission(entry, 'openExternal')
        const ok = await native().shell.openExternal(String(url))
        if (!ok) throw new Error(t('系统拒绝打开这个地址：{0}', String(url)))
      },
      surface: webApi.surface,
    },
    media: {
      registerSource(def) {
        api.registerMediaSource(def)
      },
      list() {
        return pluginMediaSources().map((source) => ({
          pluginId: source.pluginId,
          id: source.id,
          name: source.pluginName,
          kinds: source.kinds,
          provides: source.provides,
        }))
      },
      async test(sourceId) {
        const source = pluginMediaSources().find((item) =>
          sourceId ? item.id === sourceId : item.pluginId === pluginId,
        )
        if (!source) return { ok: false, message: t('没有找到音视频来源') }
        if (!source.onTest) return { ok: false, message: t('这个来源没有提供测试') }
        try {
          return await source.onTest(pluginApiOf(source.pluginId))
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) }
        }
      },
      async resolve(input) {
        for (const source of pluginMediaSources()) {
          let matched: { input: string } | null = null
          try {
            matched = source.match(String(input))
          } catch (err) {
            console.warn('[plugins] media.match failed:', err)
          }
          if (!matched) continue
          return source.resolve(pluginApiOf(source.pluginId), matched)
        }
        return null
      },
    },
    http: {
      async request(req) {
        requirePermission(entry, 'network')
        try {
          return await native().plugins.http(req)
        } catch (err) {
          return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
        }
      },
    },
    asset(pathname) {
      const clean = String(pathname)
        .replace(/\\/g, '/')
        .split('/')
        .filter((seg) => seg && seg !== '.' && seg !== '..')
        .map((seg) => encodeURIComponent(seg))
        .join('/')
      return `unyra-plugin://${pluginId}/assets/${clean}`
    },
    async fetch(url, opts) {
      try {
        const res = await native().video.fetch(url, opts?.headers)
        return res.ok
          ? { ok: true as const, status: res.status, finalUrl: res.finalUrl, body: res.body }
          : { ok: false as const, error: res.error }
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
      }
    },
    log: createPluginLogger(pluginId),
    registerPage(def) {
      if (!host) throw new Error(t('registerPage 只能在插件入口装载期调用'))
      host.registerPage(pluginId, def)
      const pageId = pageOf(def, pluginId).id
      return () => host.unregisterPage?.(pluginId, pageId)
    },
    registerSettingsPage(def) {
      api.registerPage(def)
    },
    registerMediaSource(def) {
      if (!host) throw new Error(t('registerMediaSource 只能在插件入口装载期调用'))
      if (mediaRegistered) throw new Error(t('一个插件只能注册一个音视频来源'))
      host.registerMediaSource(pluginId, def)
      mediaRegistered = true
    },
    onDispose(fn) {
      if (!host) throw new Error(t('onDispose 只能在插件入口装载期调用'))
      if (typeof fn !== 'function') throw new Error(t('onDispose 需要一个函数'))
      host.onDispose(pluginId, fn)
      return () => host.removeDisposer?.(pluginId, fn)
    },
  }
  return api
}

function runDisposers(disposers: Array<() => void>): void {
  for (const dispose of disposers.splice(0)) {
    try {
      dispose()
    } catch (err) {
      console.warn('[plugins] dispose failed:', err)
    }
  }
}

function compilePluginBundle(
  entry: PluginEntry,
  files: Parameters<typeof runPluginModules>[0]['files'],
): {
  api: UnyraApi
  pages: PluginSettingsPage[]
  commands: PluginCommand[]
  media?: PluginMediaSource
  disposers: Array<() => void>
} {
  const pages: PluginSettingsPage[] = []
  const commands = new Map<string, PluginCommand>()
  const disposers: Array<() => void> = []
  const host: PluginRegistrationHost = {
    registerPage(pluginId, def) {
      const page = pageOf(def, pluginId)
      if (pages.some((item) => item.id === page.id)) {
        throw new Error(t('插件页面 id 重复：{0}', page.id))
      }
      pages.push(page)
    },
    unregisterPage(_pluginId, pageId) {
      const index = pages.findIndex((page) => page.id === pageId)
      if (index >= 0) pages.splice(index, 1)
    },
    registerSettingsPage(pluginId, def) {
      host.registerPage(pluginId, def)
    },
    registerCommand(pluginId, def) {
      const command = commandOf(def, pluginId, entry.name)
      if (commands.has(command.id)) throw new Error(t('插件命令 id 重复：{0}', command.id))
      commands.set(command.id, command)
    },
    unregisterCommand(_pluginId, commandId) {
      commands.delete(commandId)
    },
    registerMediaSource(pluginId, def) {
      media = mediaSourceOf(def, pluginId, entry.name, entry.version)
    },
    onDispose(_pluginId, fn) {
      disposers.push(fn)
    },
    removeDisposer(_pluginId, fn) {
      const index = disposers.indexOf(fn)
      if (index >= 0) disposers.splice(index, 1)
    },
  }
  let media: PluginMediaSource | undefined
  const api = makePluginApi(entry, null, {}, host)
  try {
    runPluginModules({
      pluginId: entry.id,
      entry: entry.main ?? 'main',
      files,
      requireExternal: (id) => pluginRequire(id, api),
    })
  } catch (err) {
    // 装载中途失败时，已经登记过的清理函数也要跑：插件可能已经开了定时器 / 订阅。
    runDisposers(disposers)
    throw err
  }
  return {
    api,
    pages,
    commands: [...commands.values()],
    disposers,
    ...(media ? { media } : {}),
  }
}

async function loadEntry(entry: PluginEntry): Promise<LoadedPlugin> {
  if (!entry.enabled) throw new Error(t('插件没有启用'))
  // 不看 entry.error：它可能只是上一次编译留下的旧结论（statuses 里混合了运行时错误），
  // 重新加载要重新读源码，结构问题会由 readPluginSource 当场给出。
  if (!entry.main) throw new Error(entry.error ?? t('插件缺少入口'))
  const required = Number.parseInt(entry.manifest.apiVersion ?? entry.apiVersion ?? '0', 10)
  const hostVersion = Number.parseInt(PLUGIN_API_VERSION, 10)
  if (Number.isFinite(required) && required > hostVersion) {
    throw new Error(
      t('插件要求 unyra API {0}，当前应用只提供 {1}，请先升级应用', required, PLUGIN_API_VERSION),
    )
  }
  const res = await native().plugins.read(entry.id)
  if (!res.ok) throw new Error(res.error)
  const files = res.files?.length ? res.files : [{ path: entry.main, content: res.content }]
  const compiled = compilePluginBundle(entry, files)
  const loaded: LoadedPlugin = {
    id: entry.id,
    entry,
    api: compiled.api,
    page: compiled.pages[0],
    pages: compiled.pages,
    commands: compiled.commands,
    media: compiled.media,
    disposers: compiled.disposers,
  }
  registry.set(entry.id, loaded)
  compileErrors.delete(entry.id)
  emitPluginEvent('plugin:enable', { pluginId: entry.id })
  // 插件刚装载完，宿主内存里的标记层是空的（应用重启 / 插件重载都会清）。
  // 给当前网页补一次 page:ready，插件才有机会按自己的持久化词表回填。
  emitPageReady()
  return loaded
}

function unloadPlugin(id: string): boolean {
  const loaded = registry.get(id)
  if (!loaded) return false
  registry.delete(id)
  runDisposers(loaded.disposers)
  // 插件自己注册的文档组件 / 课堂 view / 自定义 verb 不在 disposers 里，
  // 统一由这里清掉，避免卸载后旧 tag 还能被渲染。
  clearPluginContentRegistrations(id)
  // 插件投放的界面插槽与页面标记也不进 disposers（它们可能由面板内部懒注册），
  // 卸载时按 pluginId 全撤，避免禁用插件后按钮/高亮还留在页面上。
  clearPluginSurfaces(id)
  clearPluginPageState(`plugin:${id}`)
  emitPluginEvent('plugin:disable', { pluginId: id })
  return true
}

function summaryOf(loaded: LoadedPlugin): string[] {
  const out: string[] = []
  if (loaded.pages.length) {
    out.push(
      loaded.pages.length === 1
        ? t('页面：{0}', loaded.pages[0].title)
        : t('页面 {0} 个：{1}', loaded.pages.length, loaded.pages.map((page) => page.title).join(' / ')),
    )
  }
  if (loaded.commands.length) out.push(t('命令 {0} 个', loaded.commands.length))
  if (loaded.media) {
    const kind = loaded.media.kinds.includes('audio') ? t('音频来源') : t('视频来源')
    const caps = loaded.media.provides.map((x) => (x === 'stream' ? t('播放流') : t('字幕直取'))).join('、')
    out.push(kind + (caps ? ' · ' + caps : ''))
  }
  return out
}

function rowOf(entry: PluginEntry): PluginStatus {
  // entry 可能是一行旧的 PluginStatus（reload 时从 statuses 里取），
  // active/page/pages/commands/media/summary 都是运行时派生字段，不能跟着 spread 又带回来。
  const {
    active: _active,
    page: _page,
    pages: _pages,
    commands: _commands,
    media: _media,
    summary: _summary,
    ...base
  } = entry as PluginStatus
  const loaded = registry.get(entry.id)
  const error = compileErrors.get(entry.id) ?? entry.error
  return {
    ...base,
    active: !!loaded,
    ...(loaded?.page ? { page: loaded.page } : {}),
    ...(loaded?.pages?.length ? { pages: loaded.pages } : {}),
    ...(loaded?.commands?.length ? { commands: loaded.commands } : {}),
    ...(loaded?.media ? { media: loaded.media } : {}),
    summary: loaded ? summaryOf(loaded) : [],
    ...(error ? { error } : {}),
  }
}

/** 重新列一遍插件目录（设置页与启动都走它）。 */
export async function refreshPlugins(): Promise<PluginStatus[]> {
  let entries: PluginEntry[] = []
  try {
    const res = await native().plugins.list()
    if (res.ok) {
      entries = res.entries
      pluginsDirPath = res.dir
      listError = ''
    } else {
      listError = res.error
    }
  } catch {
    listError = t('列不出插件目录：应用没有跑在 Electron 里')
  }
  if (listError) {
    statuses = []
    return statuses
  }

  const present = new Set(entries.map((e) => e.id))
  for (const id of [...registry.keys()]) {
    if (!present.has(id)) unloadPlugin(id)
  }
  for (const entry of entries) {
    if (!entry.enabled) {
      unloadPlugin(entry.id)
      // 关掉的插件不该继续挂着一句编译错误——修好源码后还要能重新打开
      compileErrors.delete(entry.id)
    }
  }

  statuses = entries.map((entry) => rowOf(entry))
  emit()
  return statuses
}

/** 编译并登记一个已启用的插件；失败只记在自己那一行。 */
async function loadOne(entry: PluginEntry): Promise<string | null> {
  try {
    await loadEntry(entry)
    return null
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    compileErrors.set(entry.id, message)
    unloadPlugin(entry.id)
    return message
  }
}

/** 启动时装载：列出目录 → 把启用的那些编译登记。 */
export async function loadPlugins(): Promise<void> {
  await refreshPlugins()
  if (loaded) return
  loaded = true
  for (const status of statuses) {
    if (!status.enabled || status.error || !status.main) continue
    await loadOne(status)
  }
  statuses = statuses.map((s) => rowOf(s))
  emit()
  const active = statuses.filter((s) => s.active).length
  const failed = statuses.filter((s) => s.enabled && !s.active).length
  console.info(`[plugins] 已启用 ${active} 个插件${failed ? `，${failed} 个没装成` : ''}`)
}

/**
 * 热重载一个插件。目录结构是文件，改 main 后不用重启。
 * 失败时插件处于「没装载」并把原因记到状态行。
 */
export async function reloadUserPlugin(id: string): Promise<string | null> {
  const entry = statuses.find((s) => s.id === id)
  if (!entry) return t('插件不在了')
  unloadPlugin(id)
  const error = await loadOne(entry)
  statuses = statuses.map((s) => (s.id === id ? rowOf(entry) : s))
  emit()
  return error
}

/** 开关插件；编译失败不改变磁盘上的启用状态（调用方回滚）。 */
export async function setPluginEnabled(id: string, enabled: boolean): Promise<string | null> {
  try {
    const res = await native().plugins.setEnabled(id, enabled)
    if (!res.ok) return res.error ?? t('没能保存')
  } catch {
    return t('应用没有跑在 Electron 里')
  }
  await refreshPlugins()
  const entry = statuses.find((s) => s.id === id)
  if (!entry) return t('插件不在了')
  if (enabled) {
    const error = await loadOne(entry)
    statuses = statuses.map((s) => (s.id === id ? rowOf(entry) : s))
    emit()
    if (error) {
      await native().plugins.setEnabled(id, false)
      compileErrors.delete(id)
      await refreshPlugins()
      return error
    }
  } else {
    unloadPlugin(id)
    compileErrors.delete(id)
    statuses = statuses.map((s) => (s.id === id ? rowOf(entry) : s))
    emit()
  }
  return null
}

/** 在系统文件管理器里打开用户插件目录；成功给 null */
export async function revealPluginDir(id?: string): Promise<string | null> {
  try {
    const res = await native().plugins.reveal(id)
    return res.ok ? null : (res.error ?? t('打不开插件目录'))
  } catch {
    return t('应用没有跑在 Electron 里')
  }
}

/** 插件详情页环境探测：node / npm / package.json scripts */
export async function pluginEnvironment(id: string): Promise<PluginEnvironmentResult> {
  try {
    return await native().plugins.detail(id)
  } catch {
    return { ok: false, error: t('应用没有跑在 Electron 里') }
  }
}

/** 一键执行插件 package.json 里的 npm script */
export async function runPluginScript(id: string, name: string): Promise<PluginScriptRunResult> {
  try {
    return await native().plugins.runScript(id, name)
  } catch {
    return { ok: false, code: -1, output: '', error: t('应用没有跑在 Electron 里') }
  }
}

/** 详情页「安装依赖」：npm install */
export async function installPluginDeps(id: string): Promise<PluginScriptRunResult> {
  try {
    return await native().plugins.installDeps(id)
  } catch {
    return { ok: false, code: -1, output: '', error: t('应用没有跑在 Electron 里') }
  }
}

/** 导入外部 .uxt 包；默认安装但不启用 */
export async function installUxtPlugin(filePath: string): Promise<PluginInstallResult> {
  try {
    return await native().plugins.installUxt(filePath)
  } catch {
    return { ok: false, error: t('应用没有跑在 Electron 里') }
  }
}

/** 删除插件目录 */
export async function deletePlugin(id: string): Promise<PluginDeleteResult> {
  try {
    return await native().plugins.delete(id)
  } catch {
    return { ok: false, error: t('应用没有跑在 Electron 里') }
  }
}

/** 一键创建插件模板目录；失败给错误原话 */
export async function createPluginTemplate(name?: string): Promise<{ id?: string; error?: string }> {
  try {
    const res = await native().plugins.create(name)
    if (!res.ok) return { error: res.error }
    await refreshPlugins()
    return { id: res.id }
  } catch {
    return { error: t('应用没有跑在 Electron 里') }
  }
}

/** 把内置的 unyra.d.ts 模板写到插件目录；成功给 null */
export async function writePluginTypes(id: string): Promise<string | null> {
  try {
    const res = await native().plugins.writeTypes(id)
    return res.ok ? null : res.error
  } catch {
    return t('应用没有跑在 Electron 里')
  }
}

/** 插件 manifest 的只读快照（设置页显示）。 */
export function pluginManifestOf(id: string): PluginManifest | undefined {
  return statuses.find((s) => s.id === id)?.manifest
}
