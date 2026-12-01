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
 *   unyra.registerSettingsPage({ title, component })
 *   unyra.registerMediaSource({ kinds, provides, match, resolve })
 * 目前这两类注册各最多一次；配置页与来源对象都挂在插件记录上，
 * 由设置页、顶栏与视频页签按需取用。
 */
import * as React from 'react'
import * as JSXRuntime from 'react/jsx-runtime'
import * as JSXDevRuntime from 'react/jsx-dev-runtime'
import { t } from '../i18n'
import type {
  PluginDeleteResult,
  PluginInstallResult,
  PluginManifest,
  PluginEntry,
  PluginEnvironmentResult,
  PluginScriptRunResult,
} from '../../shared/ipc'
import type {
  PluginMediaSource,
  PluginMediaProvides,
  PluginMediaSourceKind,
  PluginRegistrationHost,
  PluginSettingField,
  PluginSettingType,
  PluginSettingsPage,
  UnyraApi,
} from './pluginApi'
import { native } from './native'
import { pluginTheme } from './pluginTheme'
import { createPluginWebView } from './pluginWebView'
import { runPluginModules } from './pluginModules'

export type {
  PluginDataStore,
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
  /** 插件注册的配置页（没有就是 undefined） */
  page?: PluginSettingsPage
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
  media?: PluginMediaSource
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
  const page = registry.get(pluginId)?.page
  return page && (!pageId || page.id === pageId) ? page : undefined
}

export function pluginPageTitle(pluginId: string): string {
  const plugin = pluginById(pluginId)
  return plugin?.page?.title ?? plugin?.name ?? t('插件配置')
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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(t('registerSettingsPage 需要一个对象'))
  const o = raw as Record<string, unknown>
  const title = typeof o.title === 'string' ? o.title.trim() : ''
  if (!title) throw new Error(t('配置页缺少 title'))
  if (typeof o.component !== 'function') {
    throw new Error(t('配置页必须提供 component React 组件（可以用 JSX 写）'))
  }
  return {
    pluginId,
    id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : 'settings',
    title,
    ...(typeof o.description === 'string' && o.description.trim() ? { description: o.description.trim() } : {}),
    component: o.component as PluginSettingsPage['component'],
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

function makePluginApi(
  entry: PluginEntry,
  base: UnyraApi | null,
  fields: Record<string, string | number | boolean> = {},
  host?: PluginRegistrationHost,
): UnyraApi {
  const pluginId = entry.id
  let pageRegistered = false
  let mediaRegistered = false

  const readData = async <T = unknown>(): Promise<T[]> => {
    const res = await native().plugins.dataRead(pluginId)
    if (!res.ok) throw new Error(res.error)
    return res.values as T[]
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
  }
  const api: UnyraApi = {
    manifest: Object.freeze({ ...entry.manifest }),
    fields: Object.freeze({ ...(base?.fields ?? {}), ...fields }),
    storage: store,
    data: store,
    theme: pluginTheme(),
    WebView: createPluginWebView(pluginId),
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
    log: (...args: unknown[]) => console.info('[plugin:' + pluginId + ']', ...args),
    registerSettingsPage(def) {
      if (!host) throw new Error(t('registerSettingsPage 只能在插件入口装载期调用'))
      if (pageRegistered) throw new Error(t('一个插件只能注册一个配置页'))
      host.registerSettingsPage(pluginId, def)
      pageRegistered = true
    },
    registerMediaSource(def) {
      if (!host) throw new Error(t('registerMediaSource 只能在插件入口装载期调用'))
      if (mediaRegistered) throw new Error(t('一个插件只能注册一个音视频来源'))
      host.registerMediaSource(pluginId, def)
      mediaRegistered = true
    },
  }
  return api
}

function compilePluginBundle(
  entry: PluginEntry,
  files: Parameters<typeof runPluginModules>[0]['files'],
): { api: UnyraApi; page?: PluginSettingsPage; media?: PluginMediaSource } {
  let page: PluginSettingsPage | undefined
  let media: PluginMediaSource | undefined
  const host: PluginRegistrationHost = {
    registerSettingsPage(pluginId, def) {
      page = pageOf(def, pluginId)
    },
    registerMediaSource(pluginId, def) {
      media = mediaSourceOf(def, pluginId, entry.name, entry.version)
    },
  }
  const api = makePluginApi(entry, null, {}, host)
  runPluginModules({
    pluginId: entry.id,
    entry: entry.main ?? 'main',
    files,
    requireExternal: (id) => pluginRequire(id, api),
  })
  return { api, ...(page ? { page } : {}), ...(media ? { media } : {}) }
}

async function loadEntry(entry: PluginEntry): Promise<LoadedPlugin> {
  if (!entry.enabled) throw new Error(t('插件没有启用'))
  // 不看 entry.error：它可能只是上一次编译留下的旧结论（statuses 里混合了运行时错误），
  // 重新加载要重新读源码，结构问题会由 readPluginSource 当场给出。
  if (!entry.main) throw new Error(entry.error ?? t('插件缺少入口'))
  const res = await native().plugins.read(entry.id)
  if (!res.ok) throw new Error(res.error)
  const files = res.files?.length ? res.files : [{ path: entry.main, content: res.content }]
  const compiled = compilePluginBundle(entry, files)
  const loaded: LoadedPlugin = { id: entry.id, entry, api: compiled.api, page: compiled.page, media: compiled.media }
  registry.set(entry.id, loaded)
  compileErrors.delete(entry.id)
  return loaded
}

function unloadPlugin(id: string): boolean {
  return registry.delete(id)
}

function summaryOf(loaded: LoadedPlugin): string[] {
  const out: string[] = []
  if (loaded.page) out.push(t('配置页：{0}', loaded.page.title))
  if (loaded.media) {
    const kind = loaded.media.kinds.includes('audio') ? t('音频来源') : t('视频来源')
    const caps = loaded.media.provides.map((x) => (x === 'stream' ? t('播放流') : t('字幕直取'))).join('、')
    out.push(kind + (caps ? ' · ' + caps : ''))
  }
  return out
}

function rowOf(entry: PluginEntry): PluginStatus {
  // entry 可能是一行旧的 PluginStatus（reload 时从 statuses 里取），
  // active/page/media/summary 都是运行时派生字段，不能跟着 spread 又带回来。
  const { active: _active, page: _page, media: _media, summary: _summary, ...base } = entry as PluginStatus
  const loaded = registry.get(entry.id)
  const error = compileErrors.get(entry.id) ?? entry.error
  return {
    ...base,
    active: !!loaded,
    ...(loaded?.page ? { page: loaded.page } : {}),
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
