import type {
  BaseFileEditOpts,
  BaseFileEditResult,
  BaseFileListResult,
  BaseFileOpResult,
  BaseFileReadResult,
  BaseFileStatResult,
  BaseFileWriteResult,
  BaseProcessCreateOpts,
  BaseProcessCreateResult,
  BaseProcessDeleteResult,
  BaseProcessGetResult,
  BaseProcessListResult,
  BaseProcessOutputResult,
  BaseProcessRunOpts,
  BaseProcessRunResult,
  BaseProcessStartResult,
  BaseProcessStatusResult,
  BaseProcessStopResult,
  BaseProcessWaitOpts,
  BaseProcessWaitResult,
  ImageCopyResult,
  ImageSavePayload,
  ImageSaveResult,
  LanDeviceInfo,
  LanRequestFileOptions,
  LanRequestFileResult,
  LanServerStatus,
  LanUploadedFile,
  LinkChatRequest,
  LinkChatResponse,
  LinkPairingStartResult,
  LinkServerStatus,
  McpCallRequest,
  McpCallResult,
  ProjectFsRequest,
  ProjectFsResult,
  ScreenCaptureResult,
  ScreenRecordResult,
  VideoApiFetchResult,
  VideoStreamOpenResult,
  WebBinaryFetchResult,
  WebCaptureRect,
  WebCaptureResult,
  WebDomOpResult,
  WebFastTranslateResult,
  WebFetchResult,
  WebLogDetailResult,
  WebLogsOpts,
  WebLogsResult,
  WebPageFetchReq,
  WebPageFetchResult,
  WebPointResult,
  WebReadHtmlResult,
  WebRecordResult,
  WebScrollReq,
  WebScrollResult,
  WebSnapshotResult,
  WebTextResult,
  WebTextTarget,
  WebTranslatePayload,
  WebWaitReq,
  WebWaitResult,
} from '../ipc'
import type {
  PageBrowseSelectionPayload,
  PageMarkActionPayload,
  PageMarkHoverPayload,
  PageMarkLeavePayload,
  PageSelectionPayload,
  SelectionMenuExtra,
  WebSelectionPayload,
} from '../webMarks'
import type { GuestKeyPayload } from '../keyForward'
import type { NativeBridge } from './types'
import type { BridgeOps } from './ops'

export function createWebBridge(ops: BridgeOps): Pick<
  NativeBridge,
  | 'web'
  | 'video'
  | 'browser'
  | 'files'
  | 'process'
  | 'mcp'
  | 'projectFs'
  | 'pickProjectDirectory'
  | 'base'
  | 'lan'
  | 'link'
  | 'tools'
> {
  const { call, send, on, isWeb } = ops

  const web: NativeBridge['web'] = {
    fetch: (url: string): Promise<WebFetchResult> => call('web:fetch', url),
    fetchBinary: (url: string): Promise<WebBinaryFetchResult> =>
      isWeb
        ? Promise.resolve({
            ok: false as const,
            error: 'Fetching network binaries (images/PDF) is not supported in Web mode; pass them as base64 instead',
          })
        : call('web:fetchBinary', url),
    capture: (wcId: number, rect?: WebCaptureRect): Promise<WebCaptureResult> =>
      isWeb
        ? Promise.resolve({ ok: false as const, error: 'Background image capture is not supported in Web mode' })
        : call('web:capture', wcId, rect ?? null),
  }

  const video: NativeBridge['video'] = {
    fetch: (url: string, headers?: Record<string, string>): Promise<VideoApiFetchResult> =>
      isWeb
        ? Promise.resolve({ ok: false as const, error: 'Video learning is only available in the desktop app' })
        : call('video:fetch', url, headers ?? {}),
    openStream: (url: string, headers?: Record<string, string>): Promise<VideoStreamOpenResult> =>
      isWeb
        ? Promise.resolve({ ok: false as const, error: 'Video learning is only available in the desktop app' })
        : call('video:openStream', url, headers ?? {}),
  }

  const noEvent = () => () => {}

  const browser: NativeBridge['browser'] = {
    onOpenTab: (cb: (url: string, wcId?: number) => void) =>
      isWeb ? noEvent() : on<[string, number | undefined]>('web:openTab', cb),
    setForwardKeys: (combos: string[]) => {
      if (!isWeb) send('web:forward-keys', combos)
    },
    onGuestKey: (cb: (key: GuestKeyPayload) => void) =>
      isWeb ? noEvent() : on<[GuestKeyPayload]>('web:guest-key', cb),
    onGuestDoubleMod: (cb: (kind: 'Shift' | 'Control') => void) =>
      isWeb ? noEvent() : on<['Shift' | 'Control']>('web:guest-double-mod', cb),
    onGuestResetKeys: (cb: () => void) => (isWeb ? noEvent() : on('web:guest-reset-keys', cb)),
    onGuestInput: (cb: (p: { wcId: number; type: string; button: number; buttons: number; x: number; y: number }) => void) =>
      isWeb ? noEvent() : on<[Parameters<typeof cb>[0]]>('web:guest-input', cb),
    onTranslate: (cb: (payload: WebTranslatePayload) => void) =>
      isWeb ? noEvent() : on<[WebTranslatePayload]>('web:translate', cb),
    onWebSelection: (cb: (payload: WebSelectionPayload) => void) =>
      isWeb ? noEvent() : on<[WebSelectionPayload]>('web:selection', cb),
    onSelectionChange: (cb: (payload: PageSelectionPayload) => void) =>
      isWeb ? noEvent() : on<[PageSelectionPayload]>('web:selection-change', cb),
    onMarkAction: (cb: (payload: PageMarkActionPayload) => void) =>
      isWeb ? noEvent() : on<[PageMarkActionPayload]>('web:mark-action', cb),
    onMarkHover: (cb: (payload: PageMarkHoverPayload) => void) =>
      isWeb ? noEvent() : on<[PageMarkHoverPayload]>('web:mark-hover', cb),
    onMarkLeave: (cb: (payload: PageMarkLeavePayload) => void) =>
      isWeb ? noEvent() : on<[PageMarkLeavePayload]>('web:mark-leave', cb),
    onBrowseSelection: (cb: (payload: PageBrowseSelectionPayload) => void) =>
      isWeb ? noEvent() : on<[PageBrowseSelectionPayload]>('web:browse-selection', cb),
    onBrowseDismiss: (cb: (payload: { wcId: number }) => void) =>
      isWeb ? noEvent() : on<[{ wcId: number }]>('web:browse-dismiss', cb),
    setPluginSelectionItems: (items: SelectionMenuExtra[]) => {
      if (!isWeb) send('web:plugin-selection-items', items)
    },
    onPageMakeNode: (cb: (wcId: number) => void) =>
      isWeb ? noEvent() : on<[number]>('web:page-make-node', cb),
    fastTranslate: (text: string, targetLang?: string): Promise<WebFastTranslateResult> =>
      isWeb ? Promise.resolve({ ok: true, text }) : call('web:fastTranslate', { text, targetLang }),
    snapshot: (wcId: number): Promise<WebSnapshotResult> =>
      isWeb ? Promise.resolve({ elements: [] }) : call('web:snapshot', wcId),
    point: (wcId: number, target: { ref: number } | { selector: string }): Promise<WebPointResult> =>
      isWeb ? Promise.resolve({ ok: true }) : call('web:point', wcId, target),
    domOp: (wcId: number, ref: number, op: string, arg?: string): Promise<WebDomOpResult> =>
      isWeb ? Promise.resolve({ ok: true }) : call('web:domOp', wcId, ref, op, arg),
    readHtml: (wcId: number): Promise<WebReadHtmlResult> =>
      isWeb ? Promise.resolve({ error: 'Rendered directly through the reading view in Web mode' }) : call('web:readHtml', wcId),
    logs: (wcId: number, opts?: WebLogsOpts): Promise<WebLogsResult> =>
      isWeb
        ? Promise.resolve({ lines: [], shown: 0, totalConsole: 0, totalNetwork: 0, latestSeq: 0, truncated: false })
        : call('web:logs', wcId, opts ?? {}),
    logDetail: (wcId: number, seq: number, opts?: { maxBody?: number }): Promise<WebLogDetailResult> =>
      isWeb ? Promise.resolve({ error: 'Not supported in Web mode' }) : call('web:logDetail', wcId, seq, opts ?? {}),
    pageFetch: (wcId: number, req: WebPageFetchReq): Promise<WebPageFetchResult> =>
      isWeb ? Promise.resolve({ error: 'Not supported in Web mode' }) : call('web:pageFetch', wcId, req),
    record: (wcId: number, action: 'start' | 'stop', opts?: WebLogsOpts): Promise<WebRecordResult> =>
      isWeb ? Promise.resolve({ error: 'Not supported in Web mode' }) : call('web:record', wcId, action, opts ?? {}),
    text: (wcId: number, target: WebTextTarget): Promise<WebTextResult> =>
      isWeb ? Promise.resolve({ text: '', chars: 0 }) : call('web:text', wcId, target),
    scroll: (wcId: number, req: WebScrollReq): Promise<WebScrollResult> =>
      isWeb
        ? Promise.resolve({ ok: true, scrollY: 0, scrollHeight: 0, viewport: 0, atBottom: true, atTop: true })
        : call('web:scroll', wcId, req),
    waitFor: (wcId: number, req: WebWaitReq): Promise<WebWaitResult> =>
      isWeb
        ? Promise.resolve({ ok: true, matched: 'load', waitedMs: 0, url: '' })
        : call('web:waitFor', wcId, req),
  }

  const files: NativeBridge['files'] = {
    read: (p: string, opts?: { encoding?: 'utf8' | 'base64' | 'binary'; maxBytes?: number; offset?: number }): Promise<BaseFileReadResult> =>
      call('base:files:read', p, opts),
    write: (p: string, content: string, opts?: { encoding?: 'utf8' | 'base64'; overwrite?: boolean }): Promise<BaseFileWriteResult> =>
      call('base:files:write', p, content, opts),
    edit: (p: string, opts?: BaseFileEditOpts): Promise<BaseFileEditResult> =>
      call('base:files:edit', p, opts),
    list: (p?: string, opts?: { trusted?: boolean }): Promise<BaseFileListResult> =>
      call('base:files:list', p, opts),
    stat: (p: string, opts?: { trusted?: boolean }): Promise<BaseFileStatResult> =>
      call('base:files:stat', p, opts),
    mkdir: (p: string): Promise<BaseFileOpResult> => call('base:files:mkdir', p),
    copy: (from: string, to: string, opts?: { overwrite?: boolean }): Promise<BaseFileOpResult> =>
      call('base:files:copy', from, to, opts),
    move: (from: string, to: string): Promise<BaseFileOpResult> =>
      call('base:files:move', from, to),
    delete: (p: string): Promise<BaseFileOpResult> => call('base:files:delete', p),
    onChanged: (cb) =>
      isWeb ? () => {} : on<[{ path: string; action: string; content?: string }]>('base:files:changed', cb),
  }

  const processBridge: NativeBridge['process'] = {
    create: (opts: BaseProcessCreateOpts): Promise<BaseProcessCreateResult> =>
      call('base:process:create', opts),
    start: (id: string): Promise<BaseProcessStartResult> => call('base:process:start', id),
    status: (id: string): Promise<BaseProcessStatusResult> => call('base:process:status', id),
    output: (id: string, opts?: { offset?: number; reset?: boolean }): Promise<BaseProcessOutputResult> =>
      call('base:process:output', id, opts),
    wait: (id: string, opts?: BaseProcessWaitOpts): Promise<BaseProcessWaitResult> =>
      call('base:process:wait', id, opts),
    run: (opts: BaseProcessRunOpts): Promise<BaseProcessRunResult> => call('base:process:run', opts),
    stop: (id: string, opts?: { timeoutMs?: number; force?: boolean }): Promise<BaseProcessStopResult> =>
      call('base:process:stop', id, opts),
    list: (): Promise<BaseProcessListResult> => call('base:process:list'),
    get: (id: string): Promise<BaseProcessGetResult> => call('base:process:get', id),
    delete: (id: string): Promise<BaseProcessDeleteResult> => call('base:process:delete', id),
    onData: (cb) =>
      isWeb ? () => {} : on<[{ process_id: string; text: string; stream: 'stdout' | 'stderr' }]>('base:process:data', cb),
    onExit: (cb) =>
      isWeb
        ? () => {}
        : on<[{ process_id: string; exitCode: number | null; signal: string | null }]>('base:process:exit', cb),
  }

  const mcp: NativeBridge['mcp'] = {
    call: (req: McpCallRequest): Promise<McpCallResult> =>
      isWeb
        ? Promise.resolve({ ok: false, error: 'MCP is not supported in Web mode (stdio needs the local main process): ' + req.config.id })
        : call('base:mcp:call', req),
  }

  const projectFs = (req: ProjectFsRequest): Promise<ProjectFsResult> => {
    const p = call<ProjectFsResult>('project:fs', req)
    return isWeb
      ? p.catch(() => ({ ok: false, error: 'Project-path file operations (project:fs) are not supported in Web mode' }) as ProjectFsResult)
      : p
  }

  const pickProjectDirectory = (): Promise<{ canceled: boolean; path: string | null }> =>
    isWeb ? Promise.resolve({ canceled: true, path: null }) : call('project:pickDirectory')

  const lan: NativeBridge['lan'] | undefined = isWeb
    ? undefined
    : {
        startServer: (port?: number): Promise<LanServerStatus> => call('lan:start', port),
        stopServer: (): Promise<boolean> => call('lan:stop'),
        getStatus: (): Promise<LanServerStatus> => call('lan:status'),
        setSelectedIp: (ip: string): Promise<LanServerStatus> => call('lan:select-ip', ip),
        getQrDataUrl: (ip?: string): Promise<string> => call('lan:get-qr', ip),
        requestDeviceFile: (options?: LanRequestFileOptions): Promise<LanRequestFileResult> =>
          call('lan:request-file', options),
        cancelRequests: (reason?: string): Promise<void> => call('lan:cancel-requests', reason),
        openFile: (filePath: string): Promise<void> => call('lan:open-file', filePath),
        showInFolder: (filePath: string): Promise<void> => call('lan:show-in-folder', filePath),
        onStatusChange: (cb: (status: LanServerStatus) => void) =>
          on<[LanServerStatus]>('lan:status-changed', cb),
        onFileReceived: (cb: (file: LanUploadedFile) => void) =>
          on<[LanUploadedFile]>('lan:file-received', cb),
        onDevicesChange: (cb: (devices: LanDeviceInfo[]) => void) =>
          on<[LanDeviceInfo[]]>('lan:devices-changed', cb),
      }

  const link: NativeBridge['link'] | undefined = isWeb
    ? undefined
    : {
        getStatus: (): Promise<LinkServerStatus> => call('link:status'),
        searchDevices: (): Promise<LinkServerStatus> => call('link:search'),
        startPairing: (deviceId: string): Promise<LinkPairingStartResult> =>
          call('link:start-pairing', deviceId),
        cancelPairing: (sessionId?: string): Promise<boolean> => call('link:cancel-pairing', sessionId),
        unpairDevice: (deviceId: string): Promise<boolean> => call('link:unpair', deviceId),
        onStatusChange: (cb: (status: LinkServerStatus) => void) =>
          on<[LinkServerStatus]>('link:status-changed', cb),
        chat: {
          onRequest: (cb: (req: LinkChatRequest) => void) =>
            on<[LinkChatRequest]>('link:chat-request', cb),
          respond: async (res: LinkChatResponse): Promise<void> => {
            await call('link:chat-response', res)
          },
        },
      }

  const webCaptureFallback = async (): Promise<ScreenCaptureResult> => {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia) {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        const video = document.createElement('video')
        video.srcObject = stream
        await video.play()
        const canvas = document.createElement('canvas')
        canvas.width = video.videoWidth || window.innerWidth
        canvas.height = video.videoHeight || window.innerHeight
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
        stream.getTracks().forEach((track) => track.stop())
        return { ok: true, dataUrl: canvas.toDataURL('image/png') }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Capturing the screen was canceled or failed' }
      }
    }
    return { ok: false, error: 'Screen capture is not supported in the current environment' }
  }

  const captureScreen = async (): Promise<ScreenCaptureResult> => {
    if (!isWeb) return call('tools:capture-screen')
    try {
      const res = await call<ScreenCaptureResult>('tools:capture-screen')
      if (res.ok && res.dataUrl) return res
    } catch {
      // fall through to browser screen-share capture
    }
    return webCaptureFallback()
  }

  const tools: NonNullable<NativeBridge['tools']> = {
    captureScreen,
    copyImage: async (dataUrl: string): Promise<ImageCopyResult> => {
      if (!isWeb) return call('tools:copy-image', dataUrl)
      try {
        const res = await fetch(dataUrl)
        const blob = await res.blob()
        if (typeof navigator !== 'undefined' && navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })])
          return { ok: true }
        }
        return { ok: false, error: 'The browser environment does not support writing images to the clipboard' }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Failed to write to the clipboard' }
      }
    },
    saveImage: async (payload: ImageSavePayload): Promise<ImageSaveResult> => {
      if (!isWeb) return call('tools:save-image', payload)
      try {
        const a = document.createElement('a')
        a.href = payload.dataUrl
        a.download = payload.suggestedName || `Screenshot_${Date.now()}.png`
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        return { ok: true }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Failed to save the image' }
      }
    },
    startRecord: (): Promise<ScreenRecordResult> =>
      isWeb ? Promise.resolve({ ok: false, error: 'Screen recording tool is a placeholder' }) : call('tools:record-screen'),
    onScreenshotUpdate: (cb) =>
      isWeb
        ? () => {}
        : on<[{ imageSrc: string; systemRects?: Array<{ x: number; y: number; width: number; height: number }> }]>(
            'screenshot:update',
            cb,
          ),
    onPinnedScreenshot: (cb) =>
      isWeb ? () => {} : on<[unknown]>('tools:pinned-screenshot', cb),
    notifyPinReady: (id?: string) => {
      if (!isWeb) send('pin:ready', id)
    },
    movePin: (id?: string, dx?: number, dy?: number) => {
      if (!isWeb) send('pin:move', { id, dx, dy })
    },
    ...(isWeb
      ? {
          notifyScreenshotReady: () => {},
          closeScreenshot: () => {},
          pinScreenshot: () => {},
          closePin: () => {},
          zoomPin: () => {},
        }
      : {
          openScreenshot: () => call('screenshot:open'),
          setScreenshotShortcut: (combo: string) => call('screenshot:set-shortcut', combo),
          getScreenshotImage: () => call('screenshot:getImage'),
          getScreenshotSystemRects: () => call('screenshot:getSystemRects'),
          notifyScreenshotReady: () => send('screenshot:ready'),
          closeScreenshot: () => send('screenshot:close'),
          confirmScreenshot: (dataUrl: string): Promise<ImageCopyResult> => call('screenshot:confirm', dataUrl),
          pinScreenshot: (pinnedItem: unknown) => send('screenshot:pin', pinnedItem),
          saveScreenshot: (payload: ImageSavePayload): Promise<ImageSaveResult> => call('screenshot:save', payload),
          getPinData: (id: string) => call('pin:getData', id),
          closePin: (id: string) => send('pin:close', id),
          copyPin: (id: string): Promise<ImageCopyResult> => call('pin:copy', id),
          savePin: (id: string): Promise<ImageSaveResult> => call('pin:save', id),
          zoomPin: (id: string, zoomFactor: number) => send('pin:zoom', { id, zoomFactor }),
          imeGetActive: () => call('ime:get'),
          imeSetActive: (hkl: number) => call('ime:set', hkl),
        }),
  }
  const base: NonNullable<NativeBridge['base']> = {
    files,
    process: processBridge,
    mcp,
  }

  return {
    web,
    video,
    browser,
    files,
    process: processBridge,
    mcp,
    projectFs,
    pickProjectDirectory,
    base,
    lan,
    link,
    tools,
  }
}
