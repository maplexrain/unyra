/**
 * preload: the single channel between renderer and main process.
 *
 * Renderer runs with contextIsolation + sandbox: no Node access, no direct ipcRenderer.
 * contextBridge exposes main-process capabilities as a controlled `window.mojiNative`,
 * only the necessary methods — ipcRenderer itself is not exposed, so the renderer cannot message arbitrary channels.
 *
 * Channels:
 * - `llm-proxy:setHosts` / `llm-proxy:getHosts` — sync proxy whitelist
 * - `file:saveText` / `file:openText` / `file:exportPdf` — native import/export dialogs (export to PDF)
 * - `storage:*` — global settings (storage location), session and local file I/O
 * - `update:*` — auto-update state, manual check, install downloaded version, channel (stable/beta)
 * - `window:*` — minimize/maximize/close, tray, close-confirmation answer
 * - `exam:*` — exam window (second BrowserWindow) open, state push, event forwarding
 * - `web:fetch` — fetch web page bytes (main fetches; renderer is CORS-bound)
 * - `shell:*` — close-behavior (global setting) read/write
 * - `plugins:*` — list plugin dirs, read source, toggle (executes in renderer; see src/lib/plugins.ts)
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createWebExtraBridge } from './preloadWebExtra'
import { paddleCapsApi } from './preloadCapsPaddle'

import type {
  AttachReadResult, BaseFileEditOpts, BaseFileEditResult, BaseFileEntry, BaseFileListResult, BaseFileOpResult, BaseFileReadResult,
  BaseFileStatResult, BaseFileWriteResult, BaseProcessCreateOpts, BaseProcessCreateResult, BaseProcessDeleteResult, BaseProcessGetResult,
  BaseProcessInfo, BaseProcessListResult, BaseProcessOutputResult, BaseProcessRunOpts, BaseProcessRunResult, BaseProcessStartResult, BaseProcessStatusResult,
  BaseProcessStopResult, BaseProcessWaitOpts, BaseProcessWaitResult, CloseAction, CloseBehavior, ExamCloseReason,
  CropBoxInput, CropImageResult, PreviewCropResult, RotateImageResult,
  ExamOpenResult, ExportPdfPayload, ExportPdfResult, FlushItem,
  PluginDataResult, PluginEntry, PluginListResult, PluginManifest, PluginCreateResult, PluginWriteTypesResult, PluginWebViewCookiesResult, PluginEnvironmentResult, PluginScriptRunResult,
  PluginDeleteResult, PluginInstallResult, PluginKvGetResult, PluginKvKeysResult, PluginHttpRequest, PluginHttpResult,
  PluginFilePickerOptions, PluginFilesHomeResult, PluginFilesListResult,
  PluginFilesTextResult, PluginFilesPickResult, PluginFileHandleStatResult,
  PluginSourceResult, SaveBinaryPayload, SaveBinaryResult, SaveFilter, StorageEntry, StorageFail,
  NoticeSettings,
  StorageInfo, StorageOk, StorageRootResult, UpdateChannel, UpdateFail, UpdatePhase, UpdateState,
  VideoApiFetchResult, VideoStreamOpenResult, WebDomOpResult, WebFastTranslateResult,
  CapsCacheGetResult, CapsCacheSetResult, CapsFilesCreateRequest, CapsFilesCreateResult,
  CapsFilesDeleteRequest, CapsFilesDeleteResult, CapsFilesListRequest, CapsFilesListResult,
  CapsFilesRetrieveRequest, CapsFilesRetrieveResult, CapsOcrRequest, CapsOcrResult,
  CapsSttRequest, CapsSttResult, CapsTtsRequest, CapsTtsResult,
  WebFetchResult, WebBinaryFetchResult, WebLogDetailResult, WebLogsOpts, WebLogsResult, WebPageFetchReq,
  WebPageFetchResult, WebPointResult, WebReadHtmlResult, WebRecordResult, WebScrollReq,
  WebScrollResult, WebSnapshotResult, WebTextResult, WebTextTarget, WebTranslatePayload, WebWaitReq, WebWaitResult,
  WebCaptureRect, WebCaptureResult,
  LanDeviceInfo, LanRequestFileOptions, LanRequestFileResult, LanServerStatus, LanUploadedFile,
  ScreenCaptureResult, ScreenRecordResult, ImageSavePayload, ImageSaveResult, ImageCopyResult,
  ProjectFsRequest, ProjectFsResult,
  DevConsoleOpenResult, DevLogEntry, DesignPreviewStatus,
  McpCallRequest, McpCallResult,
} from '../shared/ipc'
import type { GuestKeyPayload } from '../shared/keyForward'

// These contract shapes live in shared/ipc.ts (shared by renderer and main; see that file's header).
// They used to be duplicated verbatim on both sides; missing one side passed compilation and broke at runtime.
// Re-exported as-is here, so consumers importing these types from electron/preload keep working.
export type {
  SaveBinaryPayload, SaveBinaryResult,
  AttachReadResult, BaseFileEditResult, BaseFileEntry, BaseFileListResult, BaseFileOpResult, BaseFileReadResult,
  BaseFileStatResult, BaseFileWriteResult, BaseProcessCreateOpts, BaseProcessCreateResult, BaseProcessDeleteResult, BaseProcessGetResult,
  BaseProcessInfo, BaseProcessListResult, BaseProcessOutputResult, BaseProcessRunOpts, BaseProcessRunResult, BaseProcessStartResult, BaseProcessStatusResult,
  BaseProcessStopResult, BaseProcessWaitOpts, BaseProcessWaitResult, CloseAction, CloseBehavior, ExamCloseReason,
  ExamOpenResult, ExportPdfPayload, ExportPdfResult, FlushItem,
  PluginDataResult, PluginEntry, PluginListResult, PluginManifest, PluginCreateResult, PluginWriteTypesResult, PluginWebViewCookiesResult, PluginEnvironmentResult, PluginScriptRunResult,
  PluginSourceResult, SaveFilter, StorageEntry, StorageFail,
  NoticeSettings,
  StorageInfo, StorageOk, StorageRootResult, UpdateChannel, UpdateFail, UpdatePhase, UpdateState,
  WebDomOpResult,
  WebFetchResult, WebBinaryFetchResult, WebPointResult, WebReadHtmlResult, WebSnapshotResult,
  LanDeviceInfo, LanRequestFileOptions, LanRequestFileResult, LanServerStatus, LanUploadedFile,
  CropBoxInput, CropImageResult, PreviewCropResult, RotateImageResult,
  ScreenCaptureResult, ScreenRecordResult, ImageSavePayload, ImageSaveResult, ImageCopyResult,
  ProjectFsRequest, ProjectFsResult,
  DevConsoleOpenResult, DevLogEntry,
}

/* ---------- Shapes used only on the preload side ---------- */

export interface SaveTextResult {
  ok: boolean
  canceled?: boolean
  path?: string
  error?: string
}

/** Read/write result for external files (local files dragged in) */
export type LocalReadResult = { ok: true; content: string } | { ok: false; error: string }

/** Result of document-area screenshot (window.capture): dataUrl is a PNG */
export type CaptureResult = { ok: true; dataUrl: string } | { ok: false; error: string }
export type LocalWriteResult = { ok: boolean; error?: string }
/** Read result for local media files (media preview tab) */
export type LocalMediaResult = { ok: true; mime: string; dataUrl: string } | { ok: false; error: string }

export type StorageReadResult = { ok: true; content: string | null } | StorageFail
export type StorageListResult = { ok: true; entries: StorageEntry[] } | StorageFail
export type StorageYamlResult = { ok: true; data: unknown } | StorageFail
/** Read binary (shared by image and asset-library channels): dataUrl null means file absent, not an error */
export type StorageImageResult = { ok: true; dataUrl: string | null } | StorageFail

const processApi = {
  create: (opts: BaseProcessCreateOpts): Promise<BaseProcessCreateResult> => ipcRenderer.invoke('base:process:create', opts),
  start: (id: string): Promise<BaseProcessStartResult> => ipcRenderer.invoke('base:process:start', id),
  status: (id: string): Promise<BaseProcessStatusResult> => ipcRenderer.invoke('base:process:status', id),
  output: (id: string, opts?: { offset?: number; reset?: boolean }): Promise<BaseProcessOutputResult> => ipcRenderer.invoke('base:process:output', id, opts),
  wait: (id: string, opts?: BaseProcessWaitOpts): Promise<BaseProcessWaitResult> => ipcRenderer.invoke('base:process:wait', id, opts),
  run: (opts: BaseProcessRunOpts): Promise<BaseProcessRunResult> => ipcRenderer.invoke('base:process:run', opts),
  stop: (id: string, opts?: { timeoutMs?: number; force?: boolean }): Promise<BaseProcessStopResult> => ipcRenderer.invoke('base:process:stop', id, opts),
  list: (): Promise<BaseProcessListResult> => ipcRenderer.invoke('base:process:list'),
  get: (id: string): Promise<BaseProcessGetResult> => ipcRenderer.invoke('base:process:get', id),
  delete: (id: string): Promise<BaseProcessDeleteResult> => ipcRenderer.invoke('base:process:delete', id),
  onData: (cb: (payload: { process_id: string; text: string; stream: 'stdout' | 'stderr' }) => void): (() => void) => {
    const handler = (_e: unknown, data: { process_id: string; text: string; stream: 'stdout' | 'stderr' }) => cb(data)
    ipcRenderer.on('base:process:data', handler)
    return () => ipcRenderer.removeListener('base:process:data', handler)
  },
  onExit: (cb: (payload: { process_id: string; exitCode: number | null; signal: string | null }) => void): (() => void) => {
    const handler = (_e: unknown, data: { process_id: string; exitCode: number | null; signal: string | null }) => cb(data)
    ipcRenderer.on('base:process:exit', handler)
    return () => ipcRenderer.removeListener('base:process:exit', handler)
  },
}

/** MCP client bridge: one call = one action on one server (connections reused by main per config) */
const mcpApi = {
  call: (req: McpCallRequest): Promise<McpCallResult> => ipcRenderer.invoke('base:mcp:call', req),
}

const webExtra = createWebExtraBridge(ipcRenderer)

const api = {
  /** Whether running inside the Electron shell; renderer http layer picks direct vs. main-process path accordingly */
  isElectron: true as const,
  /** Current host OS platform ('win32' | 'darwin' | 'linux') */
  platform: process.platform as 'win32' | 'darwin' | 'linux',

  /**
   * UI locale (zh / en). The renderer owns the locale state: it pushes it on mount and on
   * every switch; main swaps its t() and rebuilds the app menu (`ui-locale`; handler in app/ipc.ts).
   */
  setUiLocale: (l: string) => { ipcRenderer.send('ui-locale', l) },

  /** Read persisted locale once at startup (global.yaml); locale follows the machine; see loadUiLocale in src/lib/uiLocale */
  getUiLocale: (): Promise<string> => ipcRenderer.invoke('ui-locale:get'),

  /**
   * Sync the allowed-proxy host list to main, which tightens the llm-proxy
   * whitelist accordingly — no open proxy.
   */
  // Each item is `protocol//host`: rewritten llm-proxy:// URLs carry no protocol, so main must read this list
  setProxyHosts: (hosts: string[]): Promise<string[]> => ipcRenderer.invoke('llm-proxy:setHosts', hosts),

  getProxyHosts: (): Promise<string[]> => ipcRenderer.invoke('llm-proxy:getHosts'),

  /**
   * Native save-file dialog; returns canceled when the user cancels.
   * title / filters set the dialog title and extension filter (exported docs are md / html).
   */
  saveText: (payload: {
    suggestedName?: string
    content: string
    title?: string
    filters?: SaveFilter[]
  }): Promise<SaveTextResult> => ipcRenderer.invoke('file:saveText', payload),

  saveBinary: (payload: SaveBinaryPayload): Promise<SaveBinaryResult> =>
    ipcRenderer.invoke('file:saveBinary', payload),

  /**
   * Export PDF: pass self-styled HTML; main lays it out and prints in a hidden
   * window, then saves to the user-chosen path. Returned bytes only let the UI report size; no decision uses them.
   */
  exportPdf: (payload: ExportPdfPayload): Promise<ExportPdfResult> =>
    ipcRenderer.invoke('file:exportPdf', payload),

  /**
   * Dragged-in file → its absolute path.
   *
   * Since Electron 32 File.path was removed; this is the only official replacement: webUtils
   * is only available in preload, so it passes through here (renderer gets a plain string).
   */
  pathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  /**
   * Read/write external files. Uses a separate channel, not storage:*: the latter only accepts
   * relative paths under the data root, while dragged files live in the user's own dirs (see LOCAL_TEXT_EXTS in electron/storage).
   */
  local: {
    read: (path: string): Promise<LocalReadResult> => ipcRenderer.invoke('local:read', path),
    /** Read local media (preview tab) or raw bytes of any file (node generation): mime + base64 data URL */
    readMedia: (path: string): Promise<LocalMediaResult> => ipcRenderer.invoke('local:readMedia', path),
    readBytes: (path: string): Promise<LocalMediaResult> => ipcRenderer.invoke('local:readBytes', path),
    write: (path: string, content: string): Promise<LocalWriteResult> =>
      ipcRenderer.invoke('local:write', path, content),
    /** Write back raw DOCX bytes (built-in DOCX editor save; the text channel would corrupt the ZIP) */
    writeBytes: (path: string, bytes: Uint8Array): Promise<LocalWriteResult> =>
      ipcRenderer.invoke('local:writeBytes', path, bytes),
    reveal: (path: string): Promise<StorageOk | StorageFail> => ipcRenderer.invoke('local:reveal', path),
    ensureVimConfig: () => ipcRenderer.invoke('local:ensureVimConfig'),
    pick: (): Promise<{ ok: boolean; canceled?: boolean; paths?: string[] }> =>
      ipcRenderer.invoke('local:pick'),
    /**
     * Attachment channel: **no extension whitelist**; returns the raw content (images as dataUrl).
     * What the user sends to the tutor should not be blocked by the text-only rule elsewhere.
     */
    pickAttach: (): Promise<{ ok: boolean; canceled?: boolean; paths?: string[] }> =>
      ipcRenderer.invoke('local:pickAttach'),
    readAttach: (path: string): Promise<AttachReadResult> => ipcRenderer.invoke('local:readAttach', path),
    /**
     * Push the list of open-tab local files to main to attach watchers; externally
     * changed files are pushed back via onChanged (renderer syncs tabs or marks save conflicts). Returns unsubscribe.
     */
    watch: (paths: string[]): Promise<StorageOk> => ipcRenderer.invoke('local:watch', paths),
    onChanged: (cb: (path: string) => void): (() => void) => {
      const listener = (_e: unknown, changed: string) => cb(changed)
      ipcRenderer.on('local:changed', listener)
      return () => ipcRenderer.removeListener('local:changed', listener)
    },
  },

  /**
   * Watch workspace dirs for external changes (file explorer): renderer pushes the expanded
   * workspace dirs (absolute paths); main attaches fs.watch per dir and pushes back any add/remove/rename via onChanged.
   * Unlike local: no concrete paths, no filename filter — re-listing is idempotent (refresh list only,
   * don't re-attach editors); receipt just means "workspace changed", each layer re-lists itself. See electron/storage/ws.
   */
  ws: {
    watch: (dirs: string[]): Promise<StorageOk> => ipcRenderer.invoke('ws:watch', dirs),
    onChanged: (cb: () => void): (() => void) => {
      const listener = () => cb()
      ipcRenderer.on('ws:changed', listener)
      return () => ipcRenderer.removeListener('ws:changed', listener)
    },
  },

  /**
   * Persist data. Renderer always sends paths relative to the data root; main blocks
   * escapes (see electron/storage.ts). YAML parsing/serialization stays in main; renderer gets plain objects,
   * so format details live in one place.
   */
  storage: {
    /** Current root dir, default root dir, and whether the default is in use */
    info: (): Promise<StorageInfo> => ipcRenderer.invoke('storage:info'),

    /** Switch root dir; omit or pass empty string to restore default. Old dir data is not migrated */
    setRoot: (dir?: string): Promise<StorageRootResult> => ipcRenderer.invoke('storage:setRoot', dir),

    /** Open the native directory picker; returns only what the user chose */
    pickRoot: (): Promise<{ ok: boolean; canceled?: boolean; root?: string; error?: string }> =>
      ipcRenderer.invoke('storage:pickRoot'),

    list: (rel: string): Promise<StorageListResult> => ipcRenderer.invoke('storage:list', rel),

    /** Read text; missing file returns content: null, not an error */
    read: (rel: string): Promise<StorageReadResult> => ipcRenderer.invoke('storage:read', rel),

    write: (rel: string, content: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('storage:write', rel, content),

    /** Write an image. Separate channel: the text channel is utf-8 and cannot carry binary */
    writeImage: (rel: string, dataUrl: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('storage:writeImage', rel, dataUrl),

    /** Read an image; returns base64 data URL */
    readImage: (rel: string): Promise<StorageImageResult> => ipcRenderer.invoke('storage:readImage', rel),

    /**
     * Write binary of any extension (asset library). Separate from writeImage: that channel accepts
     * only images by extension whitelist; this one has no type limit (see writeBinary in electron/storage.ts).
     */
    writeBinary: (rel: string, dataUrl: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('storage:writeBinary', rel, dataUrl),

    /** Read binary of any extension; returns base64 data URL (mime inferred from extension) */
    readBinary: (rel: string): Promise<StorageImageResult> => ipcRenderer.invoke('storage:readBinary', rel),

    /** Move a file or whole directory; used to relocate the whole asset library when renaming */
    move: (from: string, to: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('storage:move', from, to),

    /** Copy a file or whole directory (Ctrl-drag branch in workspace); rejects if target exists */
    copy: (from: string, to: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('storage:copy', from, to),

    /** Delete a file or whole directory */
    remove: (rel: string): Promise<StorageOk | StorageFail> => ipcRenderer.invoke('storage:remove', rel),

    /** Create a directory (parents created along the way; rejects on name collision; see mkdirPath) */
    mkdir: (rel: string): Promise<StorageOk | StorageFail> => ipcRenderer.invoke('storage:mkdir', rel),

    /** Locate a file in the system file manager (node context menu) */
    reveal: (rel: string): Promise<StorageOk | StorageFail> => ipcRenderer.invoke('storage:reveal', rel),

    readYaml: (rel: string): Promise<StorageYamlResult> => ipcRenderer.invoke('storage:readYaml', rel),

    writeYaml: (rel: string, data: unknown): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('storage:writeYaml', rel, data),

    /** Session is machine-local login state, stored in appdata, not part of any data dir */
    readSession: (): Promise<StorageYamlResult> => ipcRenderer.invoke('storage:readSession'),

    writeSession: (data: unknown): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('storage:writeSession', data),

    /**
     * Synchronous batch write (sendSync). Called before page unload: async writes can no longer
     * queue by then. Blocks the renderer a few ms; only for close-window moments like this.
     */
    flush: (items: FlushItem[]): { ok: boolean; failed: string[] } =>
      ipcRenderer.sendSync('storage:flush', items),
  },

  /**
   * Plugin dirs (`{root}/plugins/{uuid}/`). Main only hands over entry source, cover, enabled
   * flag, data.jsonl and kv.json; execution is in the renderer (see src/lib/plugins: Sucrase compiles main.tsx).
   */
  plugins: {
    list: (): Promise<PluginListResult> => ipcRenderer.invoke('plugins:list'),

    read: (id: string): Promise<PluginSourceResult> => ipcRenderer.invoke('plugins:read', id),

    dataRead: (id: string): Promise<PluginDataResult> => ipcRenderer.invoke('plugins:dataRead', id),
    dataAppend: (id: string, value: unknown): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:dataAppend', id, value),
    dataReplace: (id: string, values: unknown[]): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:dataReplace', id, values),

    /** Plugin KV store (plugins/{uuid}/kv.json) */
    kvGet: (id: string, key: string): Promise<PluginKvGetResult> =>
      ipcRenderer.invoke('plugins:kvGet', id, key),
    kvSet: (id: string, key: string, value: unknown): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:kvSet', id, key, value),
    kvDelete: (id: string, key: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:kvDelete', id, key),
    kvKeys: (id: string): Promise<PluginKvKeysResult> => ipcRenderer.invoke('plugins:kvKeys', id),

    /** Generic HTTP: method / headers / text body, executed in main */
    http: (req: PluginHttpRequest): Promise<PluginHttpResult> => ipcRenderer.invoke('plugins:http', req),

    /** Plugin private files/ dir: home, list, text read/write, mkdir, delete */
    filesHome: (id: string): Promise<PluginFilesHomeResult> => ipcRenderer.invoke('plugins:filesHome', id),
    filesList: (id: string, rel?: string): Promise<PluginFilesListResult> =>
      ipcRenderer.invoke('plugins:filesList', id, rel),
    filesRead: (id: string, rel: string): Promise<PluginFilesTextResult> =>
      ipcRenderer.invoke('plugins:filesRead', id, rel),
    filesWrite: (id: string, rel: string, text: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:filesWrite', id, rel, text),
    filesMkdir: (id: string, rel: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:filesMkdir', id, rel),
    filesRemove: (id: string, rel: string, recursive?: boolean): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:filesRemove', id, rel, recursive),

    /** User picks / saves files via system dialog; returns a token handle, not arbitrary path access */
    filesPick: (id: string, opts: PluginFilePickerOptions): Promise<PluginFilesPickResult> =>
      ipcRenderer.invoke('plugins:filesPick', id, opts),
    filesHandleRead: (id: string, token: string): Promise<PluginFilesTextResult> =>
      ipcRenderer.invoke('plugins:filesHandleRead', id, token),
    filesHandleWrite: (id: string, token: string, text: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:filesHandleWrite', id, token, text),
    filesHandleStat: (id: string, token: string): Promise<PluginFileHandleStatResult> =>
      ipcRenderer.invoke('plugins:filesHandleStat', id, token),
    filesHandleRelease: (id: string, token: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:filesHandleRelease', id, token),

    /** System clipboard (write-only; reading clipboard is not in the plugin API) */
    clipboardWrite: (text: string): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:clipboardWrite', text),

    /** Toggle plugin: writes enabled.json; the renderer manager compiles / unloads right after */
    setEnabled: (id: string, enabled: boolean): Promise<StorageOk | StorageFail> =>
      ipcRenderer.invoke('plugins:setEnabled', id, enabled),

    /** Open plugin dir in the system file manager (where the user drops uuid dirs) */
    reveal: (id?: string): Promise<StorageOk | StorageFail> => ipcRenderer.invoke('plugins:reveal', id),

    /** One-click scaffold a plugin template dir (manifest / main / src / cover / unyra.d.ts / data.jsonl) */
    create: (name?: string): Promise<PluginCreateResult> => ipcRenderer.invoke('plugins:create', name),

    /** Write the built-in unyra.d.ts template into the plugin dir (fix types / upgrade template) */
    writeTypes: (id: string): Promise<PluginWriteTypesResult> => ipcRenderer.invoke('plugins:writeTypes', id),

    /** Plugin detail: probe node / npm, read package.json scripts */
    detail: (id: string): Promise<PluginEnvironmentResult> => ipcRenderer.invoke('plugins:detail', id),

    /** Run a package.json script one-click (only real existing script names allowed) */
    runScript: (id: string, name: string): Promise<PluginScriptRunResult> =>
      ipcRenderer.invoke('plugins:runScript', id, name),

    /** npm install on the plugin detail page */
    installDeps: (id: string): Promise<PluginScriptRunResult> =>
      ipcRenderer.invoke('plugins:installDeps', id),

    /** Import an external .uxt package; installed but disabled by default */
    installUxt: (filePath: string): Promise<PluginInstallResult> =>
      ipcRenderer.invoke('plugins:installUxt', filePath),

    /** Delete plugin dir (enabled.json removed in sync) */
    delete: (id: string): Promise<PluginDeleteResult> => ipcRenderer.invoke('plugins:delete', id),

    /** Read cookies of the plugin's private webview partition; main validates plugin id against the webContents session */
    webviewCookies: (id: string, webContentsId: number, url?: string): Promise<PluginWebViewCookiesResult> =>
      ipcRenderer.invoke('plugins:webviewCookies', id, webContentsId, url),
  },

  /**
   * Model capabilities (Settings → Model → Capabilities): TTS / STT / OCR synthesis and
   * recognition, result cache, Files API. **All network calls run in main** (see electron/capabilities/):
   * renderer CSP cannot reach the public network, and multipart forms / binary audio are easier from main.
   * The renderer reads and passes the config (engine field); main only routes, it does not read settings.
   */
  caps: {
    ocr: (req: CapsOcrRequest): Promise<CapsOcrResult> => ipcRenderer.invoke('caps:ocr', req),
    tts: (req: CapsTtsRequest): Promise<CapsTtsResult> => ipcRenderer.invoke('caps:tts', req),
    stt: (req: CapsSttRequest): Promise<CapsSttResult> => ipcRenderer.invoke('caps:stt', req),
    cacheGet: (key: string): Promise<CapsCacheGetResult> => ipcRenderer.invoke('caps:cacheGet', key),
    cacheSet: (key: string, value: unknown): Promise<CapsCacheSetResult> => ipcRenderer.invoke('caps:cacheSet', key, value),
    filesList: (req: CapsFilesListRequest): Promise<CapsFilesListResult> => ipcRenderer.invoke('caps:files:list', req),
    filesCreate: (req: CapsFilesCreateRequest): Promise<CapsFilesCreateResult> => ipcRenderer.invoke('caps:files:create', req),
    filesRetrieve: (req: CapsFilesRetrieveRequest): Promise<CapsFilesRetrieveResult> =>
      ipcRenderer.invoke('caps:files:retrieve', req),
    filesDelete: (req: CapsFilesDeleteRequest): Promise<CapsFilesDeleteResult> =>
      ipcRenderer.invoke('caps:files:delete', req),
    paddle: paddleCapsApi,
  },
  /**
   * Auto-update. The renderer decides nothing: when to check, whether download finished,
   * whether install is allowed — all governed by main-process state; this layer only forwards.
   */
  update: {
    /** Current state; fetched once on mount, then pushed via onState */
    state: (): Promise<UpdateState> => ipcRenderer.invoke('update:state'),

    /** Manual check (Settings → Update button). Available anytime, even with auto-update off */
    check: (): Promise<UpdateState> => ipcRenderer.invoke('update:check'),

    /** Download the detected new version (when auto-update is off, the user must click this step) */
    download: (): Promise<UpdateState> => ipcRenderer.invoke('update:download'),

    /** Whether to auto-check and download updates (global setting, follows the machine) */
    getAuto: (): Promise<boolean> => ipcRenderer.invoke('update:getAuto'),

    /** Toggle this switch; returns the value that actually took effect after persistence */
    setAuto: (value: boolean): Promise<boolean> => ipcRenderer.invoke('update:setAuto', value),

    /** Current update channel (stable / beta, global setting, follows the machine) */
    getChannel: (): Promise<UpdateChannel> => ipcRenderer.invoke('update:getChannel'),

    /**
     * Switch update channel; returns the value that took effect after persistence. Main re-evaluates
     * once under the new channel (versions found under the old one no longer count); see electron/update.ts.
     */
    setChannel: (value: UpdateChannel): Promise<UpdateChannel> =>
      ipcRenderer.invoke('update:setChannel', value),

    /** Update now: close app, silently install, relaunch after install. Only valid when ready */
    install: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('update:install'),

    /** Open the release page for this update in the system browser */
    openRelease: (): Promise<boolean> => ipcRenderer.invoke('update:openRelease'),

    /**
     * Subscribe to state changes. Returns an unsubscribe fn — must be called on component unmount,
     * otherwise listeners pile up across remounts.
     */
    onState: (cb: (state: UpdateState) => void): (() => void) => {
      const listener = (_e: unknown, state: UpdateState) => cb(state)
      ipcRenderer.on('update:state', listener)
      return () => ipcRenderer.removeListener('update:state', listener)
    },
  },

  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggleMaximize'),
    close: () => ipcRenderer.send('window:close'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:isMaximized'),
    /** Open / reopen DevTools (if open, close first then reopen, keeping it on top) */
    devtools: (): void => ipcRenderer.send('window:devtools'),
    /**
     * Subscribe to maximize-state changes (custom title bar swaps its icon accordingly).
     * Returns unsubscribe; call it on unmount, else listeners pile up across remounts.
     */
    onMaximizeChange: (cb: (maximized: boolean) => void): (() => void) => {
      const listener = (_e: unknown, maximized: boolean) => cb(maximized)
      ipcRenderer.on('window:maximizeChange', listener)
      return () => ipcRenderer.removeListener('window:maximizeChange', listener)
    },
    /** Beep (api.tiktok): main uses Electron beep */
    beep: (): void => ipcRenderer.send('window:beep'),
    /**
     * Capture a rect of window content (document-area screenshot): rect is a CSS-pixel rectangle
     * relative to the content area; omit to capture the whole window. Returns PNG data URL.
     */
    capture: (rect?: { x: number; y: number; width: number; height: number }): Promise<CaptureResult> =>
      ipcRenderer.invoke('window:capture', rect),
    /** Raw logo.svg (rendered into shell icon at runtime; see lib/appIcon) */
    logoSource: (): Promise<string> => ipcRenderer.invoke('app:logoSource'),
    /** Set a renderer-rendered PNG as window (taskbar) and tray icon */
    setAppIcon: (dataUrl: string): Promise<boolean> => ipcRenderer.invoke('app:setAppIcon', dataUrl),
    setTrayUnread: (payload: {
      icon: string
      count: number
      entries: Array<{ name: string; count: number }>
    }): Promise<boolean> => ipcRenderer.invoke('app:setTrayUnread', payload),
    /** System-level notification (Windows toast): click raises the main window. Used by guard warnings and circuit-breaker */
    notify: (payload: { title: string; body?: string }): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('notify', payload),
    /**
     * Main-window "flash on top": pinned above all but without stealing focus; auto-releases on
     * focus or timeout (see flashMainWindow in electron/app/mainWindow.ts). Used by guard distraction warnings.
     */
    flashTop: (): void => ipcRenderer.send('window:flashTop'),
    /** Get the name of the currently focused system app (strict focus guard) */
    getFocusedApp: (): Promise<string> => ipcRenderer.invoke('window:getFocusedApp'),
  },

  /**
   * Exam window — **main window side**.
   *
   * The exam window is a second BrowserWindow loading the **same renderer bundle** (`?examWindow=1`
   * branch; see openExamWindow in electron/main.ts). Main only does three things: open, forward, close;
   * **does not interpret any exam data** (payloads pass through as unknown).
   *
   * Split: main window is the **sole data owner** (answers, order, screen-switch records, grading persist there);
   * exam window only emits events and receives state. "Who is authoritative" follows structure, not convention.
   */
  examHost: {
    /**
     * Open the exam window. If already open, bring that one forward (reused: true) instead of opening
     * a second one — two windows against the same paper would each time answers, and later it's unclear which counts.
     *
     * payload is the state carried along on open (main ignores it; it is re-sent after page load).
     * **Not reliable delivery**: renderer onState often attaches after did-finish-load. Safest: after
     * receiving { ok: true }, push a state yourself, or wait for the exam UI to emit "ready".
     */
    open: (payload: unknown): Promise<ExamOpenResult> => ipcRenderer.invoke('exam:open', payload),

    /** Push current state to the exam window (shape agreed by both sides; main ignores it) */
    push: (payload: unknown): void => ipcRenderer.send('exam:push', payload),

    /** Request closing the exam window; close via this path skips confirmation (main window already asked) */
    close: (): void => ipcRenderer.send('exam:close'),

    /**
     * Subscribe to events from the exam window. Returns unsubscribe; call on unmount,
     * otherwise listeners pile up across remounts.
     */
    onEvent: (cb: (payload: unknown) => void): (() => void) => {
      const listener = (_e: unknown, payload: unknown) => cb(payload)
      ipcRenderer.on('exam:windowEvent', listener)
      return () => ipcRenderer.removeListener('exam:windowEvent', listener)
    },

    /**
     * Exam window closed (any reason: user confirmed abandon, main window requested, app quit).
     * Main window wraps up accordingly: stop the other side's timer, drop state from "in exam".
     */
    onClosed: (cb: (info: { reason: string }) => void): (() => void) => {
      const listener = (_e: unknown, info: { reason: string }) => cb(info)
      ipcRenderer.on('exam:windowClosed', listener)
      return () => ipcRenderer.removeListener('exam:windowClosed', listener)
    },

    /** Crop a handwritten answer image (called by Agent grading tools or exam review) */
    cropImage: (payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<CropImageResult> => ipcRenderer.invoke('exam:cropImage', payload),

    /** Crop preflight: draw the red box and return it for model review */
    previewCrop: (payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<PreviewCropResult> => ipcRenderer.invoke('exam:previewCrop', payload),

    /** Rotate a handwritten sheet clockwise */
    rotateSheet: (payload: { imagePath: string; degrees: number }): Promise<RotateImageResult> =>
      ipcRenderer.invoke('exam:rotateSheet', payload),
  },

  /**
   * Exam window — **exam window side**.
   *
   * This side can only emit events, receive state, request fullscreen, and allow close:
   * **no channel writes to disk**; exam data always goes back to the main window to persist (see examHost above).
   */
  examGuest: {
    /** Emit an event to the main window (start, answer, submit…; shape agreed by both sides, main ignores) */
    emit: (payload: unknown): void => ipcRenderer.send('exam:emit', payload),
    /** Exam window proactively fetches the cached initial state from main (avoids one-way-notification race causing a blank screen) */
    getInitialState: (): Promise<unknown> => ipcRenderer.invoke('exam:getInitialState'),

    /** Subscribe to state pushed by main window; returns unsubscribe (call on unmount) */
    onState: (cb: (payload: unknown) => void): (() => void) => {
      const listener = (_e: unknown, payload: unknown) => cb(payload)
      ipcRenderer.on('exam:state', listener)
      return () => ipcRenderer.removeListener('exam:state', listener)
    },

    /**
     * User tried to close the window (system close key / Alt+F4 / in-app quit button).
     *
     * Main already blocked the default behavior: whether to show a "confirm abandon" prompt is
     * decided by the exam UI itself (quit before start → allowClose directly; mid-exam → ask first).
     * Main does not ask, because it does not know whether this session actually started.
     */
    onConfirmClose: (cb: () => void): (() => void) => {
      const listener = (): void => cb()
      ipcRenderer.on('exam:confirmClose', listener)
      return () => ipcRenderer.removeListener('exam:confirmClose', listener)
    },

    /** Fullscreen after exam start; pass false to exit fullscreen */
    setFullscreen: (on: boolean): void => ipcRenderer.send('exam:fullscreen', on === true),

    /**
     * Allow close after "confirm abandon / submitted". Allowing is only **permission**; the UI must
     * still call window.close() itself — this keeps the "confirm then close" order visible, so the
     * window cannot vanish before the confirm dialog has rendered.
     */
    allowClose: (): void => ipcRenderer.send('exam:allowClose'),
    cropImage: (payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<CropImageResult> => ipcRenderer.invoke('exam:cropImage', payload),

    previewCrop: (payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<PreviewCropResult> => ipcRenderer.invoke('exam:previewCrop', payload),

    rotateSheet: (payload: { imagePath: string; degrees: number }): Promise<RotateImageResult> =>
      ipcRenderer.invoke('exam:rotateSheet', payload),
  },

  /**
   * Dev console: main window side uses open; console window side uses logs / onEntry.
   * Logs are buffered in main (see electron/app/devLogs), so a late-opened console can replay earlier logs.
   */
  devConsole: {
    /** Open the standalone console window; if open, focus it and return reused */
    open: (): Promise<DevConsoleOpenResult> => ipcRenderer.invoke('dev:open'),
    /** Current log snapshot (readable only by the console window) */
    logs: (): Promise<DevLogEntry[]> => ipcRenderer.invoke('dev:logs'),
    /** Subscribe to live logs; returns unsubscribe (call on unmount) */
    onEntry: (cb: (entry: DevLogEntry) => void): (() => void) => {
      const listener = (_e: unknown, entry: DevLogEntry) => cb(entry)
      ipcRenderer.on('dev:entry', listener)
      return () => ipcRenderer.removeListener('dev:entry', listener)
    },
  },

  /** Design preview built-in service: already listening at startup; here only query state / ensure it is up */
  designPreview: {
    status: (): Promise<DesignPreviewStatus> => ipcRenderer.invoke('designPreview:status'),
    ensure: (): Promise<DesignPreviewStatus> => ipcRenderer.invoke('designPreview:ensure'),
  },

  /**
   * Shell behavior: close policy and tray.
   *
   * Policy lives in main (global.yaml in appdata); this layer only reads/writes it. Main blocks
   * close-window; keeping a renderer copy would drift sooner or later.
   */
  /**
   * Fetch web pages. Renderer fetch is CORS-bound (any cross-site fetch is blocked), so bytes
   * are fetched by main (see electron/web); this layer only forwards that one channel.
   */
  web: {
    fetch: (url: string): Promise<WebFetchResult> => ipcRenderer.invoke('web:fetch', url),
    /** Fetch a network binary (image/PDF, web:fetchBinary): bytes cross IPC as base64 data URL; api.see byte channel */
    fetchBinary: (url: string): Promise<WebBinaryFetchResult> => ipcRenderer.invoke('web:fetchBinary', url),
    /**
     * Capture by guest webContents id (web:capture): main forces a frame via CDP, so hidden/background
     * pages can still be captured (renderer webview.capturePage returns an empty image in that state).
     */
    capture: (wcId: number, rect?: WebCaptureRect): Promise<WebCaptureResult> =>
      ipcRenderer.invoke('web:capture', wcId, rect ?? null),
  },

  /**
   * Video learning (experimental): two channels from the source plugin (see electron/video-net).
   * fetch — plugin API request (read-only GET; Referer/Cookie anti-leech headers allowed);
   * openStream — register the media URL and headers with main, get back a media-relay:// relay URL
   * for `<video>`. **Re-open the stream before every play**: platform stream URLs are signed and expire.
   */
  video: {
    fetch: (url: string, headers?: Record<string, string>): Promise<VideoApiFetchResult> =>
      ipcRenderer.invoke('video:fetch', url, headers ?? {}),
    openStream: (url: string, headers?: Record<string, string>): Promise<VideoStreamOpenResult> =>
      ipcRenderer.invoke('video:openStream', url, headers ?? {}),
  },

  /**
   * Web tabs / agent browser (see src/components/learn/workspace and electron/app/webSession).
   * Main pushes, renderer receives; all return unsubscribe:
   * - onOpenTab: new tab from popup / target=_blank (wcId identifies an agent guest);
   * - onGuestKey: app shortcut pressed while focus is in the page (full combo; see shared/keyForward);
   *   renderer invokes the shortcut module by combo directly (no event synthesis: synthesized events
   *   rely on bubble paths, and this feature died on "nothing happened, no error");
   * - setForwardKeys: reverse step — host pushes current registered bindings to main, so main knows
   *   which combos to intercept and forward (re-push after remapping);
   * - onGuestInput: mouse pointer events in the guest (reported by electron/guestPreload); renderer
   *   synthesizes a bubbling PointerEvent on the <webview> element;
   * - onPageMakeNode: "make node" clicked in the page context menu: this page becomes a card on the graph.
   */
  browser: {
    onOpenTab: (cb: (url: string, wcId?: number) => void): (() => void) => {
      const listener = (_e: unknown, url: string, wcId?: number): void => cb(url, wcId)
      ipcRenderer.on('web:openTab', listener)
      return () => ipcRenderer.removeListener('web:openTab', listener)
    },
    setForwardKeys: (combos: string[]): void => {
      ipcRenderer.send('web:forward-keys', combos)
    },
    onGuestKey: (cb: (p: GuestKeyPayload) => void): (() => void) => {
      const listener = (_e: unknown, p: GuestKeyPayload): void => cb(p)
      ipcRenderer.on('web:guest-key', listener)
      return () => ipcRenderer.removeListener('web:guest-key', listener)
    },
    onGuestDoubleMod: (cb: (kind: 'Shift' | 'Control') => void): (() => void) => {
      const listener = (_e: unknown, kind: 'Shift' | 'Control'): void => cb(kind)
      ipcRenderer.on('web:guest-double-mod', listener)
      return () => ipcRenderer.removeListener('web:guest-double-mod', listener)
    },
    onGuestResetKeys: (cb: () => void): (() => void) => {
      const listener = (): void => cb()
      ipcRenderer.on('web:guest-reset-keys', listener)
      return () => ipcRenderer.removeListener('web:guest-reset-keys', listener)
    },
    onGuestInput: (
      cb: (p: { wcId: number; type: string; button: number; buttons: number; x: number; y: number }) => void,
    ): (() => void) => {
      const listener = (_e: unknown, p: Parameters<typeof cb>[0]): void => cb(p)
      ipcRenderer.on('web:guest-input', listener)
      return () => ipcRenderer.removeListener('web:guest-input', listener)
    },
    onTranslate: (cb: (payload: WebTranslatePayload) => void): (() => void) => {
      const listener = (_e: unknown, p: WebTranslatePayload): void => cb(p)
      ipcRenderer.on('web:translate', listener)
      return () => ipcRenderer.removeListener('web:translate', listener)
    },
    onPageMakeNode: (cb: (wcId: number) => void): (() => void) => {
      const listener = (_e: unknown, wcId: number): void => cb(wcId)
      ipcRenderer.on('web:page-make-node', listener)
      return () => ipcRenderer.removeListener('web:page-make-node', listener)
    },
    ...webExtra.browserHooks,
    fastTranslate: (text: string, targetLang?: string): Promise<WebFastTranslateResult> =>
      ipcRenderer.invoke('web:fastTranslate', { text, targetLang }),
    /** Page snapshot: accessibility tree → list of interactive elements with refs (browser.* inspect channel) */
    snapshot: (wcId: number): Promise<WebSnapshotResult> => ipcRenderer.invoke('web:snapshot', wcId),
    /** Scroll the page to the target element and highlight it (browser.point) */
    point: (wcId: number, target: { ref: number } | { selector: string }): Promise<WebPointResult> =>
      ipcRenderer.invoke('web:point', wcId, target),
    /** Controlled DOM op on a snapshot ref (browser.dom): fixed function + value argument */
    domOp: (wcId: number, ref: number, op: string, arg?: string): Promise<WebDomOpResult> =>
      ipcRenderer.invoke('web:domOp', wcId, ref, op, arg),
    /** Fetch the full DOM HTML of the current page (renderer uses the same markdown pipeline as webFetch; browser.read) */
    readHtml: (wcId: number): Promise<WebReadHtmlResult> => ipcRenderer.invoke('web:readHtml', wcId),
    /** Tab log list (folded & deduped; see shared/webLogs) — browser.logs */
    logs: (wcId: number, opts?: WebLogsOpts): Promise<WebLogsResult> =>
      ipcRenderer.invoke('web:logs', wcId, opts ?? {}),
    /** Single log detail (full headers/stack/body) — browser.logDetail */
    logDetail: (wcId: number, seq: number, opts?: { maxBody?: number }): Promise<WebLogDetailResult> =>
      ipcRenderer.invoke('web:logDetail', wcId, seq, opts ?? {}),
    /** Direct HTTP in page context (inherits tab session; {reqId} replays a captured request) — browser.fetch */
    pageFetch: (wcId: number, req: WebPageFetchReq): Promise<WebPageFetchResult> =>
      ipcRenderer.invoke('web:pageFetch', wcId, req),
    /** Log recording (start marks watermark / stop returns interval list) — browser.record */
    record: (wcId: number, action: 'start' | 'stop', opts?: WebLogsOpts): Promise<WebRecordResult> =>
      ipcRenderer.invoke('web:record', wcId, action, opts ?? {}),
    /** Region text (rendered innerText by ref/selector) — browser.text */
    text: (wcId: number, target: WebTextTarget): Promise<WebTextResult> =>
      ipcRenderer.invoke('web:text', wcId, target),
    /** Scroll page (by/to/ref) — browser.scroll */
    scroll: (wcId: number, req: WebScrollReq): Promise<WebScrollResult> =>
      ipcRenderer.invoke('web:scroll', wcId, req),
    /** Wait for a condition (selector/text/urlIncludes/networkIdle/load) — browser.waitFor */
    waitFor: (wcId: number, req: WebWaitReq): Promise<WebWaitResult> =>
      ipcRenderer.invoke('web:waitFor', wcId, req),
  },

  shell: {
    /** Current close behavior */
    getCloseBehavior: (): Promise<CloseBehavior> => ipcRenderer.invoke('shell:getCloseBehavior'),

    setCloseBehavior: (value: CloseBehavior): Promise<CloseBehavior> =>
      ipcRenderer.invoke('shell:setCloseBehavior', value),

    /** Answer the close prompt; when remember is true, persist this choice as the policy */
    decideClose: (action: CloseAction, remember: boolean): Promise<{ ok: boolean; behavior: CloseBehavior }> =>
      ipcRenderer.invoke('window:closeDecision', action, remember),

    /**
     * Open a URL in the system browser (http / https / mailto). Protocol check runs in main
     * (see electron/link-core): the renderer can be altered via DevTools, so this boundary cannot rely on it alone.
     */
    openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('shell:openExternal', url),

    /** Minimize to tray immediately (Settings panel button) */
    hideToTray: (): void => ipcRenderer.send('window:hideToTray'),

    /**
     * Subscribe to "main wants to close, asking first" — arrives only when policy is "ask".
     * Returns unsubscribe; call it on component unmount.
     */
    onCloseRequested: (cb: () => void): (() => void) => {
      const listener = (): void => cb()
      ipcRenderer.on('window:closeRequested', listener)
      return () => ipcRenderer.removeListener('window:closeRequested', listener)
    },
  },
  /**
   * Local state of remote notices (whether to auto-popup, last popup version, read ids).
   * Like close behavior, a machine-bound global setting in the same global.yaml
   * (see electron/storage/settings.ts); renderer src/lib/notice.ts reads/writes it.
   */
  notice: {
    get: (): Promise<NoticeSettings> => ipcRenderer.invoke('notice:get'),

    /** Patch by field (only the passed-in items are changed) */
    set: (patch: Partial<NoticeSettings>): Promise<NoticeSettings> =>
      ipcRenderer.invoke('notice:set', patch),

    getCachedImage: (url: string): Promise<string | null> =>
      ipcRenderer.invoke('notice:getCachedImage', url),

    cacheImage: (url: string, dataUrl: string): Promise<boolean> =>
      ipcRenderer.invoke('notice:cacheImage', url, dataUrl),

    clearImageCache: (): Promise<boolean> =>
      ipcRenderer.invoke('notice:clearImageCache'),
  },

  files: {
    read: (p: string, opts?: { encoding?: 'utf8' | 'base64' | 'binary'; maxBytes?: number; offset?: number }): Promise<BaseFileReadResult> =>
      ipcRenderer.invoke('base:files:read', p, opts),
    write: (p: string, content: string, opts?: { encoding?: 'utf8' | 'base64'; overwrite?: boolean }): Promise<BaseFileWriteResult> =>
      ipcRenderer.invoke('base:files:write', p, content, opts),
    edit: (p: string, opts?: BaseFileEditOpts): Promise<BaseFileEditResult> =>
      ipcRenderer.invoke('base:files:edit', p, opts),
    list: (p?: string, opts?: { trusted?: boolean }): Promise<BaseFileListResult> =>
      ipcRenderer.invoke('base:files:list', p, opts),
    stat: (p: string, opts?: { trusted?: boolean }): Promise<BaseFileStatResult> =>
      ipcRenderer.invoke('base:files:stat', p, opts),
    mkdir: (p: string): Promise<BaseFileOpResult> =>
      ipcRenderer.invoke('base:files:mkdir', p),
    copy: (from: string, to: string, opts?: { overwrite?: boolean }): Promise<BaseFileOpResult> =>
      ipcRenderer.invoke('base:files:copy', from, to, opts),
    move: (from: string, to: string): Promise<BaseFileOpResult> =>
      ipcRenderer.invoke('base:files:move', from, to),
    delete: (p: string): Promise<BaseFileOpResult> =>
      ipcRenderer.invoke('base:files:delete', p),
    onChanged: (cb: (payload: { path: string; action: string; content?: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { path: string; action: string; content?: string }) => cb(payload)
      ipcRenderer.on('base:files:changed', listener)
      return () => ipcRenderer.removeListener('base:files:changed', listener)
    },
  },

  process: processApi,

  /** MCP client (stdio subprocess / Streamable HTTP); see shared/ipc/mcp */
  mcp: mcpApi,

  /**
   * File ops on project-node paths (declaration = authorization): the request carries the allowed
   * roots for this call (declared project roots the renderer reads from the store); main verifies the path
   * stays inside a root before executing. See ProjectFsRequest in shared/ipc and electron/base/projectFiles.
   */
  projectFs: (req: ProjectFsRequest): Promise<ProjectFsResult> =>
    ipcRenderer.invoke('project:fs', req),

  /** System directory picker: choose a real path for a project node (cancel returns { canceled: true, path: null }) */
  pickProjectDirectory: (): Promise<{ canceled: boolean; path: string | null }> =>
    ipcRenderer.invoke('project:pickDirectory'),

  base: {
    files: {
      read: (p: string, opts?: { encoding?: 'utf8' | 'base64' | 'binary'; maxBytes?: number; offset?: number }): Promise<BaseFileReadResult> =>
        ipcRenderer.invoke('base:files:read', p, opts),
      write: (p: string, content: string, opts?: { encoding?: 'utf8' | 'base64'; overwrite?: boolean }): Promise<BaseFileWriteResult> =>
        ipcRenderer.invoke('base:files:write', p, content, opts),
      edit: (p: string, opts?: BaseFileEditOpts): Promise<BaseFileEditResult> =>
        ipcRenderer.invoke('base:files:edit', p, opts),
      list: (p?: string): Promise<BaseFileListResult> =>
        ipcRenderer.invoke('base:files:list', p),
      stat: (p: string): Promise<BaseFileStatResult> =>
        ipcRenderer.invoke('base:files:stat', p),
      mkdir: (p: string): Promise<BaseFileOpResult> =>
        ipcRenderer.invoke('base:files:mkdir', p),
      copy: (from: string, to: string, opts?: { overwrite?: boolean }): Promise<BaseFileOpResult> =>
        ipcRenderer.invoke('base:files:copy', from, to, opts),
      move: (from: string, to: string): Promise<BaseFileOpResult> =>
        ipcRenderer.invoke('base:files:move', from, to),
      delete: (p: string): Promise<BaseFileOpResult> =>
        ipcRenderer.invoke('base:files:delete', p),
      onChanged: (cb: (payload: { path: string; action: string; content?: string }) => void): (() => void) => {
        const listener = (_e: unknown, payload: { path: string; action: string; content?: string }) => cb(payload)
        ipcRenderer.on('base:files:changed', listener)
        return () => ipcRenderer.removeListener('base:files:changed', listener)
      },
    },
    process: processApi,
    mcp: mcpApi,
  },
  /** LAN relay server and mobile file transfer */
  lan: {
    startServer: (port?: number): Promise<LanServerStatus> =>
      ipcRenderer.invoke('lan:start', port),
    stopServer: (): Promise<boolean> =>
      ipcRenderer.invoke('lan:stop'),
    getStatus: (): Promise<LanServerStatus> =>
      ipcRenderer.invoke('lan:status'),
    setSelectedIp: (ip: string): Promise<LanServerStatus> =>
      ipcRenderer.invoke('lan:select-ip', ip),
    getQrDataUrl: (ip?: string): Promise<string> =>
      ipcRenderer.invoke('lan:get-qr', ip),
    requestDeviceFile: (options?: LanRequestFileOptions): Promise<LanRequestFileResult> =>
      ipcRenderer.invoke('lan:request-file', options),
    cancelRequests: (reason?: string): Promise<void> =>
      ipcRenderer.invoke('lan:cancel-requests', reason),
    openFile: (filePath: string): Promise<void> =>
      ipcRenderer.invoke('lan:open-file', filePath),
    showInFolder: (filePath: string): Promise<void> =>
      ipcRenderer.invoke('lan:show-in-folder', filePath),
    onStatusChange: (cb: (status: LanServerStatus) => void): (() => void) => {
      const handler = (_: unknown, s: LanServerStatus) => cb(s)
      ipcRenderer.on('lan:status-changed', handler)
      return () => { ipcRenderer.removeListener('lan:status-changed', handler) }
    },
    onFileReceived: (cb: (file: LanUploadedFile) => void): (() => void) => {
      const handler = (_: unknown, f: LanUploadedFile) => cb(f)
      ipcRenderer.on('lan:file-received', handler)
      return () => { ipcRenderer.removeListener('lan:file-received', handler) }
    },
    onDevicesChange: (cb: (devices: LanDeviceInfo[]) => void): (() => void) => {
      const handler = (_: unknown, d: LanDeviceInfo[]) => cb(d)
      ipcRenderer.on('lan:devices-changed', handler)
      return () => { ipcRenderer.removeListener('lan:devices-changed', handler) }
    },
  },
  tools: {
    captureScreen: (): Promise<ScreenCaptureResult> => ipcRenderer.invoke('tools:capture-screen'),
    openScreenshot: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('screenshot:open'),
    /** Sync the current screenshot shortcut to the system hotkey helper (old combo must stop working after remap) */
    setScreenshotShortcut: (combo: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('screenshot:set-shortcut', combo),
    getScreenshotImage: (): Promise<string | null> => ipcRenderer.invoke('screenshot:getImage'),
    getScreenshotSystemRects: (): Promise<Array<{ x: number; y: number; width: number; height: number }>> => ipcRenderer.invoke('screenshot:getSystemRects'),
    // IME auto-switch (vim normal mode switches to English passthrough; see src/lib/imeSwitch)
    imeGetActive: (): Promise<number | null> => ipcRenderer.invoke('ime:get'),
    imeSetActive: (hkl: number): Promise<boolean> => ipcRenderer.invoke('ime:set', hkl),
    onScreenshotUpdate: (cb: (payload: { imageSrc: string; systemRects?: Array<{ x: number; y: number; width: number; height: number }> }) => void): (() => void) => {
      const handler = (_: unknown, data: { imageSrc: string; systemRects?: Array<{ x: number; y: number; width: number; height: number }> }) => cb(data)
      ipcRenderer.on('screenshot:update', handler)
      return () => { ipcRenderer.removeListener('screenshot:update', handler) }
    },
    notifyScreenshotReady: (): void => { ipcRenderer.send('screenshot:ready') },
    closeScreenshot: (): void => { ipcRenderer.send('screenshot:close') },
    confirmScreenshot: (dataUrl: string): Promise<ImageCopyResult> => ipcRenderer.invoke('screenshot:confirm', dataUrl),
    pinScreenshot: (pinnedItem: unknown): void => { ipcRenderer.send('screenshot:pin', pinnedItem) },
    saveScreenshot: (payload: ImageSavePayload): Promise<ImageSaveResult> => ipcRenderer.invoke('screenshot:save', payload),
    getPinData: (id: string): Promise<any> => ipcRenderer.invoke('pin:getData', id),
    closePin: (id: string): void => { ipcRenderer.send('pin:close', id) },
    copyPin: (id: string): Promise<ImageCopyResult> => ipcRenderer.invoke('pin:copy', id),
    savePin: (id: string): Promise<ImageSaveResult> => ipcRenderer.invoke('pin:save', id),
    notifyPinReady: (id: string): void => { ipcRenderer.send('pin:ready', id) },
    movePin: (id: string, dx: number, dy: number): void => { ipcRenderer.send('pin:move', { id, dx, dy }) },
    zoomPin: (id: string, zoomFactor: number): void => { ipcRenderer.send('pin:zoom', { id, zoomFactor }) },
    copyImage: (dataUrl: string): Promise<ImageCopyResult> => ipcRenderer.invoke('tools:copy-image', dataUrl),
    saveImage: (payload: ImageSavePayload): Promise<ImageSaveResult> => ipcRenderer.invoke('tools:save-image', payload),
    startRecord: (): Promise<ScreenRecordResult> => ipcRenderer.invoke('tools:record-screen'),
    onPinnedScreenshot: (cb: (item: unknown) => void): (() => void) => {
      const handler = (_: unknown, item: unknown) => cb(item)
      ipcRenderer.on('tools:pinned-screenshot', handler)
      return () => { ipcRenderer.removeListener('tools:pinned-screenshot', handler) }
    },
  },
}

export type UnyraNative = typeof api
export type MojiNative = UnyraNative

contextBridge.exposeInMainWorld('unyraNative', api)
contextBridge.exposeInMainWorld('mojiNative', api)