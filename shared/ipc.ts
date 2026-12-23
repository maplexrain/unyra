/**
 * IPC contract types shared by the renderer and the main process — one copy, not two.
 *
 * These shapes used to be written twice, verbatim: once in `electron/preload.ts` (the shapes the
 * main process exposes) and once in `src/lib/native.ts` (the preload shapes the renderer sees),
 * with further copies in electron/runner.ts, electron/plugins.ts and electron/storage/**.
 * Changing one side did not fail the build; it failed at runtime. So the single copy lives here and
 * every other file `import type`s from here and re-exports it unchanged (callers keep their import
 * paths).
 *
 * Three rules:
 * - **Types and interfaces only**, no runtime values: the renderer and the main process both import
 *   this file, so a value would drag one side's implementation into the other's bundle.
 * - Channel-name strings (`'storage:read'` and the like) stay in their implementations — they are
 *   implementation detail, not contract shape.
 * - The 'who uses it' line above each type names both cross-process ends; read both before
 *   changing a field.
 *
 * The contract bodies are split by channel group into ./ipc/ (browser / browserLogs / storage /
 * plugins / capabilities / nativeExport / fetch / update / exam / fs / process / mcp / notice /
 * video / screen). This file only **re-exports them verbatim** (`export type { ... } from`, and the
 * LAN section stays `export * from './lan'`) — not one line of caller code has to change.
 */

/* ---------- Built-in browser (webview page tabs) ---------- */
export type {
  WebSnapshotElement,
  WebSnapshotResult,
  WebPointResult,
  WebDomOpResult,
  WebReadHtmlResult,
  TranslationEngine,
  WebTranslatePayload,
  WebFastTranslateResult,
  WebCaptureRect,
  WebCaptureResult,
} from './ipc/browser'

/* ---------- Tab logs and direct requests (browser.logs / logDetail / fetch / record, see shared/webLogs) ---------- */
export type {
  WebLogsOpts,
  WebLogsResult,
  WebLogDetailResult,
  WebPageFetchReq,
  WebPageFetchResult,
  WebTextTarget,
  WebTextResult,
  WebScrollReq,
  WebScrollResult,
  WebWaitReq,
  WebWaitResult,
  WebRecordResult,
} from './ipc/browserLogs'

/* ---------- Window shell / persistence (including the shared write results) ---------- */
export type {
  CloseBehavior,
  CloseAction,
  StorageInfo,
  RootRisk,
  StorageEntry,
  FlushItem,
  StorageFail,
  StorageOk,
  StorageRootResult,
} from './ipc/storage'

/* ---------- Plugin directory ({root}/plugins/) ---------- */
export type {
  PluginCreateResult,
  PluginDataResult,
  PluginEntry,
  PluginListResult,
  PluginManifest,
  PluginSourceFile,
  PluginSourceResult,
  PluginWriteTypesResult,
  PluginWebViewCookie,
  PluginWebViewCookiesResult,
  PluginScript,
  PluginEnvironment,
  PluginEnvironmentResult,
  PluginScriptRunResult,
  PluginDeleteResult,
  PluginInstallResult,
  PluginPermission,
  PluginKvGetResult,
  PluginKvKeysResult,
  PluginHttpMethod,
  PluginHttpRequest,
  PluginHttpResult,
  PluginFileEntry,
  PluginFilePickerOptions,
  PluginFileHandleInfo,
  PluginFilesHomeResult,
  PluginFilesListResult,
  PluginFilesTextResult,
  PluginFilesPickResult,
  PluginFileHandleStatResult,
} from './ipc/plugins'

/* ---------- Model capabilities (TTS / STT / OCR / Files API, see electron/capabilities) ----------
 * The voice / TTS model-download contracts of the old plugin era retired with the local inference
 * stack; PaddleOCR-VL-1.8's model directory and download contracts live in capabilities.
 * The OCR text-layer shapes (OcrLineItem and friends) are merged into capabilities as one copy.
 */
export type {
  OcrBBox,
  OcrWordItem,
  OcrLineItem,
  OcrPageResult,
  CapsDeepseekEngine,
  CapsLocalEngine,
  CapsSystemEngine,
  CapsPaddleEngine,
  CapsEngine,
  CapsPaddleFileStatus,
  CapsPaddleModelStatus,
  CapsPaddleRuntimeStatus,
  CapsPaddleServiceState,
  CapsPaddleServiceStatus,
  CapsPaddlePickResult,
  CapsPaddleDownloadResult,
  CapsPaddleServiceResult,
  CapsPaddleProgress,
  CapsOcrPurpose,
  CapsOcrRequest,
  CapsOcrResult,
  CapsTtsRequest,
  CapsTtsResult,
  CapsSttRequest,
  CapsSttResult,
  CapsCacheGetResult,
  CapsCacheSetResult,
  CapsFilePurpose,
  CapsFileEntry,
  CapsFilesCreateRequest,
  CapsFilesCreateResult,
  CapsFilesListRequest,
  CapsFilesListResult,
  CapsFilesDeleteRequest,
  CapsFilesDeleteResult,
  CapsFilesRetrieveRequest,
  CapsFilesRetrieveResult,
} from './ipc/capabilities'

/* ---------- Native import / export ---------- */
export type {
  SaveFilter,
  SaveBinaryPayload,
  SaveBinaryResult,
  ExportPdfPayload,
  ExportPdfResult,
} from './ipc/nativeExport'

/* ---------- Attachments / page fetching ---------- */
export type { AttachReadResult, WebFetchResult, WebBinaryFetchResult } from './ipc/fetch'

/* ---------- Base filesystem and project:fs ---------- */
export type {
  BaseFileEntry,
  BaseFileStat,
  BaseFileReadResult,
  BaseFileWriteResult,
  BaseFileEditOpts,
  BaseFileEditResult,
  BaseFileListResult,
  BaseFileStatResult,
  BaseFileOpResult,
  ProjectFsOp,
  ProjectFsRequest,
  ProjectFsResult,
} from './ipc/fs'

/* ---------- MCP (Model Context Protocol client) ---------- */
export type {
  McpTransportKind,
  McpServerConfig,
  McpToolInfo,
  McpResourceInfo,
  McpPromptInfo,
  McpMethod,
  McpCallRequest,
  McpCallResult,
} from './ipc/mcp'

/* ---------- base.process (process management) ---------- */export type {
  BaseProcessCreateOpts,
  BaseProcessInfo,
  BaseProcessCreateResult,
  BaseProcessStartResult,
  BaseProcessStatusResult,
  BaseProcessOutputResult,
  BaseProcessStopResult,
  BaseProcessDeleteResult,
  BaseProcessListResult,
  BaseProcessGetResult,
  BaseProcessWaitOpts,
  BaseProcessWaitResult,
  BaseProcessRunOpts,
  BaseProcessRunResult,
} from './ipc/process'

/* ---------- Announcements (local state of remote notices) ---------- */
export type { NoticeSettings, NoticeTranslationEntry } from './ipc/notice'

/* ---------- Video learning (experimental) ---------- */
export type { VideoApiFetchResult, VideoStreamOpenResult } from './ipc/video'

/* ---------- Exam window ---------- */
export type {
  ExamOpenResult,
  ExamCloseReason,
  CropBoxInput,
  CropImageResult,
  PreviewCropResult,
  RotateImageResult,
} from './ipc/exam'

/* ---------- Auto update ---------- */
export type {
  UpdateChannel,
  UpdateSpeedTestResult,
  UpdatePhase,
  UpdateFail,
  UpdateState,
} from './ipc/update'

/* ---------- Developer console (main process + main-window renderer logs) ---------- */
export type {
  DevLogSource,
  DevLogLevel,
  DevLogEntry,
  DevConsoleOpenResult,
} from './ipc/devConsole'

/* ---------- Design preview built-in HTTP server ---------- */
export type { DesignPreviewStatus } from './ipc/designPreview'

/* ---------- LAN interconnect and file transfer service ---------- */
export * from './lan'

/* ---------- LAN link pairing and authenticated requests ---------- */
export * from './link'

/* ---------- Screenshot and screen recording tools ---------- */
export type {
  ScreenCaptureResult,
  ScreenRecordResult,
  ImageSavePayload,
  ImageSaveResult,
  ImageCopyResult,
} from './ipc/screen'
