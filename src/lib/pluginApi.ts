/**
 * Public contract for `import * as unyra from 'unyra'`.
 *
 * Plugin entry is main.js / jsx / ts / tsx, compiled to CJS by the host with Sucrase before execution;
 * at compile time the `unyra` module id points to the API object defined here. Every external capability
 * a plugin can get lives in `UnyraApi`: no file system, no window, no other plugin's data.
 *
 * Registration APIs:
 * - registerPage / registerSettingsPage: plugin pages (multi-page allowed; legacy names kept);
 * - registerMediaSource: audio/video source, providing stream and subtitles for the 'video learning' tab;
 * - commands.register: plugin commands, appearing in the top-bar plugin menu.
 *
 * Runtime capabilities: `storage` (data.jsonl + kv), `theme`, `asset()`, `http.request`,
 * `fetch` (legacy read-only GET), `ui` (toast / notification / open browser), `pages.open`,
 * `log` and `onDispose`. Permission declarations are in manifest.permissions.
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

/** Major version of the unyra API currently exposed by the host; compared against manifest.apiVersion. * 4: added page (page context/decoration), ui.surface (interface slot), speech (read-aloud). */
export const PLUGIN_API_VERSION = '4'

export type { PluginHttpRequest, PluginHttpResult, PluginPermission }

export type PluginSettingType = 'text' | 'password' | 'number' | 'select' | 'boolean' | 'textarea' | 'static'

/** Fields filled per audio/video source creation (e.g. quality, course password). */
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

/** Plugin settings page: the plugin provides a React component itself; the host only opens the tab and gives the container. */
export interface PluginSettingsPageDef {
  /** In-page id; cannot repeat within the same plugin; defaults to 'settings' when omitted */
  id?: string
  title: string
  description?: string
  /** The React component actually rendered; the plugin may use hooks, events and its own styles */
  component: ComponentType
}

/** Settings page record filled in by the host with pluginId after registration. */
export interface PluginSettingsPage extends PluginSettingsPageDef {
  pluginId: string
  /** Always has an id after registration (defaults to 'settings' when omitted) */
  id: string
}

export type PluginMediaSourceKind = 'video' | 'audio'
export type PluginMediaProvides = 'stream' | 'transcript'

/** Input to `unyra.registerMediaSource({...})`. */
export interface PluginMediaSourceDef {
  /** Source id; may be omitted when the plugin has only one source */
  id?: string
  name?: string
  /** Default ['video'] */
  kinds?: PluginMediaSourceKind[]
  /** Default ['stream'] */
  provides?: PluginMediaProvides[]
  /** Fields filled when creating a video */
  createFields?: PluginSettingField[]
  /** Claim the input; null when unrecognized */
  match(input: string): { input: string } | null
  /** Resolve stream and subtitles; throws Error on failure, the message reaches the UI verbatim */
  resolve(ctx: UnyraApi, matched: { input: string }): Promise<VideoSource>
  /** Transcript only (for batch collection export); omitted: the host picks the transcript after resolve */
  resolveTranscript?(ctx: UnyraApi, matched: { input: string }): Promise<Transcript>
  /** Optional: the plugin's own connection test; the host does not force a call */
  onTest?(ctx: UnyraApi): Promise<{ ok: boolean; message?: string }>
}

/** Source record filled in by the host with pluginId after registration. */
export interface PluginMediaSource extends PluginMediaSourceDef {
  pluginId: string
  pluginName: string
  id: string
  version?: string
  kinds: PluginMediaSourceKind[]
  provides: PluginMediaProvides[]
}

/** Plugin private data: `plugins/{uuid}/data.jsonl`, one JSON value per line; kv is a small key-value store. */
export interface PluginStorage {
  read<T = unknown>(): Promise<T[]>
  /** Whole replacement (equivalent to legacy data.replace) */
  write(values: unknown[]): Promise<void>
  append(value: unknown): Promise<void>
  readonly kv: PluginKvStore
}

/** Shape of the legacy `data` name; runtime shares the same data as storage. */
export interface PluginDataStore extends PluginStorage {
  replace(values: unknown[]): Promise<void>
}

/**
 * Key-value store: `plugins/{uuid}/kv.json`, suited to small objects like config, cursors, cache indexes.
 * Values must be JSON-serializable; the whole file caps at 2 MB, writes fail above that.
 */
export interface PluginKvStore {
  get<T = unknown>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  keys(): Promise<string[]>
}

/** Input to `commands.register({...})`; run may return a Promise, errors return to the caller. */
export interface PluginCommandDef {
  id: string
  title: string
  description?: string
  run(): void | Promise<void>
}

/** Command record filled in by the host with plugin info after registration. */
export interface PluginCommand extends PluginCommandDef {
  pluginId: string
  pluginName: string
}

/** Optional action for `ui.toast`: closes the bubble and runs the callback on click. */
export interface PluginToastOptions {
  action?: { label: string; onClick: () => void }
}

/** Action for `ui.notify`: only entries with an action go through the in-app toast (system notifications cannot relay buttons cross-platform). */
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

/** Plugin log level; `log(...)` itself is equivalent to info. */
export type PluginLogLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * Plugin runtime log. Besides DevTools it also enters the host in-memory ring buffer,
 * visible in the plugin detail page's 'run log'; not persisted to disk.
 */
export interface PluginLogger {
  (...args: unknown[]): void
  debug(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

/** Plugin UI channel: prompts, system notifications, host confirm dialog, open browser. */
export interface PluginUi {
  /** In-app toast; falls back to console when the host is not mounted */
  toast(message: string, opts?: PluginToastOptions): void
  /** System notification; with an action degrades to a clickable in-app toast (consistent cross-platform) */
  notify(payload: { title: string; body?: string; action?: PluginNotifyAction }): Promise<{ ok: boolean; error?: string }>
  /** Host confirm dialog; returns whether the user confirmed */
  confirm(opts: PluginConfirmOptions | string): Promise<boolean>
  /** Host input box; null on cancel */
  prompt(opts: PluginPromptOptions | string): Promise<string | null>
  /** Open http(s) / mailto in the system browser; openExternal must be declared */
  openExternal(url: string): Promise<void>
  /** Host interface slot: toolbar button, tab overlay, selection-menu item; page must be declared */
  readonly surface: PluginSurface
}

/** Plugin page navigation: open one of its own page tabs. */
export interface PluginPages {
  /** Open this plugin's page; opens the first page when id omitted. Returns whether a host entry was found */
  open(id?: string): boolean
  /** Ids of pages registered by the current plugin */
  list(): string[]
}

/** Plugin private files/: relative paths, anything outside the root directory is rejected. */
export interface PluginFiles {
  /** Return the files/ absolute directory and quota (display only; reads/writes still accept relative paths only) */
  home(): Promise<{ root: string; maxBytes: number; fileMaxBytes: number }>
  list(relPath?: string): Promise<PluginFileEntry[]>
  readText(relPath: string): Promise<string>
  writeText(relPath: string, text: string): Promise<void>
  mkdir(relPath: string): Promise<void>
  remove(relPath: string, opts?: { recursive?: boolean }): Promise<void>
  /** Open the system dialog; returns the selected handle, not arbitrary read/write access to any path */
  pick(opts?: PluginFilePickerOptions): Promise<PluginFileHandle[]>
  /** Shortcut for pick({mode:'save'}); null on cancel */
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

/** Read-only snapshot of the current document; content is the saved copy, without unsaved drafts. */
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
  /** Document in the current focused cell; null when there is no document */
  active(): PluginDocSnapshot | null
  /** Insert text at document end/start; first prompts host confirmation, writes to the stage rather than persisting directly */
  insert(text: string, opts?: { position?: 'start' | 'end' }): Promise<boolean>
}

/** Plugin read-only event; returns the unsubscribe function. */
export interface PluginEvents {
  on(name: string, listener: (payload: unknown) => void): () => void
  readonly names: readonly string[]
}

/** Plugin document component: use <Tag> inside ```component fences. */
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

/** Plugin classroom view: a <ui-*> / <x-*> component usable in classroom HTML. */
export interface PluginClassroomViewDef {
  tag: string
  name: string
  description?: string
  category?: 'layout' | 'content' | 'interactive' | 'visual' | 'custom'
  defaultProps?: Record<string, string>
  example?: string
  component: NonNullable<ClassroomComponentDef['component']>
}

/** Plugin classroom action: custom verb for timeline visual actions. */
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
  /** Alias of top-level registerMediaSource */
  registerSource(source: PluginMediaSourceDef): void
  list(): Array<{ pluginId: string; id: string; name: string; kinds: PluginMediaSourceKind[]; provides: PluginMediaProvides[] }>
  /** Call the source's own onTest; ok:false when the source provided no test */
  test(sourceId?: string): Promise<{ ok: boolean; message?: string }>
  /** Claim and resolve an input; null when no source claims it */
  resolve(input: string): Promise<VideoSource | null>
}

export interface PluginClipboard {
  /** Write-only; clipboard read is not exposed */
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
 * Read-only view of the app theme. Colors / fonts are CSS variable references (`var(--color-*)`),
 * taking effect live on theme switch when used directly in plugin inline style; `subscribe` serves
 * UIs needing JS branching.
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

/** Ref of `unyra.WebView`: exposes only navigation and Cookie reading. */
export interface PluginWebViewHandle {
  /** Jump to the given http(s) address; throws on invalid address */
  navigate(url: string): void
  /** Read the Cookie for the given URL in the current webview's partition; reads all partition cookies when no URL given */
  getCookies(url?: string): Promise<PluginWebViewCookie[]>
}

/** Props of `unyra.WebView`; the partition is fixed by the host by plugin uuid, cannot be specified by the plugin. */
export interface PluginWebViewProps {
  src?: string
  title?: string
  className?: string
  style?: CSSProperties
}

export type PluginWebViewComponent = ComponentType<PluginWebViewProps & RefAttributes<PluginWebViewHandle>>

export type PluginFetchResult = PluginHttpResult

/* ------------------------------------------------------------------ *
 * Generalized capabilities (v4): page context / page decoration / interface slot / speech
 *
 * These four groups are not bound to one plugin: any plugin can read 'the web page the user is
 * looking at, which segment was selected', add its own marks to the page, and take a slot in the
 * host's existing toolbar / overlay / selection menu.
 * Requires manifest.permissions to declare page (first three groups) and speech (read-aloud).
 * ------------------------------------------------------------------ */

/** Host interface the plugin may place into; currently only the web page tab, shape unchanged when doc pages / canvas add values later */
export type PluginSurfaceId = 'web'

export interface PluginPageInfo {
  tabId: string
  url: string
  title: string
}

/** One selection: text is the selected original, term is the normalized entry (strip leading/trailing punctuation, fold whitespace) */
export interface PluginPageSelection extends PluginPageInfo {
  text: string
  term: string
  /** Occurrence number in the same page (counted by the host in the guest; the plugin need not find it itself) */
  occurrence: number
}

/** One button on the mark card */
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
 * One page mark. `term` is the anchor: the host finds this word in the body (the occurrence-th match)
 * and wraps a span. If not found, the whole mark is not drawn; it does not degrade into an overlay.
 */
export interface PluginMarkDef {
  term: string
  occurrence?: number
  /** Hover card body (may also give only card.body) */
  body?: string
  card?: PluginMarkCard
}

export interface PluginMark extends PluginMarkDef {
  readonly id: string
}

export interface PluginPageMarks {
  /** Add one to the current web page tab; returns id (unique within the plugin). Throws when no web page is open */
  add(def: PluginMarkDef): string
  /** Change color / body / card; changing term redraws */
  update(id: string, patch: Partial<PluginMarkDef>): void
  remove(id: string): void
  /** All marks this plugin added on the current page */
  list(): PluginMark[]
  clear(): void
  /** A button on the mark card clicked; returns the unsubscribe function */
  onAction(cb: (markId: string, actionId: string) => void): () => void
}

export interface PluginPage {
  /** Current active web page tab; null when focus is not on a web page */
  active(): PluginPageInfo | null
  /** Most recent selection on that tab; null if none or not the same page */
  selection(): PluginPageSelection | null
  /** Page decoration (drawn only on the active tab) */
  readonly marks: PluginPageMarks
}

export interface PluginToolButtonDef {
  /** Unique within the same plugin */
  id: string
  title: string
  /** Inline SVG string (16×16, using currentColor) */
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
  /** Float at the tab's top-right (default) or flush right edge; ignored when trigger='hover' */
  placement?: 'top-right' | 'right'
  /**
   * How it appears:
   * - `click` (default): the plugin calls handle.open() itself, or the toolbar button's onClick opens;
   * - `hover`: pops up next to the **same-id toolbar button** on mouse hover (like 'annotation stats'),
   *   auto-collapses after leaving button and card. The panel no longer occupies the tab top-right.
   */
  trigger?: 'click' | 'hover'
  /** Panel width, default 320 */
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

/** Add an item to the selection menu (after the built-in three; number keys 1~3 still belong to built-ins) */
export interface PluginSelectionActionDef {
  id: string
  title: string
  icon?: string
  /** Show only for short entries (≤40 chars, no punctuation), so a whole sentence does not pop 'add to word book' */
  shortOnly?: boolean
  onPick(sel: { text: string; term: string; occurrence: number }): void
}

export interface PluginSurface {
  /** Add a button to the left vertical toolbar; returns a handle for toggling selected state / undo */
  toolButton(def: PluginToolButtonDef): PluginToolButtonHandle
  /** Open an overlay block at the tab top-right; returns a handle for open/close */
  panel(def: PluginPanelDef): PluginPanelHandle
  /** Add an item to the selection menu; returns the unregister function */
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
  /** Host queues uniformly: a later read-aloud cuts the previous segment off */
  speak(text: string, opts?: PluginSpeechOptions): Promise<void>
  stop(): void
  pause(): void
  resume(): void
  isSpeaking(): boolean
}

/**
 * Plugin runtime API. `fields` merge per video only inside the audio/video source resolve;
 * it is always an empty object on the settings page.
 */
export interface UnyraApi {
  /** Host's current unyra API version (e.g. "2") */
  readonly apiVersion: string
  /** App version number, e.g. "1.2.3"; for plugin prompts and compatibility judgment */
  readonly appVersion: string
  /** Current UI language (zh / en) */
  readonly locale: string
  /** Host platform (win32 / darwin / linux; web in non-Electron environments) */
  readonly platform: string
  /** manifest.json content (read-only) */
  readonly manifest: Readonly<PluginManifest>
  /** Fields filled when creating a video (only valued in resolve) */
  readonly fields: Readonly<Record<string, string | number | boolean>>
  /** Read/write data.jsonl: read / write / append; storage.kv also available */
  readonly storage: PluginStorage
  /** @deprecated legacy name; runtime equivalent to storage (read / append / replace) */
  readonly data: PluginDataStore
  /** App theme tokens (colors are CSS variable references) */
  readonly theme: PluginTheme
  /**
   * Plugin-specific web window. Fixed to the `persist:plugin-{plugin uuid}` partition;
   * currently only navigate / getCookies are provided, no arbitrary-partition or arbitrary-session entry.
   */
  readonly WebView: PluginWebViewComponent
  /** Plugin page navigation and registered page lookup */
  readonly pages: PluginPages
  /** Plugin commands: register and execute */
  readonly commands: {
    register(command: PluginCommandDef): void
    execute(id: string): Promise<void>
    list(): Array<{ id: string; title: string; description?: string }>
  }
  /** In-app prompt, system notification, confirm dialog and open browser */
  readonly ui: PluginUi
  /** Host page context and decoration (web tab selection, marks); page must be declared */
  readonly page: PluginPage
  /** Host read-aloud pipeline; speech must be declared */
  readonly speech: PluginSpeech
  /** Plugin private files/ directory and user-selected handle; files must be declared in manifest.permissions */
  readonly files: PluginFiles
  /** Write-only system clipboard; clipboard must be declared */
  readonly clipboard: PluginClipboard
  /** Current document read-only snapshot and insertion; docs must be declared */
  readonly docs: PluginDocs
  /** Host read-only events */
  readonly events: PluginEvents
  /** Register a document component (runtime, no TSX file on disk) */
  readonly design: PluginDesign
  /** Register classroom views and custom actions */
  readonly classroom: PluginClassroom
  /** Audio/video source lookup, test and resolve */
  readonly media: PluginMedia
  /** Generic HTTP request (method, headers, text body); network must be declared in manifest.permissions */
  readonly http: { request(req: PluginHttpRequest): Promise<PluginHttpResult> }
  /** Read-only address under assets/: `unyra-plugin://{uuid}/assets/foo.png` */
  asset(path: string): string
  /** @deprecated legacy read-only GET channel; use http.request when a method / request body is needed */
  fetch(
    url: string,
    opts?: { headers?: Record<string, string> },
  ): Promise<PluginFetchResult>
  /** Run log: writes DevTools, also enters the plugin detail page's in-memory archive */
  log: PluginLogger
  /** Register a plugin page; may be called multiple times, different pages must use different ids. Returns the unregister function. */
  registerPage(page: PluginSettingsPageDef): () => void
  /** @deprecated legacy name, equivalent to registerPage; multi-page supported now. */
  registerSettingsPage(page: PluginSettingsPageDef): void
  registerMediaSource(source: PluginMediaSourceDef): void
  /** Run cleanup on unload / reload; returns the unregister function */
  onDispose(fn: () => void): () => void
}

/** Registration landing point the manager provides for one plugin compilation. */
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
