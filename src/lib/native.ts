/**
 * Native bridge: the renderer entry for `window.mojiNative` injected by preload via contextBridge.
 *
 * It does not belong to the AI layer — window control, native dialogs, and data persistence all go
 * through here, so it lives separately under lib. `ai/http.ts` re-exports it; existing reference
 * paths (`native()` / `isElectron()`) stay unchanged.
 *
 * The app must run inside Electron: a missing bridge means a wrong launch environment (e.g. opening
 * dist/index.html straight in a browser), and an actionable prompt is shown on the spot rather than
 * letting later calls each report their own errors.
 */

import { t } from '../i18n'
import type {
  AttachReadResult, BaseFileEditOpts, BaseFileEditResult, BaseFileListResult, BaseFileOpResult, BaseFileReadResult,
  BaseFileStatResult, BaseFileWriteResult, BaseProcessCreateOpts, BaseProcessCreateResult, BaseProcessDeleteResult, BaseProcessGetResult,
  BaseProcessListResult, BaseProcessOutputResult, BaseProcessRunOpts, BaseProcessRunResult, BaseProcessStartResult, BaseProcessStatusResult,
  BaseProcessStopResult, BaseProcessWaitOpts, BaseProcessWaitResult, CloseAction, CloseBehavior, ExamCloseReason,
  ExamOpenResult, ExportPdfPayload, ExportPdfResult, FlushItem,
  NoticeSettings, PluginDataResult, PluginEntry, PluginListResult, PluginManifest, PluginCreateResult, PluginWriteTypesResult, PluginSourceResult, PluginWebViewCookiesResult, PluginEnvironmentResult, PluginScriptRunResult, PluginDeleteResult, PluginInstallResult, PluginKvGetResult, PluginKvKeysResult, PluginHttpRequest, PluginHttpResult, PluginFilePickerOptions, PluginFilesHomeResult, PluginFilesListResult, PluginFilesTextResult, PluginFilesPickResult, PluginFileHandleStatResult, SaveBinaryPayload, SaveBinaryResult, SaveFilter,
  StorageEntry, StorageFail, StorageInfo, StorageOk, StorageRootResult, UpdateChannel, UpdateFail,
  UpdatePhase, UpdateState, VideoApiFetchResult, VideoStreamOpenResult, WebDomOpResult, WebFastTranslateResult, WebFetchResult, WebBinaryFetchResult, WebLogDetailResult,
  WebLogsOpts, WebLogsResult,
  WebPageFetchReq, WebPageFetchResult, WebPointResult, WebReadHtmlResult, WebRecordResult,
  WebScrollReq, WebScrollResult, WebSnapshotResult, WebTextResult, WebTextTarget, WebTranslatePayload, WebWaitReq, WebWaitResult,
  WebCaptureRect, WebCaptureResult,
  LanDeviceInfo, LanRequestFileOptions, LanRequestFileResult, LanServerStatus, LanUploadedFile,
  CropBoxInput, CropImageResult, PreviewCropResult, RotateImageResult,
  ScreenCaptureResult, ScreenRecordResult, ImageSavePayload, ImageSaveResult, ImageCopyResult,
  ProjectFsRequest, ProjectFsResult,
  McpCallRequest, McpCallResult,
  OcrBBox, OcrWordItem, OcrLineItem, OcrPageResult,
  CapsCacheGetResult, CapsCacheSetResult, CapsFilesCreateRequest, CapsFilesCreateResult,
  CapsFilesDeleteRequest, CapsFilesDeleteResult, CapsFilesListRequest, CapsFilesListResult,
  CapsFilesRetrieveRequest, CapsFilesRetrieveResult, CapsOcrRequest, CapsOcrResult,
  CapsSttRequest, CapsSttResult, CapsTtsRequest, CapsTtsResult,
  CapsPaddleDownloadResult, CapsPaddleModelStatus, CapsPaddlePickResult, CapsPaddleProgress,
  CapsPaddleServiceResult,
  DevConsoleOpenResult, DevLogEntry, DesignPreviewStatus,
} from '../../shared/ipc'
import type {
  PageBrowseSelectionPayload,
  PageMarkActionPayload,
  PageMarkHoverPayload,
  PageMarkLeavePayload,
  PageSelectionPayload,
  SelectionMenuExtra,
  WebSelectionPayload,
} from '../../shared/webMarks'
import type { GuestKeyPayload } from '../../shared/keyForward'

// These contract shapes live in shared/ipc.ts (shared with electron/preload.ts, see that file's header):
// The two sides previously wrote each a verbatim copy; missing one side's change did not error at compile time, it only blew up at runtime.
// Re-exported verbatim here; callers' imports of these types from src/lib/native need no change.
export type {
  SaveBinaryPayload, SaveBinaryResult,
  AttachReadResult, BaseProcessDeleteResult, CloseAction, CloseBehavior, ExamCloseReason,
  ExamOpenResult, ExportPdfPayload, ExportPdfResult, FlushItem,
  NoticeSettings, PluginDataResult, PluginEntry, PluginListResult, PluginManifest, SaveFilter,
  PluginFilePickerOptions, PluginFilesHomeResult, PluginFilesListResult, PluginFilesTextResult,
  PluginFilesPickResult, PluginFileHandleStatResult,
  StorageEntry, StorageFail, StorageInfo, StorageOk, StorageRootResult, UpdateChannel, UpdateFail,
  UpdatePhase, UpdateState, VideoApiFetchResult, VideoStreamOpenResult, WebDomOpResult, WebFastTranslateResult, WebFetchResult, WebBinaryFetchResult, WebLogDetailResult,
  WebLogsOpts, WebLogsResult,
  WebPageFetchReq, WebPageFetchResult, WebPointResult, WebReadHtmlResult, WebRecordResult,
  WebScrollReq, WebScrollResult, WebSnapshotResult, WebTextResult, WebTextTarget, WebTranslatePayload, WebWaitReq, WebWaitResult,
  WebCaptureRect, WebCaptureResult,
  LanDeviceInfo, LanRequestFileOptions, LanRequestFileResult, LanServerStatus, LanUploadedFile,
  CropBoxInput, CropImageResult, PreviewCropResult, RotateImageResult,
  ScreenCaptureResult, ScreenRecordResult, ImageSavePayload, ImageSaveResult, ImageCopyResult,
  ProjectFsRequest, ProjectFsResult,
  McpCallRequest, McpCallResult,
  OcrBBox, OcrWordItem, OcrLineItem, OcrPageResult,
  CapsCacheGetResult, CapsCacheSetResult, CapsFilesCreateRequest, CapsFilesCreateResult,
  CapsFilesDeleteRequest, CapsFilesDeleteResult, CapsFilesListRequest, CapsFilesListResult,
  CapsFilesRetrieveRequest, CapsFilesRetrieveResult, CapsOcrRequest, CapsOcrResult,
  CapsSttRequest, CapsSttResult, CapsTtsRequest, CapsTtsResult,
  CapsPaddleDownloadResult, CapsPaddleModelStatus, CapsPaddlePickResult, CapsPaddleProgress,
  CapsPaddleServiceResult,
  DevConsoleOpenResult, DevLogEntry, DesignPreviewStatus,
}

export type PluginList = PluginListResult

export type PluginSource = PluginSourceResult

export type StorageRead = { ok: true; content: string | null } | StorageFail
export type StorageYaml = { ok: true; data: unknown } | StorageFail
/** Read binary (shared by image channel and resource-library channel): a null dataUrl means the file does not exist (not an error) */
export type StorageImage = { ok: true; dataUrl: string | null } | StorageFail
export type StorageList = { ok: true; entries: StorageEntry[] } | StorageFail

export interface NativeBridge {
  isElectron: true
  platform: 'win32' | 'darwin' | 'linux'
  /** Sync proxy whitelist; each entry is `protocol//host` (see originOfBaseUrl in ai/http).
   *  The main process tightens the llm-proxy whitelist on this — no open proxy. */
  setProxyHosts(hosts: string[]): Promise<string[]>
  getProxyHosts(): Promise<string[]>
  /** Native 'save file'; title / filters change the dialog title and extension filter (export document) */
  saveText(payload: {
    suggestedName?: string
    content: string
    title?: string
    filters?: SaveFilter[]
  }): Promise<{
    ok: boolean
    canceled?: boolean
    path?: string
    error?: string
  }>
  /** Native 'save binary file' dialog (exporting the .unr goal package) */
  saveBinary(payload: SaveBinaryPayload): Promise<SaveBinaryResult>
  /** Export PDF: HTML in, PDF lands on the user-chosen path (layout in electron/main.ts file:exportPdf) */
  exportPdf(payload: ExportPdfPayload): Promise<ExportPdfResult>
  /**
   * Dropped file → absolute path.
   *
   * Since Electron 32 File.path is gone; the only replacement is webUtils in preload (unavailable to
   * the renderer), so this is just a forwarding. Returns an empty string when the path cannot be
   * obtained (not a disk file dropped in, e.g. an image from a web page).
   */
  pathForFile(file: File): string
  /**
   * Read/write for external files (those outside the data directory): paths are **absolute**,
   * only md / txt / html text kinds are admitted (see LOCAL_TEXT_EXTS in electron/storage).
   */
  local: {
    read(path: string): Promise<{ ok: true; content: string } | { ok: false; error: string }>
    /** Read a local media file (media preview tab): mime + base64 data URL */
    readMedia(path: string): Promise<{ ok: true; mime: string; dataUrl: string } | { ok: false; error: string }>
    /** Read raw bytes of any local file (node-copy generation): no extension restriction */
    readBytes(path: string): Promise<{ ok: true; mime: string; dataUrl: string } | { ok: false; error: string }>
    write(path: string, content: string): Promise<{ ok: boolean; error?: string }>
    /** Write back binary (DOCX editor save): bytes written verbatim, no utf-8 transcoding */
    writeBytes(path: string, bytes: Uint8Array): Promise<{ ok: boolean; error?: string }>
    reveal(path: string): Promise<StorageOk | StorageFail>
    ensureVimConfig?(): Promise<{ ok: boolean; path: string; created: boolean; error?: string }>
    /** Native multi-select dialog to pick several local files (second entry besides drag) */
    pick(): Promise<{ ok: boolean; canceled?: boolean; paths?: string[] }>
    /**
     * Attachment channel (files sent to the super mentor): **any extension**.
     * readAttach already classifies — image is dataUrl, text is body, the rest reports size only.
     */
    pickAttach(): Promise<{ ok: boolean; canceled?: boolean; paths?: string[] }>
    readAttach(path: string): Promise<AttachReadResult>
    /**
     * Push the list of 'open-tab local files' to the main process to mount watchers (directory-level
     * fs.watch, see electron/storage): files changed externally are pushed back via onChanged.
     */
    watch(paths: string[]): Promise<StorageOk | StorageFail>
    /** Subscribe to external file changes (argument is an absolute path); returns the unsubscribe function */
    onChanged(cb: (path: string) => void): () => void
  }

  /**
   * **External changes** to the workspace directory (project / subdirectory added, removed, or renamed
   * outside the app in the explorer): push the list of 'currently expanded directories' (absolute
   * paths) to the main process to mount watchers per directory; any change there is pushed back via
   * onChanged. Difference from the local one: no concrete path — re-listing is idempotent; receiving it
   * means 'the workspace changed', and each layer re-lists on its own (see explorer/wsChanges).
   */
  ws: {
    watch(dirs: string[]): Promise<StorageOk | StorageFail>
    /** Subscribe to workspace changes (no argument); returns the unsubscribe function */
    onChanged(cb: () => void): () => void
  }

  /**
   * Data persistence. Paths are all relative to the data root (e.g. `users/<uid>/setting.yaml`),
   * resolved by the main process which blocks out-of-bounds (see electron/storage.ts).
   */
  storage: {
    info(): Promise<StorageInfo>
    /** Switch the data root; omitted or empty string restores the default */
    setRoot(dir?: string): Promise<StorageRootResult>
    /** Native directory picker; returns only what the user chose, the caller decides whether to change anything */
    pickRoot(): Promise<{ ok: boolean; canceled?: boolean; root?: string; error?: string }>
    list(rel: string): Promise<StorageList>
    read(rel: string): Promise<StorageRead>
    write(rel: string, content: string): Promise<StorageOk | StorageFail>
    /** Write an image (content is a base64 data URL; image extensions only) */
    writeImage(rel: string, dataUrl: string): Promise<StorageOk | StorageFail>
    /** Read an image, return a base64 data URL */
    readImage(rel: string): Promise<StorageImage>
    /** Write a binary of any extension (resource library; content is a base64 data URL, no type restriction) */
    writeBinary(rel: string, dataUrl: string): Promise<StorageOk | StorageFail>
    /** Read a binary of any extension, return a base64 data URL; mime inferred from extension, octet-stream if unrecognized */
    readBinary(rel: string): Promise<StorageImage>
    /** Move a file or whole directory (used to preserve binary resources under the directory on rename) */
    move(from: string, to: string): Promise<StorageOk | StorageFail>
    /** Copy a file or whole directory (workspace drag's Ctrl branch); rejects when the target already exists */
    copy(from: string, to: string): Promise<StorageOk | StorageFail>
    remove(rel: string): Promise<StorageOk | StorageFail>
    /** Create a directory (parents created along; rejects on same-name existing, see mkdirPath in electron/storage) */
    mkdir(rel: string): Promise<StorageOk | StorageFail>
    /** Locate a file in the system file explorer; if the file does not exist, fall back to opening its parent directory */
    reveal(rel: string): Promise<StorageOk | StorageFail>
    readYaml(rel: string): Promise<StorageYaml>
    writeYaml(rel: string, data: unknown): Promise<StorageOk | StorageFail>
    readSession(): Promise<StorageYaml>
    writeSession(data: unknown): Promise<StorageOk | StorageFail>
    /** Synchronously write a batch; used before page unload, otherwise always go through the async APIs above */
    flush(items: FlushItem[]): { ok: boolean; failed: string[] }
  }
  /**
   * Plugin directory (`{root}/plugins/{uuid}/`, see electron/plugins.ts).
   *
   * The main process only 'lists / reads entry source / toggles / reads-writes data.jsonl';
   * **execution is in the renderer** (lib/plugins, Sucrase compiles main.tsx).
   */
  plugins: {
    list(): Promise<PluginList>
    /** Read one plugin's entry source; only plugins in the enabled list are read */
    read(id: string): Promise<PluginSource>
    /** Read plugins/{uuid}/data.jsonl (one JSON value per line) */
    dataRead(id: string): Promise<PluginDataResult>
    /** Append one JSON line */
    dataAppend(id: string, value: unknown): Promise<StorageOk | StorageFail>
    /** Rewrite data.jsonl in full */
    dataReplace(id: string, values: unknown[]): Promise<StorageOk | StorageFail>
    /** Read one key of the plugin KV; value omitted when absent */
    kvGet(id: string, key: string): Promise<PluginKvGetResult>
    /** Write one key of the plugin KV (atomic replacement of the whole kv.json) */
    kvSet(id: string, key: string, value: unknown): Promise<StorageOk | StorageFail>
    /** Delete one key of the plugin KV; absence counts as success too */
    kvDelete(id: string, key: string): Promise<StorageOk | StorageFail>
    /** List all keys of the plugin KV */
    kvKeys(id: string): Promise<PluginKvKeysResult>
    /** Generic HTTP request (method / headers / text body; executed by the main process) */
    http(req: PluginHttpRequest): Promise<PluginHttpResult>
    /** Plugin private files/ directory */
    filesHome(id: string): Promise<PluginFilesHomeResult>
    filesList(id: string, rel?: string): Promise<PluginFilesListResult>
    filesRead(id: string, rel: string): Promise<PluginFilesTextResult>
    filesWrite(id: string, rel: string, text: string): Promise<StorageOk | StorageFail>
    filesMkdir(id: string, rel: string): Promise<StorageOk | StorageFail>
    filesRemove(id: string, rel: string, recursive?: boolean): Promise<StorageOk | StorageFail>
    /** User-selected file handle (token, not path) */
    filesPick(id: string, opts: PluginFilePickerOptions): Promise<PluginFilesPickResult>
    filesHandleRead(id: string, token: string): Promise<PluginFilesTextResult>
    filesHandleWrite(id: string, token: string, text: string): Promise<StorageOk | StorageFail>
    filesHandleStat(id: string, token: string): Promise<PluginFileHandleStatResult>
    filesHandleRelease(id: string, token: string): Promise<StorageOk | StorageFail>
    /** Write to the system clipboard only */
    clipboardWrite(text: string): Promise<StorageOk | StorageFail>
    /** Toggle a plugin (write enabled.json); the manager immediately compiles / unloads afterward */
    setEnabled(id: string, enabled: boolean): Promise<StorageOk | StorageFail>
    /** Open the plugin directory, or a given plugin directory, in the system file explorer */
    reveal(id?: string): Promise<StorageOk | StorageFail>
    /** Create the plugin template directory in one click */
    create(name?: string): Promise<PluginCreateResult>
    /** Write the built-in unyra.d.ts template into the plugin directory */
    writeTypes(id: string): Promise<PluginWriteTypesResult>
    /** Plugin detail: node / npm / package.json scripts */
    detail(id: string): Promise<PluginEnvironmentResult>
    /** Run an npm script from package.json in one click */
    runScript(id: string, name: string): Promise<PluginScriptRunResult>
    /** npm install on the plugin detail page */
    installDeps(id: string): Promise<PluginScriptRunResult>
    /** Import an external .uxt package; installed by default but not enabled */
    installUxt(filePath: string): Promise<PluginInstallResult>
    /** Delete the plugin directory */
    delete(id: string): Promise<PluginDeleteResult>
    /** Read cookies for the plugin's dedicated webview partition (returned after the main process validates the session) */
    webviewCookies(id: string, webContentsId: number, url?: string): Promise<PluginWebViewCookiesResult>
  }
  window: {
    minimize(): void
    toggleMaximize(): void
    close(): void
    isMaximized(): Promise<boolean>
    /** Open / reopen DevTools (if already open, close then open to guarantee it floats to the top) */
    devtools(): void
    /** Subscribe to maximized-state changes; returns the unsubscribe function */
    onMaximizeChange(cb: (maximized: boolean) => void): () => void
    /** Beep (api.tiktok): Electron beep */
    beep(): void
    /**
     * Capture a region of the window content (used by api.ui.screenshot): rect is a CSS pixel rect
     * relative to the window content area, omitted to capture the whole window; returns a PNG data URL.
     */
    capture(rect?: { x: number; y: number; width: number; height: number }): Promise<{
      ok: boolean
      dataUrl?: string
      error?: string
    }>
    /** logo.svg source (drawn as the shell icon at runtime, see lib/appIcon) */
    logoSource(): Promise<string>
    /** Set the renderer-drawn PNG as the window (taskbar) and tray icon */
    setAppIcon(dataUrl: string): Promise<boolean>
    /**
     * Tray only: icon + unread count/sender. At count=0 the main process clears the red dot and restores
     * the plain tooltip. The tray icon is drawn in the renderer (the main process has no canvas), same
     * PNG data URL convention as setAppIcon.
     */
    setTrayUnread(payload: {
      icon: string
      count: number
      entries: Array<{ name: string; count: number }>
    }): Promise<boolean>
    /** One system-level notification (Windows toast): clicking brings the main window to the foreground. Used by guard warnings and circuit breakers */
    notify(payload: { title: string; body?: string }): Promise<{ ok: boolean; error?: string }>
    /** Main window 'flash-to-top': pinned above but not stealing focus; released on focus or timeout. Used by the guard's distraction warning */
    flashTop(): void
    /** Get the name of the app currently focused by the system (for focus-mode guard) */
    getFocusedApp(): Promise<string>
  }
  /**
   * The **main-window side** of the exam window. The exam window is a second BrowserWindow loading the
   * same render product (`?examWindow=1` branch); the main process only opens the window and forwards,
   * **it does not interpret the payload**.
   *
   * Split of duties: the main window is the sole data owner (answers, answer order, screen-switch
   * records, grading all persist there); the exam window only sends events and receives state.
   */
  examHost: {
    /**
     * Open the exam window; if already open, focus it and return `reused: true` (one globally). The
     * payload is re-sent once after page load, but **delivery is not guaranteed** — the safe approach is
     * to push one yourself after getting `{ ok: true }`, or wait for the exam UI to emit a 'ready'.
     */
    open(payload: unknown): Promise<ExamOpenResult>
    /** Push the current state to the exam window (shape agreed by the two sides; the main process does not read it) */
    push(payload: unknown): void
    /** Request closing the exam window; closing via this path does not pop a confirmation */
    close(): void
    /** Subscribe to events sent by the exam window; returns the unsubscribe function */
    onEvent(cb: (payload: unknown) => void): () => void
    /** Subscribe to 'exam window closed' (any reason); returns the unsubscribe function */
    onClosed(cb: (info: { reason: string }) => void): () => void
    /** Crop the handwritten answer image (clockwise rotation correction supported) */
    cropImage?(payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<CropImageResult>
    /** Crop pre-check (draw a red box on the original and report it back) */
    previewCrop?(payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<PreviewCropResult>
    /** Rotate the whole handwritten answer sheet clockwise */
    rotateSheet?(payload: { imagePath: string; degrees: number }): Promise<RotateImageResult>
  }
  /**
   * The **exam-window side** of the exam window: it can only send events, receive state, request
   * fullscreen, and allow close; **no channel can write disk** — data all persists back to the main
   * window.
   */
  examGuest: {
    /** Send an event to the main window (start exam, answer, submit…) */
    emit(payload: unknown): void
    /** Get the initial state cached by the main process */
    getInitialState?(): Promise<unknown>
    /** Subscribe to state pushed by the main window; returns the unsubscribe function */
    onState(cb: (payload: unknown) => void): () => void
    /**
     * The user tried to close the window (system close key / Alt+F4 / exit button in the UI). The main
     * process has already blocked the default behavior — whether to pop 'confirm abandon' is up to the
     * exam UI itself (the main process does not know whether this session has started).
     */
    onConfirmClose(cb: () => void): () => void
    /** Fullscreen after exam starts (pass false to exit fullscreen) */
    setFullscreen(on: boolean): void
    /** Allow close after 'confirm abandon / submitted'; afterward the UI calls window.close() itself */
    allowClose(): void
    /** Crop the handwritten answer image (clockwise rotation correction supported) */
    cropImage?(payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<CropImageResult>
    /** Crop pre-check (draw a red box on the original and report it back) */
    previewCrop?(payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<PreviewCropResult>
    /** Rotate the whole handwritten answer sheet clockwise */
    rotateSheet?(payload: { imagePath: string; degrees: number }): Promise<RotateImageResult>
  }
  /**
   * Dev console (independent BrowserWindow, `?devConsole=1` branch): open on the main-window side,
   * logs / onEntry on the console-window side. Logs are buffered in the main process, so opening late
   * can still replay earlier logs.
   */
  devConsole: {
    /** Open the independent console window; if already open, focus it and return reused */
    open(): Promise<DevConsoleOpenResult>
    /** Current log snapshot (readable by the console window only) */
    logs(): Promise<DevLogEntry[]>
    /** Subscribe to live logs; returns the unsubscribe function */
    onEntry(cb: (entry: DevLogEntry) => void): () => void
  }
  /** Built-in HTTP service for design preview (read-only scan of doc-design; open the preview canvas in a browser) */
  designPreview: {
    status(): Promise<DesignPreviewStatus>
    ensure(): Promise<DesignPreviewStatus>
  }
  /**
   * Model capabilities (TTS / STT / OCR / Files API, Settings → Model → Capability integration).
   * Same contract as electron/preload.ts (the renderer cannot import main-process files, so each side
   * declares a copy); network calls run in the main process, and the engine field is read from config
   * and passed in by the renderer.
   */
  caps: {
    ocr(req: CapsOcrRequest): Promise<CapsOcrResult>
    tts(req: CapsTtsRequest): Promise<CapsTtsResult>
    /** Speech recognition on one 16 kHz mono PCM segment (DeepSeek ASR / local /audio/transcriptions) */
    stt(req: CapsSttRequest): Promise<CapsSttResult>
    /** Result cache (the 'do not pay twice' layer for metered capabilities; key generated by hashKey in src/lib/capsCache) */
    cacheGet(key: string): Promise<CapsCacheGetResult>
    cacheSet(key: string, value: unknown): Promise<CapsCacheSetResult>
    filesList(req: CapsFilesListRequest): Promise<CapsFilesListResult>
    filesCreate(req: CapsFilesCreateRequest): Promise<CapsFilesCreateResult>
    filesRetrieve(req: CapsFilesRetrieveRequest): Promise<CapsFilesRetrieveResult>
    filesDelete(req: CapsFilesDeleteRequest): Promise<CapsFilesDeleteResult>
    /** PaddleOCR-VL-1.8 local model: choose directory, query status, resume download, start/stop the local service */
    paddle: {
      pickDir(): Promise<CapsPaddlePickResult>
      status(dir: string): Promise<CapsPaddleModelStatus>
      download(dir: string): Promise<CapsPaddleDownloadResult>
      start(dir: string): Promise<CapsPaddleServiceResult>
      stop(): Promise<CapsPaddleServiceResult>
      cancel(): Promise<boolean>
      onProgress(cb: (p: CapsPaddleProgress) => void): () => void
    }
  }
  /**
   * Auto update: read status, manual check, install, view release page.
   * When the download starts and whether it can install are both decided by the main process; no
   * switch here.
   */
  update: {
    state(): Promise<UpdateState>
    check(): Promise<UpdateState>
    /** Download the newly found version (when auto-update is off, the user clicks themselves) */
    download(): Promise<UpdateState>
    /** Automatically check and download updates (global setting, follows the machine) */
    getAuto(): Promise<boolean>
    setAuto(value: boolean): Promise<boolean>
    /** Current update channel (stable release / beta preview, global setting, follows the machine) */
    getChannel(): Promise<UpdateChannel>
    /** Switch update channel; the main process re-determines once under the new policy immediately, returning the persisted effective value */
    setChannel(value: UpdateChannel): Promise<UpdateChannel>
    install(): Promise<{ ok: boolean }>
    openRelease(): Promise<boolean>
    /** Subscribe to status changes; returns the unsubscribe function */
    onState(cb: (state: UpdateState) => void): () => void
  }
  /**
   * On-device state of the remote notice (whether to auto-popup, the version when last shown, which
   * ids were read). Like close behavior it is a 'follows the machine' global setting (global.yaml in
   * appdata); this layer only reads/writes, keeps no copy itself — the full decision logic is in
   * src/lib/notice.ts.
   */
  notice: {
    get(): Promise<NoticeSettings>
    /** Merge-change by field (only the passed-in items are changed) */
    set(patch: Partial<NoticeSettings>): Promise<NoticeSettings>
    /** Read the cached notice image (return a base64 data URL; null if uncached) */
    getCachedImage?(url: string): Promise<string | null>
    /** Write the notice image cache */
    cacheImage?(url: string, dataUrl: string): Promise<boolean>
    /** Clear the notice image cache */
    clearImageCache?(): Promise<boolean>
  }
  /**
   * Shell behavior: close policy and tray.
   * The policy is held by the main process (global.yaml in appdata); this layer only reads/writes,
   * keeps no copy itself.
   */
  shell: {
    getCloseBehavior(): Promise<CloseBehavior>
    setCloseBehavior(value: CloseBehavior): Promise<CloseBehavior>
    /** Answer the close prompt; when remember is true, store this choice as the policy */
    decideClose(action: CloseAction, remember: boolean): Promise<{ ok: boolean; behavior: CloseBehavior }>
    /** Open a URL in the system browser (http / https / mailto); protocol check is in the main process */
    openExternal(url: string): Promise<boolean>
    /** Collapse into the tray immediately */
    hideToTray(): void
    /** Subscribe to the main process's close prompt (only arrives when policy is 'ask'); returns the unsubscribe function */
    onCloseRequested(cb: () => void): () => void
  }
  /**
   * Fetch a web page: the main process takes the bytes (the renderer is bound by same-origin policy and
   * cannot fetch arbitrary sites).
   *
   * Only this one method, and **read-only**: no cookie, no local credentials; hard caps on size and
   * time; local and intranet addresses are all rejected (check in electron/web-core). Body extraction
   * happens in the renderer (see lib/web).
   */
  web: {
    fetch(url: string): Promise<WebFetchResult>
    /** Fetch a network binary (image / PDF, bytes over IPC as a base64 data URL); the byte-fetch channel for api.see (see learn/see) */
    fetchBinary(url: string): Promise<WebBinaryFetchResult>
    /**
     * Capture an image by guest webContents id (see electron/app/webSession/sessionCapture).
     * The main process forces a frame via CDP, so hidden/background pages can be captured too; rect is
     * CSS pixels relative to the page viewport.
     */
    capture(wcId: number, rect?: WebCaptureRect): Promise<WebCaptureResult>
  }
  /**
   * Video study (experimental): the source plugin's two channels (see shared/ipc notes and
   * electron/video-net). fetch is a plugin API request (read-only GET + anti-leech headers);
   * openStream registers the media stream in the main process in exchange for a media-relay:// relay
   * address — it must be re-registered before every playback (signed stream addresses expire).
   */
  video: {
    fetch(url: string, headers?: Record<string, string>): Promise<VideoApiFetchResult>
    openStream(url: string, headers?: Record<string, string>): Promise<VideoStreamOpenResult>
  }
  /**
   * Web tabs / agent browser (see src/components/learn/workspace and electron/app/webSession).
   * All three are main-process push, renderer receive: onOpenTab — a web popup / target=_blank tab to
   * open (wcId looks up which agent the guest belongs to; on a match it lands in that agent-scoped
   * browser tab, otherwise a user tab is opened);
   * onGuestKey — an app shortcut pressed while focus is in the web page: the whole combo (including
   * Ctrl/Alt/Shift/Win), the renderer synthesizes a same-modifier KeyboardEvent onto window, and the
   * shortcut module claims it as usual;
   * setForwardKeys — the reverse step: push the 'currently registered bindings' to the main process,
   * which decides which combos to intercept from the web page (see shared/keyForward);
   * onGuestInput — pointer events in the guest (reported by electron/guestPreload), and the renderer
   * synthesizes a bubbling PointerEvent on the <webview> element accordingly. Returns the unsubscribe
   * function.
   */
  browser: {
    onOpenTab(cb: (url: string, wcId?: number) => void): () => void
    setForwardKeys(combos: string[]): void
    onGuestKey(cb: (key: GuestKeyPayload) => void): () => void
    /**
     * 'Double-clicked a bare modifier key' (Shift / Control) in the web tab: these two interactions
     * are not shortcuts; the guest preload counts them in the page and reports back (see src/lib/doubleMod).
     * Returns the unsubscribe function.
     */
    onGuestDoubleMod(cb: (kind: 'Shift' | 'Control') => void): () => void
    /**
     * The web tab was closed / the page navigated away: held-down keys there never get keyup, so the
     * host must finish all 'held down' state, otherwise that combo stays unpressed afterward. Returns
     * the unsubscribe function.
     */
    onGuestResetKeys(cb: () => void): () => void
    onGuestInput(
      cb: (p: { wcId: number; type: string; button: number; buttons: number; x: number; y: number }) => void,
    ): () => void
    /** Subscribe to translation commands from the context menu */
    onTranslate(cb: (payload: WebTranslatePayload) => void): () => void
    /** An built-in annotation item clicked in the page context menu (mark / annotate / know): data lands on the node, drawn in the page */
    onWebSelection(cb: (payload: WebSelectionPayload) => void): () => void
    /** Selection change: entry for plugin page:selection (reported on every selection, tabs identified by wcId) */
    onSelectionChange(cb: (p: PageSelectionPayload) => void): () => void
    /** Button on the annotation card (owner / markId / actionId; the built-in annotation's 'edit' goes here too) */
    onMarkAction(cb: (p: PageMarkActionPayload) => void): () => void
    /** Guest mark hovered / pointer left: rect in guest viewport coords; render layer places the shared GlossPanel */
    onMarkHover(cb: (p: PageMarkHoverPayload) => void): () => void
    onMarkLeave(cb: (p: PageMarkLeavePayload) => void): () => void
    /** Guest selection snapshot / clear for the host-rendered browse-layer menu */
    onBrowseSelection(cb: (p: PageBrowseSelectionPayload) => void): () => void
    /** Guest blank-area click: dismiss the host-rendered browse-layer tip */
    onBrowseDismiss(cb: (p: { wcId: number }) => void): () => void
    /** Renderer → main process: which items the plugin wants added to the selection menu (the main process reinjects all guests) */
    setPluginSelectionItems(items: SelectionMenuExtra[]): void
    /**
     * Right-clicked 'generate node' in the page: turn this guest (tab looked up by wcId) into a card on
     * the topology graph. The menu itself is injected and self-drawn in the page
     * (electron/app/webSession/guestMenu); the card-drop step returns to the renderer.
     */
    onPageMakeNode(cb: (wcId: number) => void): () => void
    /** Fast-translate one piece or short text (free public endpoint) */
    fastTranslate(text: string, targetLang?: string): Promise<WebFastTranslateResult>
    /** Page snapshot: Accessibility tree → list of interactive elements with refs (browser.* 'see' channel) */
    snapshot(wcId: number): Promise<WebSnapshotResult>
    /** Scroll the page to the target element and highlight it (browser.point) */
    point(wcId: number, target: { ref: number } | { selector: string }): Promise<WebPointResult>
    /** Controlled DOM operation on a snapshot ref (browser.dom): fixed function + value argument */
    domOp(wcId: number, ref: number, op: string, arg?: string): Promise<WebDomOpResult>
    /** Take the whole page DOM HTML (renderer runs the same markdown pipeline as webFetch, browser.read) */
    readHtml(wcId: number): Promise<WebReadHtmlResult>
    /** Tab log list (folded and deduped, see shared/webLogs): browser.logs */
    logs(wcId: number, opts?: WebLogsOpts): Promise<WebLogsResult>
    /** Single log detail (full headers/stack/response body): browser.logDetail */
    logDetail(wcId: number, seq: number, opts?: { maxBody?: number }): Promise<WebLogDetailResult>
    /** HTTP sent directly from page context (inherits tab login state; {reqId} replays the captured request): browser.fetch */
    pageFetch(wcId: number, req: WebPageFetchReq): Promise<WebPageFetchResult>
    /** Log recording (start pins the watermark / stop returns the interval list): browser.record */
    record(wcId: number, action: 'start' | 'stop', opts?: WebLogsOpts): Promise<WebRecordResult>
    /** Region text (rendered innerText, taken by ref/selector): browser.text */
    text(wcId: number, target: WebTextTarget): Promise<WebTextResult>
    /** Scroll the page (by/to/ref): browser.scroll */
    scroll(wcId: number, req: WebScrollReq): Promise<WebScrollResult>
    /** Wait until a condition holds (selector/text/urlIncludes/networkIdle/load): browser.waitFor */
    waitFor(wcId: number, req: WebWaitReq): Promise<WebWaitResult>
  }
  /**
   * Basic real filesystem and controlled system process (files.* / process.*).
   * Protected by target directory and user-permission whitelist.
   */
  files: {
    read(path: string, opts?: { encoding?: 'utf8' | 'base64' | 'binary'; maxBytes?: number; offset?: number }): Promise<BaseFileReadResult>
    write(path: string, content: string, opts?: { encoding?: 'utf8' | 'base64'; overwrite?: boolean }): Promise<BaseFileWriteResult>
    edit(path: string, opts?: BaseFileEditOpts): Promise<BaseFileEditResult>
    list(path?: string, opts?: { trusted?: boolean }): Promise<BaseFileListResult>
    stat(path: string, opts?: { trusted?: boolean }): Promise<BaseFileStatResult>
    mkdir(path: string): Promise<BaseFileOpResult>
    copy(from: string, to: string, opts?: { overwrite?: boolean }): Promise<BaseFileOpResult>
    move(from: string, to: string): Promise<BaseFileOpResult>
    delete(path: string): Promise<BaseFileOpResult>
    onChanged?(cb: (payload: { path: string; action: string; content?: string }) => void): () => void
  }
  process: {
    create(opts: BaseProcessCreateOpts): Promise<BaseProcessCreateResult>
    start(process_id: string): Promise<BaseProcessStartResult>
    status(process_id: string): Promise<BaseProcessStatusResult>
    output(process_id: string, opts?: { offset?: number; reset?: boolean }): Promise<BaseProcessOutputResult>
    wait(process_id: string, opts?: BaseProcessWaitOpts): Promise<BaseProcessWaitResult>
    run(opts: BaseProcessRunOpts): Promise<BaseProcessRunResult>
    stop(process_id: string, opts?: { timeoutMs?: number; force?: boolean }): Promise<BaseProcessStopResult>
    list(): Promise<BaseProcessListResult>
    get(process_id: string): Promise<BaseProcessGetResult>
    delete(process_id: string): Promise<BaseProcessDeleteResult>
    onData?(cb: (payload: { process_id: string; text: string; stream: 'stdout' | 'stderr' }) => void): () => void
    onExit?(cb: (payload: { process_id: string; exitCode: number | null; signal: string | null }) => void): () => void
  }
  /** MCP client (stdio subprocess / Streamable HTTP): see shared/ipc/mcp */
  mcp: {
    call(req: McpCallRequest): Promise<McpCallResult>
  }
  /**
   * File operations on project node paths (declared = authorized): the request carries this round's
   * allowed roots (absolute paths of declared project roots, read live by the renderer); the main
   * process verifies the path lands inside a root before executing.
   * See ProjectFsRequest in shared/ipc and electron/base/projectFiles.
   */
  projectFs(req: ProjectFsRequest): Promise<ProjectFsResult>
  /** System directory picker: choose one real path for a project node (cancel returns { canceled: true, path: null }) */
  pickProjectDirectory(): Promise<{ canceled: boolean; path: string | null }>
  base?: {
    files: {
      read(path: string, opts?: { encoding?: 'utf8' | 'base64' | 'binary'; maxBytes?: number; offset?: number }): Promise<BaseFileReadResult>
      write(path: string, content: string, opts?: { encoding?: 'utf8' | 'base64'; overwrite?: boolean }): Promise<BaseFileWriteResult>
      edit(path: string, opts?: BaseFileEditOpts): Promise<BaseFileEditResult>
      list(path?: string, opts?: { trusted?: boolean }): Promise<BaseFileListResult>
      stat(path: string, opts?: { trusted?: boolean }): Promise<BaseFileStatResult>
      mkdir(path: string): Promise<BaseFileOpResult>
      copy(from: string, to: string, opts?: { overwrite?: boolean }): Promise<BaseFileOpResult>
      move(from: string, to: string): Promise<BaseFileOpResult>
      delete(path: string): Promise<BaseFileOpResult>
      onChanged?(cb: (payload: { path: string; action: string; content?: string }) => void): () => void
    }
    process: {
      create(opts: BaseProcessCreateOpts): Promise<BaseProcessCreateResult>
      start(process_id: string): Promise<BaseProcessStartResult>
      status(process_id: string): Promise<BaseProcessStatusResult>
      output(process_id: string, opts?: { offset?: number; reset?: boolean }): Promise<BaseProcessOutputResult>
      wait(process_id: string, opts?: BaseProcessWaitOpts): Promise<BaseProcessWaitResult>
      run(opts: BaseProcessRunOpts): Promise<BaseProcessRunResult>
      stop(process_id: string, opts?: { timeoutMs?: number; force?: boolean }): Promise<BaseProcessStopResult>
      list(): Promise<BaseProcessListResult>
      get(process_id: string): Promise<BaseProcessGetResult>
      delete(process_id: string): Promise<BaseProcessDeleteResult>
      onData?(cb: (payload: { process_id: string; text: string; stream: 'stdout' | 'stderr' }) => void): () => void
      onExit?(cb: (payload: { process_id: string; exitCode: number | null; signal: string | null }) => void): () => void
    }
    mcp: {
      call(req: McpCallRequest): Promise<McpCallResult>
    }
    }
  lan?: {
    startServer(port?: number): Promise<LanServerStatus>
    stopServer(): Promise<boolean>
    getStatus(): Promise<LanServerStatus>
    setSelectedIp(ip: string): Promise<LanServerStatus>
    getQrDataUrl(ip?: string): Promise<string>
    requestDeviceFile(options?: LanRequestFileOptions): Promise<LanRequestFileResult>
    cancelRequests?(reason?: string): Promise<void>
    openFile(filePath: string): Promise<void>
    showInFolder(filePath: string): Promise<void>
    onStatusChange(cb: (status: LanServerStatus) => void): () => void
    onFileReceived(cb: (file: LanUploadedFile) => void): () => void
    onDevicesChange(cb: (devices: LanDeviceInfo[]) => void): () => void
  }
  tools?: {
    captureScreen(): Promise<ScreenCaptureResult>
    openScreenshot?(): Promise<{ ok: boolean; error?: string }>
    /** Sync the current screenshot shortcut to the system-level hotkey helper; no such method in WebUI/non-Electron */
    setScreenshotShortcut?(combo: string): Promise<{ ok: boolean; error?: string }>
    getScreenshotImage?(): Promise<string | null>
    getScreenshotSystemRects?(): Promise<Array<{ x: number; y: number; width: number; height: number }>>
    onScreenshotUpdate?(cb: (payload: { imageSrc: string; systemRects?: Array<{ x: number; y: number; width: number; height: number }> }) => void): () => void
    notifyScreenshotReady?(): void
    closeScreenshot?(): void
    confirmScreenshot?(dataUrl: string): Promise<ImageCopyResult>
    pinScreenshot?(pinnedItem: unknown): void
    saveScreenshot?(payload: ImageSavePayload): Promise<ImageSaveResult>
    getPinData?(id: string): Promise<any>
    closePin?(id: string): void
    copyPin?(id: string): Promise<ImageCopyResult>
    /** Read back and switch the input method (keyboard layout HKL): used to switch to English in Vim normal mode; absent in WebUI/non-win32 */
    imeGetActive?(): Promise<number | null>
    imeSetActive?(hkl: number): Promise<boolean>
    savePin?(id: string): Promise<ImageSaveResult>
    notifyPinReady?(id: string): void
    movePin?(id: string, dx: number, dy: number): void
    zoomPin?(id: string, zoomFactor: number): void
    copyImage(dataUrl: string): Promise<ImageCopyResult>
    saveImage(payload: ImageSavePayload): Promise<ImageSaveResult>
    startRecord?(): Promise<ScreenRecordResult>
    onPinnedScreenshot?(cb: (item: unknown) => void): () => void
  }
}

declare global {
  interface Window {
    unyraNative?: NativeBridge
    mojiNative?: NativeBridge
  }
}

/**
 * Take the bridge. **This is the only place in this file touching the native bridge** (everything else
 * is a type declaration): prefer window.unyraNative (legacy-compatible with window.mojiNative).
 * Thus in environments missing a bridge, such as 'running tests in a browser', this actionable prompt
 * appears only when a native capability is actually called; importing this module does not throw.
 */
import { createWebNativeBridge } from './nativeBridgeWeb'

let webBridgeInstance: NativeBridge | null = null

export const native = (): NativeBridge => {
  if (typeof window !== 'undefined') {
    const bridge = window.unyraNative ?? window.mojiNative
    if (bridge) return bridge
    // In a plain web browser environment, initialize the web bridge adapter automatically
    webBridgeInstance ??= createWebNativeBridge()
    return webBridgeInstance
  }
  throw new Error(
    t('未检测到原生或 Web 桥运行环境：请启动桌面客户端或本地 Web 服务。'),
  )
}

/** Whether running inside the Electron native client container */
export const isElectron = (): boolean =>
  typeof window !== 'undefined' && !!(window.unyraNative || window.mojiNative)

/** Whether running in plain browser (WebUI) mode */
export const isWeb = (): boolean =>
  typeof window !== 'undefined' && !window.mojiNative

/** Judge whether the current runtime is macOS (platform inside the Electron shell, userAgent in the browser) */
export const isMac = (): boolean => {
  if (isElectron()) {
    return window.mojiNative?.platform === 'darwin'
  }
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)
}

