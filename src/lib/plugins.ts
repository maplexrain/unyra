/**
 * Unified plugin manager.
 *
 * Since 2026-12 a plugin is a directory under `{dataRoot}/plugins/{uuid}/`, with entry
 * main.{js|jsx|ts|tsx}. The host compiles it to CJS with Sucrase, then injects the `unyra`
 * module into `import * as unyra from 'unyra'`: everything a plugin can do lives in
 * lib/pluginApi's `UnyraApi`.
 *
 * Enabled status lives in the data directory (`{root}/plugins/enabled.json`), following it.
 * Plugins are off by default: a local plugin has the same privileges as the app, so the user
 * has to opt in once.
 *
 * The entry's side effect is registration:
 *   unyra.registerPage({ id, title, component })      multiple pages allowed
 *   unyra.registerMediaSource({ kinds, provides, ... })  at most one
 *   unyra.commands.register({ id, title, run })       multiple commands
 * Registration results hang on the plugin record, consumed on demand by the settings page,
 * top-bar menu, and video tab; unload / reload first runs the plugin's registered onDispose,
 * avoiding timers, subscriptions, and WebView leaks.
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

/** Plugin status row: on-disk entry + whether it loaded successfully this run. */
export interface PluginStatus extends PluginEntry {
  /** Actually compiled and registered this run */
  active: boolean
  /** The plugin's first registered page; kept for legacy callers, equivalent to pages[0] */
  page?: PluginSettingsPage
  /** All pages registered by the plugin */
  pages?: PluginSettingsPage[]
  /** Commands registered by the plugin (used by the top-bar plugin menu) */
  commands?: PluginCommand[]
  /** Audio/video source registered by the plugin (undefined if none) */
  media?: PluginMediaSource
  /** One summary row for the settings page */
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

/** Enabled plugins (both the top-bar hover list and the config page entry use this view) */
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
  return plugin?.name ?? t('Plugin settings')
}

/** All commands registered by loaded plugins; the top-bar plugin menu renders from this. */
export function pluginCommands(): PluginCommand[] {
  return [...registry.values()].flatMap((loaded) => loaded.commands)
}

/**
 * Run one plugin command. Errors are not swallowed: the original error message is returned for the
 * caller to toast / log. Returns null on success.
 */
export async function runPluginCommand(pluginId: string, commandId: string): Promise<string | null> {
  const loaded = registry.get(pluginId)
  const command = loaded?.commands.find((item) => item.id === commandId)
  if (!command) return t('Plugin command not found: {0}', commandId)
  try {
    await command.run()
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

/** Video source plugins: all loaded plugins that registered registerMediaSource */
export function pluginMediaSources(): PluginMediaSource[] {
  return [...registry.values()].flatMap((p) => (p.media ? [p.media] : []))
}

/** Take the runtime API for a plugin; the audio/video resolve may carry the current video fields. */
export function pluginApiOf(pluginId: string, fields?: Record<string, string | number | boolean>): UnyraApi {
  const loadedPlugin = registry.get(pluginId)
  if (!loadedPlugin) throw new Error(t('Plugin "{0}" has no loaded context (check that it is enabled)', pluginId))
  if (!fields || !Object.keys(fields).length) return loadedPlugin.api
  return makePluginApi(loadedPlugin.entry, loadedPlugin.api, fields)
}

/* ---------- Compile ---------- */

/** Whitelisted require for the plugin entry only; unknown dependencies error outright. */
function pluginRequire(id: string, api: UnyraApi): unknown {
  if (id === 'unyra') return api
  if (id === 'react') return React
  if (id === 'react/jsx-runtime') return JSXRuntime
  if (id === 'react/jsx-dev-runtime') return JSXDevRuntime
  throw new Error(t('Plugin dependency "{0}" is not supported (only unyra / react / react/jsx-runtime)', id))
}

const SETTING_TYPES: PluginSettingType[] = ['text', 'password', 'number', 'select', 'boolean', 'textarea', 'static']

function normalizeSettings(raw: unknown, fieldName: string): PluginSettingField[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error(t('The plugin\'s {0} must be an array', fieldName))
  const out: PluginSettingField[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new Error(t('Each entry in {0} must be an object', fieldName))
    const f = item as Record<string, unknown>
    const key = typeof f.key === 'string' ? f.key.trim() : ''
    const type = typeof f.type === 'string' ? (f.type as PluginSettingType) : null
    const label = typeof f.label === 'string' ? f.label : ''
    if (!key) throw new Error(t('Field in {0} is missing key', fieldName))
    if (seen.has(key)) throw new Error(t('Duplicate field key in {0}: {1}', fieldName, key))
    if (!type || !SETTING_TYPES.includes(type)) throw new Error(t('Unknown type for field "{1}" in {0}', fieldName, key))
    if (!label) throw new Error(t('Field "{1}" in {0} is missing label', fieldName, key))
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
        throw new Error(t('Field "{1}" in {0} is a select and requires options', fieldName, key))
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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(t('registerPage expects an object'))
  const o = raw as Record<string, unknown>
  const title = typeof o.title === 'string' ? o.title.trim() : ''
  if (!title) throw new Error(t('A plugin page needs a title'))
  if (typeof o.component !== 'function') {
    throw new Error(t('Plugin pages must provide a component React component (JSX allowed)'))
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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(t('commands.register expects an object'))
  const o = raw as Record<string, unknown>
  const id = typeof o.id === 'string' ? o.id.trim() : ''
  const title = typeof o.title === 'string' ? o.title.trim() : ''
  if (!id) throw new Error(t('A plugin command needs an id'))
  if (!title) throw new Error(t('Plugin command "{0}" needs a title', id))
  if (typeof o.run !== 'function') throw new Error(t('Plugin command "{0}" needs a run() function', id))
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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(t('registerMediaSource requires an object'))
  const o = raw as Record<string, unknown>
  if (typeof o.match !== 'function') throw new Error(t('Media source is missing match(input)'))
  if (typeof o.resolve !== 'function') throw new Error(t('Media source is missing resolve(api, matched)'))
  const kinds = (Array.isArray(o.kinds) ? o.kinds : ['video']).filter((k): k is PluginMediaSourceKind =>
    typeof k === 'string' && (KINDS as string[]).includes(k),
  )
  if (!kinds.length) throw new Error(t('Media source kinds must be video or audio'))
  const provides = (Array.isArray(o.provides) ? o.provides : ['stream']).filter((p): p is PluginMediaProvides =>
    typeof p === 'string' && (PROVIDES as string[]).includes(p),
  )
  if (!provides.length) throw new Error(t('Media source provides must be stream or transcript'))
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
    t('Plugin did not declare permission "{0}"; add it to manifest.json permissions and reload', permission),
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
      if (!res.ok) throw new Error(res.error ?? t('Could not write plugin KV'))
    },
    async delete(key) {
      const res = await native().plugins.kvDelete(pluginId, key)
      if (!res.ok) throw new Error(res.error ?? t('Could not write plugin KV'))
    },
    async keys() {
      const res = await native().plugins.kvKeys(pluginId)
      if (!res.ok) throw new Error(res.error ?? t('Could not read plugin KV'))
      return res.keys
    },
  }
  const store: UnyraApi['data'] = {
    read: readData,
    async append(value) {
      const res = await native().plugins.dataAppend(pluginId, value)
      if (!res.ok) throw new Error(res.error ?? t('Could not write plugin data'))
    },
    async replace(values) {
      const res = await native().plugins.dataReplace(pluginId, values)
      if (!res.ok) throw new Error(res.error ?? t('Could not write plugin data'))
    },
    async write(values) {
      const res = await native().plugins.dataReplace(pluginId, values)
      if (!res.ok) throw new Error(res.error ?? t('Could not write plugin data'))
    },
    kv,
  }
  const extras = createPluginExtrasApi({
    entry,
    host,
    requirePermission: (permission) => requirePermission(entry, permission),
  })
  // Of the four generalized capability groups, the three that belong to 'host page': page context/decoration, UI slots, speech.
  // Permissions checked at call time (a missing declaration only makes that one call throw, not block plugin load).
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
        if (!host) throw new Error(t('commands.register can only be called while loading the plugin entry'))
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
        // System notifications with buttons cannot report a click uniformly on Windows / Linux / macOS,
        // so action goes through an in-app toast, meaning 'clickable but effective only while the app is visible'.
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
        if (!ok) throw new Error(t('The system refused to open this URL: {0}', String(url)))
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
        if (!source) return { ok: false, message: t('No media source found') }
        if (!source.onTest) return { ok: false, message: t('This source does not provide a test') }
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
      if (!host) throw new Error(t('registerPage can only be called while loading the plugin entry'))
      host.registerPage(pluginId, def)
      const pageId = pageOf(def, pluginId).id
      return () => host.unregisterPage?.(pluginId, pageId)
    },
    registerSettingsPage(def) {
      api.registerPage(def)
    },
    registerMediaSource(def) {
      if (!host) throw new Error(t('registerMediaSource can only be called while loading the plugin entry'))
      if (mediaRegistered) throw new Error(t('A plugin can register only one media source'))
      host.registerMediaSource(pluginId, def)
      mediaRegistered = true
    },
    onDispose(fn) {
      if (!host) throw new Error(t('onDispose can only be called while loading the plugin entry'))
      if (typeof fn !== 'function') throw new Error(t('onDispose expects a function'))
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
        throw new Error(t('Duplicate plugin page id: {0}', page.id))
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
      if (commands.has(command.id)) throw new Error(t('Duplicate plugin command id: {0}', command.id))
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
    // On mid-load failure, already-registered cleanup functions must still run: the plugin may already have opened timers / subscriptions.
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
  if (!entry.enabled) throw new Error(t('The plugin is not enabled'))
  // Do not read entry.error: it may just be a stale conclusion from the last compile (statuses mixes runtime errors),
  // reload must re-read the source; structural problems are reported on the spot by readPluginSource.
  if (!entry.main) throw new Error(entry.error ?? t('Plugin entry missing'))
  const required = Number.parseInt(entry.manifest.apiVersion ?? entry.apiVersion ?? '0', 10)
  const hostVersion = Number.parseInt(PLUGIN_API_VERSION, 10)
  if (Number.isFinite(required) && required > hostVersion) {
    throw new Error(
      t('Plugin requires unyra API {0} but this app provides {1}; update the app', required, PLUGIN_API_VERSION),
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
  // Right after a plugin loads, the marker layer in host memory is empty (cleared on app restart / plugin reload).
  // Replay a page:ready for the current page, so the plugin gets a chance to backfill by its own persisted vocabulary.
  emitPageReady()
  return loaded
}

function unloadPlugin(id: string): boolean {
  const loaded = registry.get(id)
  if (!loaded) return false
  registry.delete(id)
  runDisposers(loaded.disposers)
  // Doc components / classroom views / custom verbs the plugin registered itself are not in disposers,
  // cleared uniformly here, so old tags cannot still render after unload.
  clearPluginContentRegistrations(id)
  // UI slots and page markers placed by the plugin also do not enter disposers (they may be lazily registered inside panels),
  // withdrawn wholesale by pluginId on unload, so buttons/highlights do not stay on the page after disabling the plugin.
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
        ? t('Page: {0}', loaded.pages[0].title)
        : t('{0} pages: {1}', loaded.pages.length, loaded.pages.map((page) => page.title).join(' / ')),
    )
  }
  if (loaded.commands.length) out.push(t('{0} commands', loaded.commands.length))
  if (loaded.media) {
    const kind = loaded.media.kinds.includes('audio') ? t('Audio source') : t('Video source')
    const caps = loaded.media.provides.map((x) => (x === 'stream' ? t('stream') : t('transcript'))).join('、')
    out.push(kind + (caps ? ' · ' + caps : ''))
  }
  return out
}

function rowOf(entry: PluginEntry): PluginStatus {
  // entry may be a stale PluginStatus row (taken from statuses on reload),
  // active/page/pages/commands/media/summary are runtime-derived fields and must not be spread back in.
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

/** Re-list the plugin directory (used by both the settings page and startup). */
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
    listError = t('Cannot list the plugin folder: the app is not running inside Electron')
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
      // A disabled plugin should not keep hanging on a compile error — after fixing the source it must be reopenable
      compileErrors.delete(entry.id)
    }
  }

  statuses = entries.map((entry) => rowOf(entry))
  emit()
  return statuses
}

/** Compile and register one enabled plugin; failure is recorded only on its own row. */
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

/** Load at startup: list the directory → compile and register the enabled ones. */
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
  console.info(`[plugins] ${active} plugin(s) enabled${failed ? `; ${failed} failed to install` : ''}`)
}

/**
 * Hot-reload one plugin. The directory structure is files; changing main needs no restart.
 * On failure the plugin is 'not loaded' and the reason is recorded on the status row.
 */
export async function reloadUserPlugin(id: string): Promise<string | null> {
  const entry = statuses.find((s) => s.id === id)
  if (!entry) return t('The plugin is gone')
  unloadPlugin(id)
  const error = await loadOne(entry)
  statuses = statuses.map((s) => (s.id === id ? rowOf(entry) : s))
  emit()
  return error
}

/** Toggle a plugin; a compile failure does not change the on-disk enabled state (the caller rolls back). */
export async function setPluginEnabled(id: string, enabled: boolean): Promise<string | null> {
  try {
    const res = await native().plugins.setEnabled(id, enabled)
    if (!res.ok) return res.error ?? t('Could not save')
  } catch {
    return t('The app is not running in Electron')
  }
  await refreshPlugins()
  const entry = statuses.find((s) => s.id === id)
  if (!entry) return t('The plugin is gone')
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

/** Open the user plugin directory in the system file explorer; null on success */
export async function revealPluginDir(id?: string): Promise<string | null> {
  try {
    const res = await native().plugins.reveal(id)
    return res.ok ? null : (res.error ?? t('Could not open the plugins folder'))
  } catch {
    return t('The app is not running in Electron')
  }
}

/** Plugin detail-page environment probe: node / npm / package.json scripts */
export async function pluginEnvironment(id: string): Promise<PluginEnvironmentResult> {
  try {
    return await native().plugins.detail(id)
  } catch {
    return { ok: false, error: t('The app is not running in Electron') }
  }
}

/** Run an npm script from the plugin's package.json in one click */
export async function runPluginScript(id: string, name: string): Promise<PluginScriptRunResult> {
  try {
    return await native().plugins.runScript(id, name)
  } catch {
    return { ok: false, code: -1, output: '', error: t('The app is not running in Electron') }
  }
}

/** Detail-page 'install dependencies': npm install */
export async function installPluginDeps(id: string): Promise<PluginScriptRunResult> {
  try {
    return await native().plugins.installDeps(id)
  } catch {
    return { ok: false, code: -1, output: '', error: t('The app is not running in Electron') }
  }
}

/** Import an external .uxt package; installed by default but not enabled */
export async function installUxtPlugin(filePath: string): Promise<PluginInstallResult> {
  try {
    return await native().plugins.installUxt(filePath)
  } catch {
    return { ok: false, error: t('The app is not running in Electron') }
  }
}

/** Delete the plugin directory */
export async function deletePlugin(id: string): Promise<PluginDeleteResult> {
  try {
    return await native().plugins.delete(id)
  } catch {
    return { ok: false, error: t('The app is not running in Electron') }
  }
}

/** Create the plugin template directory in one click; original error message on failure */
export async function createPluginTemplate(name?: string): Promise<{ id?: string; error?: string }> {
  try {
    const res = await native().plugins.create(name)
    if (!res.ok) return { error: res.error }
    await refreshPlugins()
    return { id: res.id }
  } catch {
    return { error: t('The app is not running in Electron') }
  }
}

/** Write the built-in unyra.d.ts template into the plugin directory; null on success */
export async function writePluginTypes(id: string): Promise<string | null> {
  try {
    const res = await native().plugins.writeTypes(id)
    return res.ok ? null : res.error
  } catch {
    return t('The app is not running in Electron')
  }
}

/** Read-only snapshot of the plugin manifest (shown on the settings page). */
export function pluginManifestOf(id: string): PluginManifest | undefined {
  return statuses.find((s) => s.id === id)?.manifest
}
