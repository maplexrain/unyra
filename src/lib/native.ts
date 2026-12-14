/**
 * 原生桥：preload 通过 contextBridge 注入的 `window.mojiNative` 的渲染层入口。
 *
 * 它不属于 AI 层——窗口控制、原生对话框、数据落盘都走这里，因此单独放在 lib 下。
 * `ai/http.ts` 会把它转出去，既有引用路径（`native()` / `isElectron()`）保持不变。
 *
 * 应用必须跑在 Electron 里：拿不到桥即视为启动环境不对（比如直接在浏览器里打开
 * dist/index.html），当场给出可操作的提示，而不是让后续调用各报各的错。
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
  PageMarkActionPayload,
  PageSelectionPayload,
  SelectionMenuExtra,
  WebSelectionPayload,
} from '../../shared/webMarks'
import type { GuestKeyPayload } from '../../shared/keyForward'

// 这些契约形状统一在 shared/ipc.ts（与 electron/preload.ts 共用一份，见该文件顶部）：
// 两边原先各写一遍、逐字重复，漏改一侧不会编译报错，只会在运行时炸。
// 这里按原样转出去，外部从 src/lib/native 引这些类型的写法不用改。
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
/** 读二进制（图片通道与资源库通道共用）：dataUrl 为 null 表示文件不存在（不算错误） */
export type StorageImage = { ok: true; dataUrl: string | null } | StorageFail
export type StorageList = { ok: true; entries: StorageEntry[] } | StorageFail

export interface NativeBridge {
  isElectron: true
  platform: 'win32' | 'darwin' | 'linux'
  /** 同步代理白名单；每一项是 `协议//host`（见 ai/http 的 originOfBaseUrl）。
   *  主进程据此收紧 llm-proxy 白名单——不做开放代理。 */
  setProxyHosts(hosts: string[]): Promise<string[]>
  getProxyHosts(): Promise<string[]>
  /** 原生「保存文件」；title / filters 换对话框的标题与扩展名过滤（导出文档用） */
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
  /** 原生「保存二进制文件」对话框（导出 .unr 目标包用） */
  saveBinary(payload: SaveBinaryPayload): Promise<SaveBinaryResult>
  /** 导出 PDF：HTML 进，PDF 落在用户选的路径上（排版见 electron/main.ts 的 file:exportPdf） */
  exportPdf(payload: ExportPdfPayload): Promise<ExportPdfResult>
  /**
   * 拖进来的文件 → 绝对路径。
   *
   * Electron 32 起 File.path 被删掉了，唯一替代是 preload 里的 webUtils（渲染层用不了），
   * 因此这里只是一个转发。拿不到路径时返回空串（拖进来的不是磁盘文件，如网页里的一张图）。
   */
  pathForFile(file: File): string
  /**
   * 外部文件（不在数据目录里的那些）的读写：路径是**绝对路径**，
   * 只放行 md / txt / html 这几种文本（见 electron/storage 的 LOCAL_TEXT_EXTS）。
   */
  local: {
    read(path: string): Promise<{ ok: true; content: string } | { ok: false; error: string }>
    /** 读本地媒体文件（多媒体预览页签用）：mime + base64 data URL */
    readMedia(path: string): Promise<{ ok: true; mime: string; dataUrl: string } | { ok: false; error: string }>
    /** 读任意本地文件的原始字节（生成节点复制用）：不限扩展名 */
    readBytes(path: string): Promise<{ ok: true; mime: string; dataUrl: string } | { ok: false; error: string }>
    write(path: string, content: string): Promise<{ ok: boolean; error?: string }>
    /** 写回二进制（DOCX 编辑器保存用）：原样写字节，不做 utf-8 转码 */
    writeBytes(path: string, bytes: Uint8Array): Promise<{ ok: boolean; error?: string }>
    reveal(path: string): Promise<StorageOk | StorageFail>
    ensureVimConfig?(): Promise<{ ok: boolean; path: string; created: boolean; error?: string }>
    /** 弹原生多选框挑几个本地文件（拖拽之外的第二个入口） */
    pick(): Promise<{ ok: boolean; canceled?: boolean; paths?: string[] }>
    /**
     * 附件通道（发给超级导师的文件）：**任意扩展名**。
     * readAttach 已经分好类——图片是 dataUrl、文本是正文、其余只报体积。
     */
    pickAttach(): Promise<{ ok: boolean; canceled?: boolean; paths?: string[] }>
    readAttach(path: string): Promise<AttachReadResult>
    /**
     * 把「开着页签的本地文件」清单推给主进程挂 watcher（目录级 fs.watch，见
     * electron/storage）：文件在外部被改时经 onChanged 推回来。
     */
    watch(paths: string[]): Promise<StorageOk | StorageFail>
    /** 订阅外部文件变化（参数是绝对路径）；返回取消订阅函数 */
    onChanged(cb: (path: string) => void): () => void
  }

  /**
   * 工作区目录的**外部变化**（资源管理器里项目 / 子目录在被应用外的增删改名）：
   * 把「此刻展开着的目录」清单（绝对路径）推给主进程按目录挂 watcher；目录一有变化
   * 就经 onChanged 推回来。与 local 那条的差别：不带具体路径——重列是幂等的，
   * 收到就是「工作区变过」，各层行各自重列（见 explorer/wsChanges）。
   */
  ws: {
    watch(dirs: string[]): Promise<StorageOk | StorageFail>
    /** 订阅工作区变化（无参数）；返回取消订阅函数 */
    onChanged(cb: () => void): () => void
  }

  /**
   * 数据落盘。路径一律是相对根目录的相对路径（如 `users/<uid>/setting.yaml`），
   * 由主进程解析并挡掉越界（见 electron/storage.ts）。
   */
  storage: {
    info(): Promise<StorageInfo>
    /** 切换根目录；不传或传空串表示恢复默认 */
    setRoot(dir?: string): Promise<StorageRootResult>
    /** 弹原生目录选择框；只返回用户选了什么，改不改由调用方决定 */
    pickRoot(): Promise<{ ok: boolean; canceled?: boolean; root?: string; error?: string }>
    list(rel: string): Promise<StorageList>
    read(rel: string): Promise<StorageRead>
    write(rel: string, content: string): Promise<StorageOk | StorageFail>
    /** 写一张图（内容为 base64 data URL；只允许图片扩展名） */
    writeImage(rel: string, dataUrl: string): Promise<StorageOk | StorageFail>
    /** 读一张图，回 base64 data URL */
    readImage(rel: string): Promise<StorageImage>
    /** 写任意扩展名的二进制（资源库；内容为 base64 data URL，不限类型） */
    writeBinary(rel: string, dataUrl: string): Promise<StorageOk | StorageFail>
    /** 读任意扩展名的二进制，回 base64 data URL；mime 由扩展名推，认不出按 octet-stream */
    readBinary(rel: string): Promise<StorageImage>
    /** 移动文件或整个目录（改名时用它保住目录下的二进制资源） */
    move(from: string, to: string): Promise<StorageOk | StorageFail>
    /** 复制文件或整个目录（工作区拖拽的 Ctrl 分支）；目标已存在时拒绝 */
    copy(from: string, to: string): Promise<StorageOk | StorageFail>
    remove(rel: string): Promise<StorageOk | StorageFail>
    /** 新建一个目录（父目录连带建起；已存在同名时拒绝，见 electron/storage 的 mkdirPath） */
    mkdir(rel: string): Promise<StorageOk | StorageFail>
    /** 在系统文件管理器里定位某个文件；文件不存在时退而打开它所在的目录 */
    reveal(rel: string): Promise<StorageOk | StorageFail>
    readYaml(rel: string): Promise<StorageYaml>
    writeYaml(rel: string, data: unknown): Promise<StorageOk | StorageFail>
    readSession(): Promise<StorageYaml>
    writeSession(data: unknown): Promise<StorageOk | StorageFail>
    /** 同步写一批；页面卸载前用，平时一律走上面的异步接口 */
    flush(items: FlushItem[]): { ok: boolean; failed: string[] }
  }
  /**
   * 插件目录（`{root}/plugins/{uuid}/`，见 electron/plugins.ts）。
   *
   * 主进程只负责「列出 / 读入口源码 / 开关 / 读写 data.jsonl」，
   * **执行在渲染层**（lib/plugins，Sucrase 编译 main.tsx）。
   */
  plugins: {
    list(): Promise<PluginList>
    /** 读一个插件的入口源码；只有启用清单里的插件才会来读 */
    read(id: string): Promise<PluginSource>
    /** 读 plugins/{uuid}/data.jsonl（一行一个 JSON 值） */
    dataRead(id: string): Promise<PluginDataResult>
    /** 追加一行 JSON */
    dataAppend(id: string, value: unknown): Promise<StorageOk | StorageFail>
    /** 整份重写 data.jsonl */
    dataReplace(id: string, values: unknown[]): Promise<StorageOk | StorageFail>
    /** 读插件 KV 的一个键；不存在时 value 省略 */
    kvGet(id: string, key: string): Promise<PluginKvGetResult>
    /** 写插件 KV 的一个键（整份 kv.json 原子替换） */
    kvSet(id: string, key: string, value: unknown): Promise<StorageOk | StorageFail>
    /** 删插件 KV 的一个键；不存在也算成功 */
    kvDelete(id: string, key: string): Promise<StorageOk | StorageFail>
    /** 列出插件 KV 的全部键 */
    kvKeys(id: string): Promise<PluginKvKeysResult>
    /** 通用 HTTP 请求（方法 / 头 / 文本体；主进程执行） */
    http(req: PluginHttpRequest): Promise<PluginHttpResult>
    /** 插件私有 files/ 目录 */
    filesHome(id: string): Promise<PluginFilesHomeResult>
    filesList(id: string, rel?: string): Promise<PluginFilesListResult>
    filesRead(id: string, rel: string): Promise<PluginFilesTextResult>
    filesWrite(id: string, rel: string, text: string): Promise<StorageOk | StorageFail>
    filesMkdir(id: string, rel: string): Promise<StorageOk | StorageFail>
    filesRemove(id: string, rel: string, recursive?: boolean): Promise<StorageOk | StorageFail>
    /** 用户选择的文件句柄（token 不是路径） */
    filesPick(id: string, opts: PluginFilePickerOptions): Promise<PluginFilesPickResult>
    filesHandleRead(id: string, token: string): Promise<PluginFilesTextResult>
    filesHandleWrite(id: string, token: string, text: string): Promise<StorageOk | StorageFail>
    filesHandleStat(id: string, token: string): Promise<PluginFileHandleStatResult>
    filesHandleRelease(id: string, token: string): Promise<StorageOk | StorageFail>
    /** 只写系统剪贴板 */
    clipboardWrite(text: string): Promise<StorageOk | StorageFail>
    /** 开关插件（写 enabled.json）；管理器随后立即编译 / 卸载 */
    setEnabled(id: string, enabled: boolean): Promise<StorageOk | StorageFail>
    /** 在系统文件管理器里打开插件目录，或指定插件目录 */
    reveal(id?: string): Promise<StorageOk | StorageFail>
    /** 一键创建插件模板目录 */
    create(name?: string): Promise<PluginCreateResult>
    /** 把内置的 unyra.d.ts 模板写到插件目录 */
    writeTypes(id: string): Promise<PluginWriteTypesResult>
    /** 插件详情：node / npm / package.json scripts */
    detail(id: string): Promise<PluginEnvironmentResult>
    /** 一键执行 package.json 里的 npm script */
    runScript(id: string, name: string): Promise<PluginScriptRunResult>
    /** 插件详情页的 npm install */
    installDeps(id: string): Promise<PluginScriptRunResult>
    /** 导入外部 .uxt 包；默认安装但不启用 */
    installUxt(filePath: string): Promise<PluginInstallResult>
    /** 删除插件目录 */
    delete(id: string): Promise<PluginDeleteResult>
    /** 读插件专属 webview 分区的 Cookie（主进程校验 session 后返回） */
    webviewCookies(id: string, webContentsId: number, url?: string): Promise<PluginWebViewCookiesResult>
  }
  window: {
    minimize(): void
    toggleMaximize(): void
    close(): void
    isMaximized(): Promise<boolean>
    /** 打开 / 重新打开开发者工具（已开着则先关后开，保证它浮到最上层） */
    devtools(): void
    /** 订阅最大化状态变化；返回取消订阅函数 */
    onMaximizeChange(cb: (maximized: boolean) => void): () => void
    /** 提示音（api.tiktok）：Electron 的 beep */
    beep(): void
    /**
     * 截取窗口内容的一块（api.ui.screenshot 用）：rect 是相对窗口内容区的
     * CSS 像素矩形，省略则截整窗；返回 PNG data URL。
     */
    capture(rect?: { x: number; y: number; width: number; height: number }): Promise<{
      ok: boolean
      dataUrl?: string
      error?: string
    }>
    /** logo.svg 原文（运行时画成壳上图标用，见 lib/appIcon） */
    logoSource(): Promise<string>
    /** 把渲染层画好的 PNG 设为窗口（任务栏）与托盘图标 */
    setAppIcon(dataUrl: string): Promise<boolean>
    /**
     * 只改托盘：图标 + 未读数量/发送者。count=0 时主进程会清掉红点并恢复普通 tooltip。
     * 托盘图由渲染层画（主进程没有 canvas），与 setAppIcon 同一条 PNG data URL 口径。
     */
    setTrayUnread(payload: {
      icon: string
      count: number
      entries: Array<{ name: string; count: number }>
    }): Promise<boolean>
    /** 一条系统级通知（Windows toast）：点击把主窗口叫到前台。守卫的警告与熔断用它 */
    notify(payload: { title: string; body?: string }): Promise<{ ok: boolean; error?: string }>
    /** 主窗口「闪现置顶」：钉在最上层但不抢焦点，拿到焦点或超时自动解除。守卫的分心警告用它 */
    flashTop(): void
    /** 获取系统当前获得焦点的应用名称（专注模式守卫用） */
    getFocusedApp(): Promise<string>
  }
  /**
   * 考试窗口的**主窗口那一侧**。考试窗口是第二个 BrowserWindow，加载同一份渲染产物
   * （`?examWindow=1` 分支）；主进程只开窗与转发，**不解释载荷**。
   *
   * 两侧分工：主窗口是唯一的数据拥有者（答案、答题顺序、切屏记录、判分都由它落盘），
   * 考试窗口只发事件、收状态。
   */
  examHost: {
    /**
     * 开考试窗口；已经开着就聚焦它并回 `reused: true`（全局只有一个）。
     * payload 会在页面加载完后补发一次，但**不保证送达**——稳妥的写法是拿到
     * `{ ok: true }` 之后自己 push 一份，或等考试界面 emit 一个「准备好了」。
     */
    open(payload: unknown): Promise<ExamOpenResult>
    /** 把当前状态推给考试窗口（形状由两侧自己约定，主进程不看） */
    push(payload: unknown): void
    /** 要求关掉考试窗口；走这条路的关闭不再弹确认 */
    close(): void
    /** 订阅考试窗口发来的事件；返回取消订阅函数 */
    onEvent(cb: (payload: unknown) => void): () => void
    /** 订阅「考试窗口关掉了」（任何原因）；返回取消订阅函数 */
    onClosed(cb: (info: { reason: string }) => void): () => void
    /** 裁切手写答案图片（支持顺时针旋转修正） */
    cropImage?(payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<CropImageResult>
    /** 裁切预检（在原图上画红框并回传） */
    previewCrop?(payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<PreviewCropResult>
    /** 顺时针旋转整张手写答卷 */
    rotateSheet?(payload: { imagePath: string; degrees: number }): Promise<RotateImageResult>
  }
  /**
   * 考试窗口的**考试窗口那一侧**：只能发事件、收状态、要求全屏、放行关闭，
   * **没有任何一条通道能写盘**——数据一律回主窗口落盘。
   */
  examGuest: {
    /** 向主窗口发一个事件（开始考试、作答、交卷…） */
    emit(payload: unknown): void
    /** 获取主进程缓存的初始状态 */
    getInitialState?(): Promise<unknown>
    /** 订阅主窗口推来的状态；返回取消订阅函数 */
    onState(cb: (payload: unknown) => void): () => void
    /**
     * 用户试图关窗（系统关闭键 / Alt+F4 / 界面上的退出按钮）。主进程已经把默认行为
     * 挡住了——要不要弹「确认放弃」，由考试界面自己决定（主进程不知道这一场开没开始）。
     */
    onConfirmClose(cb: () => void): () => void
    /** 开始考试后全屏（退出全屏传 false） */
    setFullscreen(on: boolean): void
    /** 「确认放弃 / 已交卷」之后放行关闭；之后由界面自己调 window.close() */
    allowClose(): void
    /** 裁切手写答案图片（支持顺时针旋转修正） */
    cropImage?(payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<CropImageResult>
    /** 裁切预检（在原图上画红框并回传） */
    previewCrop?(payload: {
      imagePath: string
      box: CropBoxInput
      rotate?: number
      sheetRotate?: number
    }): Promise<PreviewCropResult>
    /** 顺时针旋转整张手写答卷 */
    rotateSheet?(payload: { imagePath: string; degrees: number }): Promise<RotateImageResult>
  }
  /**
   * 开发者控制台（独立 BrowserWindow，`?devConsole=1` 分支）：主窗口那侧 open，
   * 控制台窗口那侧 logs / onEntry。日志缓冲在主进程，晚开也能回放之前的日志。
   */
  devConsole: {
    /** 打开独立控制台窗口；已经开着就聚焦并回 reused */
    open(): Promise<DevConsoleOpenResult>
    /** 当前日志快照（仅控制台窗口可读） */
    logs(): Promise<DevLogEntry[]>
    /** 订阅实时日志；返回取消订阅函数 */
    onEntry(cb: (entry: DevLogEntry) => void): () => void
  }
  /** 设计预览内置 HTTP 服务（只读扫描 doc-design，浏览器打开预览画布） */
  designPreview: {
    status(): Promise<DesignPreviewStatus>
    ensure(): Promise<DesignPreviewStatus>
  }
  /**
   * 模型能力（TTS / STT / OCR / Files API，设置 → 模型 → 能力接入）。
   * 与 electron/preload.ts 那份是同一套契约（渲染层不能 import 主进程的文件，只能各声明一份）；
   * 网络调用在主进程，engine 字段由渲染层读好配置传进去。
   */
  caps: {
    ocr(req: CapsOcrRequest): Promise<CapsOcrResult>
    tts(req: CapsTtsRequest): Promise<CapsTtsResult>
    /** 一段 16 kHz 单声道 PCM 的语音识别（DeepSeek ASR / 本地 /audio/transcriptions） */
    stt(req: CapsSttRequest): Promise<CapsSttResult>
    /** 结果缓存（收费能力的「别重复花钱」层；键由 src/lib/capsCache 的 hashKey 生成） */
    cacheGet(key: string): Promise<CapsCacheGetResult>
    cacheSet(key: string, value: unknown): Promise<CapsCacheSetResult>
    filesList(req: CapsFilesListRequest): Promise<CapsFilesListResult>
    filesCreate(req: CapsFilesCreateRequest): Promise<CapsFilesCreateResult>
    filesRetrieve(req: CapsFilesRetrieveRequest): Promise<CapsFilesRetrieveResult>
    filesDelete(req: CapsFilesDeleteRequest): Promise<CapsFilesDeleteResult>
    /** PaddleOCR-VL-1.8 本地模型：选择目录、查状态、断点下载、启动/停止本地服务 */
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
   * 自动更新：读状态、手动检查、安装、看发布页。
   * 下载什么时候开始、能不能装，都由主进程决定，这里没有开关。
   */
  update: {
    state(): Promise<UpdateState>
    check(): Promise<UpdateState>
    /** 下载查到的那个新版本（关掉自动更新时要用户自己点） */
    download(): Promise<UpdateState>
    /** 自动检查并下载更新（全局设置，跟机器走） */
    getAuto(): Promise<boolean>
    setAuto(value: boolean): Promise<boolean>
    /** 当前更新策略（stable 正式版 / beta 尝鲜版，全局设置，跟机器走） */
    getChannel(): Promise<UpdateChannel>
    /** 切更新策略；主进程按新策略立刻重新认定一次，返回存盘后生效的值 */
    setChannel(value: UpdateChannel): Promise<UpdateChannel>
    install(): Promise<{ ok: boolean }>
    openRelease(): Promise<boolean>
    /** 订阅状态变化；返回取消订阅函数 */
    onState(cb: (state: UpdateState) => void): () => void
  }
  /**
   * 远程公告在本机的状态（要不要自动弹、上次弹时的版本号、读过哪些 id）。
   * 与关窗行为一样是「跟机器走」的全局设置（appdata 的 global.yaml），
   * 这里只读写、不自己存一份——判定的完整逻辑见 src/lib/notice.ts。
   */
  notice: {
    get(): Promise<NoticeSettings>
    /** 按字段合并着改（只改传进来的那几项） */
    set(patch: Partial<NoticeSettings>): Promise<NoticeSettings>
    /** 读已缓存的公告图片（回 base64 data URL；未缓存回 null） */
    getCachedImage?(url: string): Promise<string | null>
    /** 写入公告图片缓存 */
    cacheImage?(url: string, dataUrl: string): Promise<boolean>
    /** 清空公告图片缓存 */
    clearImageCache?(): Promise<boolean>
  }
  /**
   * 外壳行为：关窗策略与托盘。
   * 策略由主进程持有（appdata 里的 global.yaml），这里只读写，不自己存一份。
   */
  shell: {
    getCloseBehavior(): Promise<CloseBehavior>
    setCloseBehavior(value: CloseBehavior): Promise<CloseBehavior>
    /** 回答关窗询问；remember 为真时把这次的选择存成策略 */
    decideClose(action: CloseAction, remember: boolean): Promise<{ ok: boolean; behavior: CloseBehavior }>
    /** 用系统浏览器打开一个地址（http / https / mailto）；协议判定在主进程 */
    openExternal(url: string): Promise<boolean>
    /** 立刻收进托盘 */
    hideToTray(): void
    /** 订阅主进程的关窗询问（策略为「询问」时才会来）；返回取消订阅函数 */
    onCloseRequested(cb: () => void): () => void
  }
  /**
   * 抓网页：主进程去取字节（渲染层受同源策略约束，抓不了任意站点）。
   *
   * 只有这一个方法，而且**只读**：不给 cookie、不给本机凭据，体积与时间都有硬上限，
   * 本机与内网地址一律拒绝（判定见 electron/web-core）。正文提取在渲染层做（见 lib/web）。
   */
  web: {
    fetch(url: string): Promise<WebFetchResult>
    /** 抓一个网络二进制（图片 / PDF，字节以 base64 data URL 过 IPC）；api.see 的取字节通道（见 learn/see） */
    fetchBinary(url: string): Promise<WebBinaryFetchResult>
    /**
     * 按 guest 的 webContents id 抓图（见 electron/app/webSession/sessionCapture）。
     * 主进程走 CDP 强制出一帧，隐藏/后台网页也能截；rect 是相对页面视口的 CSS 像素。
     */
    capture(wcId: number, rect?: WebCaptureRect): Promise<WebCaptureResult>
  }
  /**
   * 视频学习（实验）：来源插件的两条通道（见 shared/ipc 的说明与 electron/video-net）。
   * fetch 是插件 API 请求（只读 GET + 防盗链头）；openStream 把媒体流登记进主进程
   * 换回 media-relay:// 中转地址——每次播放前都要重新登记（流地址带签名会过期）。
   */
  video: {
    fetch(url: string, headers?: Record<string, string>): Promise<VideoApiFetchResult>
    openStream(url: string, headers?: Record<string, string>): Promise<VideoStreamOpenResult>
  }
  /**
   * 网页页签 / 智能体浏览器（见 src/components/learn/workspace 与 electron/app/webSession）。
   * 三条都是主进程推、渲染层收：onOpenTab —— 网页弹窗 / target=_blank 要开的新页签
   * （wcId 用来反查 guest 属于哪只 agent；命中就落进该 agent 作用域的浏览器页签，
   * 否则才开用户页签）；
   * onGuestKey —— 焦点在网页里时按下的应用快捷键：整条组合（含 Ctrl/Alt/Shift/Win），
   * 渲染层合成同修饰键的 KeyboardEvent 派到 window，快捷键模块照常认领；
   * setForwardKeys —— 反向的那一步：把「当前登记着的绑定」推给主进程，
   * 主进程据此决定哪些组合要从网页手里拦下来（见 shared/keyForward）；
   * onGuestInput —— guest 里的鼠标指针事件（electron/guestPreload 上报），
   * 渲染层据此在 <webview> 元素上合成可冒泡的 PointerEvent。返回取消订阅函数。
   */
  browser: {
    onOpenTab(cb: (url: string, wcId?: number) => void): () => void
    setForwardKeys(combos: string[]): void
    onGuestKey(cb: (key: GuestKeyPayload) => void): () => void
    /**
     * 网页页签里「双击了某个裸修饰键」（Shift / Control）：这两个交互不是快捷键，
     * 靠 guest preload 在页面里数好之后报上来（见 src/lib/doubleMod）。返回取消订阅函数。
     */
    onGuestDoubleMod(cb: (kind: 'Shift' | 'Control') => void): () => void
    /**
     * 网页页签被关掉 / 页面跳走：里面按住不放的键永远等不到 keyup，
     * 宿主需要把「按住中」全部收尾，否则那枚组合之后一直按不动。返回取消订阅函数。
     */
    onGuestResetKeys(cb: () => void): () => void
    onGuestInput(
      cb: (p: { wcId: number; type: string; button: number; buttons: number; x: number; y: number }) => void,
    ): () => void
    /** 订阅来自右键菜单的翻译指令 */
    onTranslate(cb: (payload: WebTranslatePayload) => void): () => void
    /** 页面右键菜单里点了内置标注项（标记 / 注解 / 了解）：数据落节点、画在页面里 */
    onWebSelection(cb: (payload: WebSelectionPayload) => void): () => void
    /** 选区变化：插件 page:selection 的入口（每划一次都报，按 wcId 认页签） */
    onSelectionChange(cb: (p: PageSelectionPayload) => void): () => void
    /** 标注卡片上的按钮（owner / markId / actionId；内置注解的「修改」也走这里） */
    onMarkAction(cb: (p: PageMarkActionPayload) => void): () => void
    /** 渲染层 → 主进程：插件要往划词菜单里加哪几项（主进程重注入所有 guest） */
    setPluginSelectionItems(items: SelectionMenuExtra[]): void
    /**
     * 页面里右键「生成节点」：把这只 guest（按 wcId 反查页签）落成拓扑图上的卡。
     * 菜单本身是注入页面自绘的（electron/app/webSession/guestMenu），落卡这一步回到渲染层。
     */
    onPageMakeNode(cb: (wcId: number) => void): () => void
    /** 极速翻译单条或短文本（免费公共接口） */
    fastTranslate(text: string, targetLang?: string): Promise<WebFastTranslateResult>
    /** 页面快照：Accessibility 树 → 带 ref 的可交互元素清单（browser.* 的「看」通道） */
    snapshot(wcId: number): Promise<WebSnapshotResult>
    /** 页面滚到目标元素并高亮突出（browser.point） */
    point(wcId: number, target: { ref: number } | { selector: string }): Promise<WebPointResult>
    /** 对 snapshot 的 ref 执行受控 DOM 操作（browser.dom）：固定函数 + 值参数 */
    domOp(wcId: number, ref: number, op: string, arg?: string): Promise<WebDomOpResult>
    /** 拿当前页的整份 DOM HTML（渲染层走 webFetch 同一条 markdown 管线，browser.read） */
    readHtml(wcId: number): Promise<WebReadHtmlResult>
    /** 页签日志清单（折叠去重，见 shared/webLogs）：browser.logs */
    logs(wcId: number, opts?: WebLogsOpts): Promise<WebLogsResult>
    /** 单条日志详情（完整头/栈/响应体）：browser.logDetail */
    logDetail(wcId: number, seq: number, opts?: { maxBody?: number }): Promise<WebLogDetailResult>
    /** 页面上下文直发 HTTP（继承页签登录态；{reqId} 重放捕获的请求）：browser.fetch */
    pageFetch(wcId: number, req: WebPageFetchReq): Promise<WebPageFetchResult>
    /** 日志录制（start 钉水位 / stop 回区间清单）：browser.record */
    record(wcId: number, action: 'start' | 'stop', opts?: WebLogsOpts): Promise<WebRecordResult>
    /** 区域文本（渲染后的 innerText，按 ref/selector 取）：browser.text */
    text(wcId: number, target: WebTextTarget): Promise<WebTextResult>
    /** 滚页面（by/to/ref）：browser.scroll */
    scroll(wcId: number, req: WebScrollReq): Promise<WebScrollResult>
    /** 等条件成立（selector/text/urlIncludes/networkIdle/load）：browser.waitFor */
    waitFor(wcId: number, req: WebWaitReq): Promise<WebWaitResult>
  }
  /**
   * 基础真实文件系统与受控系统进程 (files.* / process.*)。
   * 受目标目录与用户权限白名单保护。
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
  /** MCP 客户端（stdio 子进程 / Streamable HTTP）：见 shared/ipc/mcp */
  mcp: {
    call(req: McpCallRequest): Promise<McpCallResult>
  }
  /**
   * 项目节点路径的文件操作（声明即授权）：请求里随行本次允许的 roots
   * （已声明 project 根的绝对路径，渲染层现取），主进程校验路径落根内才执行。
   * 见 shared/ipc 的 ProjectFsRequest 与 electron/base/projectFiles。
   */
  projectFs(req: ProjectFsRequest): Promise<ProjectFsResult>
  /** 系统目录选择器：挑一条真实路径给项目节点（取消回 { canceled: true, path: null }） */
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
    /** 同步当前截图快捷键给系统级热键助手；WebUI/非 Electron 无此方法 */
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
    /** 输入法（键盘布局 HKL）读回与切换：vim 普通模式切英文直通用，WebUI/非 win32 缺省 */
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
 * 拿桥。**这里是本文件唯一碰原生桥的地方**（其余全是类型声明）：
 * 优先取 window.unyraNative（旧版兼容 window.mojiNative）。
 * 于是「浏览器里跑测试」这类少了桥的环境，只有在真的去调原生能力时才会拿到这句可操作的
 * 提示，import 一下这个模块不会抛。
 */
import { createWebNativeBridge } from './nativeBridgeWeb'

let webBridgeInstance: NativeBridge | null = null

export const native = (): NativeBridge => {
  if (typeof window !== 'undefined') {
    const bridge = window.unyraNative ?? window.mojiNative
    if (bridge) return bridge
    // 处于普通 Web 浏览器环境，自动初始化 Web 桥适配器
    webBridgeInstance ??= createWebNativeBridge()
    return webBridgeInstance
  }
  throw new Error(
    t('未检测到原生或 Web 桥运行环境：请启动桌面客户端或本地 Web 服务。'),
  )
}

/** 是否运行在 Electron 原生客户端容器内 */
export const isElectron = (): boolean =>
  typeof window !== 'undefined' && !!(window.unyraNative || window.mojiNative)

/** 是否运行在普通浏览器 (WebUI) 模式中 */
export const isWeb = (): boolean =>
  typeof window !== 'undefined' && !window.mojiNative

/** 判定当前运行环境是否为 macOS（Electron 壳内以 platform 为准，浏览器以 userAgent 为准） */
export const isMac = (): boolean => {
  if (isElectron()) {
    return window.mojiNative?.platform === 'darwin'
  }
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)
}

