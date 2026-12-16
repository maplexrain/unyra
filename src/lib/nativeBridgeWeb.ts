/**
 * Native bridge adapter for the WebUI runtime environment (WebNativeBridge).
 *
 * When Unyra runs in a regular modern browser (Safari, Chrome, Edge, Firefox, iPad, etc.) rather than
 * the Electron desktop shell, this adapter takes over all window.mojiNative capabilities, routing calls
 * through standard HTTP fetch and WebSocket to the local Node.js microservice (http://localhost:3800).
 */

import type {
  NativeBridge,
} from './native'
import type {
  CloseBehavior,
  ExportPdfPayload,
  ExportPdfResult,
  FlushItem,
  NoticeSettings,
  SaveBinaryPayload,
  SaveBinaryResult,
  SaveFilter,
  StorageFail,
  StorageInfo,
  StorageOk,
  StorageRootResult,
  UpdateChannel,
  UpdateState,
  ScreenCaptureResult,
  ImageSavePayload,
  ProjectFsResult,
  McpCallResult,
  CapsCacheGetResult,
  CapsCacheSetResult,
  CapsFilesCreateRequest,
  CapsFilesCreateResult,
  CapsFilesDeleteRequest,
  CapsFilesDeleteResult,
  CapsFilesListRequest,
  CapsFilesListResult,
  CapsFilesRetrieveRequest,
  CapsFilesRetrieveResult,
  CapsOcrRequest,
  CapsOcrResult,
  CapsSttRequest,
  CapsSttResult,
  CapsTtsRequest,
  CapsTtsResult,
  CapsPaddleDownloadResult,
  CapsPaddleModelStatus,
  CapsPaddlePickResult,
  CapsPaddleProgress,
  CapsPaddleServiceResult,
  DesignPreviewStatus,
  PluginCreateResult,
  PluginEnvironmentResult,
  PluginScriptRunResult,
  PluginDeleteResult,
  PluginInstallResult,
  PluginWebViewCookiesResult,
  PluginWriteTypesResult,
} from '../../shared/ipc'
import { PADDLE_OCR_TOTAL_BYTES } from '../../shared/paddleOcr'

import { t } from '../i18n'

// Base address of the local microservice (same host/port, or specified when debugging across ports)
const getApiBase = (): string => {
  if (typeof window === 'undefined') return 'http://127.0.0.1:3800'
  return ''
}

/** Uint8Array → base64: chunked concatenation, avoiding large documents being expanded into tens of thousands of arguments at once */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

const apiFetch = async <T>(path: string, options: RequestInit = {}): Promise<T> => {
  const url = `${getApiBase()}${path}`
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  })
  if (!res.ok && res.status >= 500) {
    const errJson = await res.json().catch(() => ({}))
    throw new Error(errJson.error || `服务端请求失败: ${res.status} ${res.statusText}`)
  }
  return res.json() as Promise<T>
}

// Singleton WebSocket instance
let wsClient: WebSocket | null = null
const wsChangeListeners = new Set<() => void>()

function ensureWebSocket(): void {
  if (typeof window === 'undefined' || wsClient) return
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const host = window.location.port === '5173' ? 'localhost:3800' : window.location.host
  try {
    wsClient = new WebSocket(`${protocol}//${host}/ws`)
    wsClient.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        if (data.type === 'ws:changed') {
          for (const cb of wsChangeListeners) {
            try { cb() } catch {}
          }
        }
      } catch {}
    }
    wsClient.onclose = () => {
      wsClient = null
      setTimeout(ensureWebSocket, 3000)
    }
  } catch {}
}

const webNoticeImageCache = new Map<string, string>()

export function createWebNativeBridge(): NativeBridge {
  ensureWebSocket()

  const bridge: NativeBridge = {
    isElectron: true as const,
    platform: 'darwin', // In Web mode the default behavior follows standard Unix/Mac conventions (no self-drawn window top-right button)

    setProxyHosts: (hosts: string[]): Promise<string[]> =>
      apiFetch<{ ok: boolean; hosts: string[] }>('/api/proxy/setHosts', {
        method: 'POST',
        body: JSON.stringify({ hosts }),
      }).then((r) => r.hosts ?? []),

    getProxyHosts: (): Promise<string[]> =>
      apiFetch<{ ok: boolean; hosts: string[] }>('/api/proxy/getHosts').then((r) => r.hosts ?? []),

    saveText: async (payload: { suggestedName?: string; content: string; title?: string; filters?: SaveFilter[] }) => {
      try {
        const blob = new Blob([payload.content], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = payload.suggestedName || 'download.txt'
        a.click()
        URL.revokeObjectURL(url)
        return { ok: true, path: a.download }
      } catch (err) {
        return { ok: false, error: String(err) }
      }
    },

    saveBinary: async (payload: SaveBinaryPayload): Promise<SaveBinaryResult> => {
      try {
        const bytes = typeof payload.data === 'string'
          ? Uint8Array.from(atob(payload.data), (c) => c.charCodeAt(0))
          : payload.data
        const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = payload.suggestedName || 'goal.unr'
        a.click()
        URL.revokeObjectURL(url)
        return { ok: true, path: a.download }
      } catch (err) {
        return { ok: false, error: String(err) }
      }
    },

    exportPdf: async (payload: ExportPdfPayload): Promise<ExportPdfResult> => {
      window.print()
      return { ok: true, path: payload.suggestedName || 'export.pdf', bytes: 0 }
    },

    pathForFile: (file: File) => file.name,

    local: {
      read: (p: string) => apiFetch('/api/base/files/read', { method: 'POST', body: JSON.stringify({ path: p }) }),
      readMedia: (p: string) => apiFetch('/api/storage/readImage', { method: 'POST', body: JSON.stringify({ rel: p }) }),
      readBytes: (p: string) => apiFetch('/api/storage/readImage', { method: 'POST', body: JSON.stringify({ rel: p }) }),
      write: (p: string, content: string) => apiFetch('/api/base/files/write', { method: 'POST', body: JSON.stringify({ path: p, content }) }),
      writeBytes: (p: string, bytes: Uint8Array) =>
        apiFetch('/api/base/files/write', {
          method: 'POST',
          body: JSON.stringify({ path: p, content: bytesToBase64(bytes), opts: { encoding: 'base64' } }),
        }),
      reveal: () => Promise.resolve({ ok: true }),
      ensureVimConfig: () => Promise.resolve({ ok: true, path: '/tmp/.vimrc', created: true }),
      pick: () => Promise.resolve({ ok: false, canceled: true }),
      pickAttach: () => Promise.resolve({ ok: false, canceled: true }),
      readAttach: (p: string) => apiFetch('/api/base/files/read', { method: 'POST', body: JSON.stringify({ path: p }) }),
      watch: () => Promise.resolve({ ok: true }),
      onChanged: () => () => {},
    },

    ws: {
      watch: (dirs: string[]) => apiFetch('/api/storage/ws/watch', { method: 'POST', body: JSON.stringify(dirs) }),
      onChanged: (cb: () => void) => {
        wsChangeListeners.add(cb)
        return () => wsChangeListeners.delete(cb)
      },
    },

    storage: {
      info: () => apiFetch<StorageInfo>('/api/storage/info'),
      setRoot: (dir?: string) => apiFetch<StorageRootResult>('/api/storage/setRoot', { method: 'POST', body: JSON.stringify({ dir }) }),
      pickRoot: () => apiFetch<{ ok: boolean; canceled?: boolean; root?: string; error?: string }>('/api/storage/pickRoot', { method: 'POST' }),
      list: (rel: string) => apiFetch('/api/storage/list', { method: 'POST', body: JSON.stringify({ rel }) }),
      read: (rel: string) => apiFetch('/api/storage/read', { method: 'POST', body: JSON.stringify({ rel }) }),
      write: (rel: string, content: string) => apiFetch<StorageOk | StorageFail>('/api/storage/write', { method: 'POST', body: JSON.stringify({ rel, content }) }),
      writeImage: (rel: string, dataUrl: string) => apiFetch<StorageOk | StorageFail>('/api/storage/writeImage', { method: 'POST', body: JSON.stringify({ rel, dataUrl }) }),
      readImage: (rel: string) => apiFetch('/api/storage/readImage', { method: 'POST', body: JSON.stringify({ rel }) }),
      writeBinary: (rel: string, dataUrl: string) => apiFetch<StorageOk | StorageFail>('/api/storage/writeBinary', { method: 'POST', body: JSON.stringify({ rel, dataUrl }) }),
      readBinary: (rel: string) => apiFetch('/api/storage/readBinary', { method: 'POST', body: JSON.stringify({ rel }) }),
      move: (from: string, to: string) => apiFetch<StorageOk | StorageFail>('/api/storage/move', { method: 'POST', body: JSON.stringify({ from, to }) }),
      copy: (from: string, to: string) => apiFetch<StorageOk | StorageFail>('/api/storage/copy', { method: 'POST', body: JSON.stringify({ from, to }) }),
      remove: (rel: string) => apiFetch<StorageOk | StorageFail>('/api/storage/remove', { method: 'POST', body: JSON.stringify({ rel }) }),
      mkdir: (rel: string) => apiFetch<StorageOk | StorageFail>('/api/storage/mkdir', { method: 'POST', body: JSON.stringify({ rel }) }),
      reveal: () => Promise.resolve({ ok: true }),
      readYaml: (rel: string) => apiFetch('/api/storage/readYaml', { method: 'POST', body: JSON.stringify({ rel }) }),
      writeYaml: (rel: string, data: unknown) => apiFetch<StorageOk | StorageFail>('/api/storage/writeYaml', { method: 'POST', body: JSON.stringify({ rel, data }) }),
      readSession: () => apiFetch('/api/storage/readSession'),
      writeSession: (data: unknown) => apiFetch<StorageOk | StorageFail>('/api/storage/writeSession', { method: 'POST', body: JSON.stringify({ data }) }),
      flush: (items: FlushItem[]) => {
        void apiFetch('/api/storage/flush', { method: 'POST', body: JSON.stringify(items) })
        return { ok: true, failed: [] }
      },
    },

    plugins: {
      list: () => Promise.resolve({ ok: true, dir: '', entries: [] }),
      read: () => Promise.resolve({ ok: false, error: 'WebUI 模式暂不支持本地外部插件' }),
      dataRead: () => Promise.resolve({ ok: true, values: [] }),
      dataAppend: () => Promise.resolve({ ok: false, error: '插件数据仅桌面端可用' }),
      dataReplace: () => Promise.resolve({ ok: false, error: '插件数据仅桌面端可用' }),
      kvGet: () => Promise.resolve({ ok: false, error: '插件 KV 仅桌面端可用' }),
      kvSet: () => Promise.resolve({ ok: false, error: '插件 KV 仅桌面端可用' }),
      kvDelete: () => Promise.resolve({ ok: false, error: '插件 KV 仅桌面端可用' }),
      kvKeys: () => Promise.resolve({ ok: false, error: '插件 KV 仅桌面端可用' }),
      http: () => Promise.resolve({ ok: false, error: '插件网络请求仅桌面端可用' }),
      filesHome: () => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
      filesList: () => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
      filesRead: () => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
      filesWrite: () => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
      filesMkdir: () => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
      filesRemove: () => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
      filesPick: () => Promise.resolve({ ok: false, error: '插件文件选择仅桌面端可用' }),
      filesHandleRead: () => Promise.resolve({ ok: false, error: '插件文件选择仅桌面端可用' }),
      filesHandleWrite: () => Promise.resolve({ ok: false, error: '插件文件选择仅桌面端可用' }),
      filesHandleStat: () => Promise.resolve({ ok: false, error: '插件文件选择仅桌面端可用' }),
      filesHandleRelease: () => Promise.resolve({ ok: false, error: '插件文件选择仅桌面端可用' }),
      clipboardWrite: () => Promise.resolve({ ok: false, error: '插件剪贴板仅桌面端可用' }),
      setEnabled: () => Promise.resolve({ ok: true }),
      reveal: () => Promise.resolve({ ok: true }),
      create: (): Promise<PluginCreateResult> => Promise.resolve({ ok: false, error: 'WebUI 模式暂不支持创建本地插件' }),
      writeTypes: (): Promise<PluginWriteTypesResult> =>
        Promise.resolve({ ok: false, error: 'WebUI 模式暂不支持写入插件类型声明' }),
      detail: (): Promise<PluginEnvironmentResult> =>
        Promise.resolve({ ok: false, error: 'WebUI 模式暂不支持插件环境探测' }),
      runScript: (): Promise<PluginScriptRunResult> =>
        Promise.resolve({ ok: false, code: -1, output: '', error: 'WebUI 模式暂不支持执行插件脚本' }),
      installDeps: (): Promise<PluginScriptRunResult> =>
        Promise.resolve({ ok: false, code: -1, output: '', error: 'WebUI 模式暂不支持安装插件依赖' }),
      installUxt: (): Promise<PluginInstallResult> =>
        Promise.resolve({ ok: false, error: 'WebUI 模式暂不支持导入 .uxt 插件包' }),
      delete: (): Promise<PluginDeleteResult> =>
        Promise.resolve({ ok: false, error: 'WebUI 模式暂不支持删除本地插件' }),
      webviewCookies: (): Promise<PluginWebViewCookiesResult> =>
        Promise.resolve({ ok: false, error: '插件网页登录态仅桌面端可用' }),
    },

    /**
     * Model capabilities (WebUI mode): network calls are forwarded to the self-hosted server's /api/caps/*
     * (server and desktop share the same routing logic, see server/routes/capabilities.ts). The samples
     * array is serialized across the wire.
     */
    caps: {
      ocr: (req: CapsOcrRequest) => apiFetch<CapsOcrResult>('/api/caps/ocr', { method: 'POST', body: JSON.stringify(req) }),
      tts: (req: CapsTtsRequest) => apiFetch<CapsTtsResult>('/api/caps/tts', { method: 'POST', body: JSON.stringify(req) }),
      stt: (req: CapsSttRequest) =>
        apiFetch<CapsSttResult>('/api/caps/stt', {
          method: 'POST',
          body: JSON.stringify({ ...req, samples: req.samples ? Array.from(req.samples) : [] }),
        }),
      cacheGet: (key: string) => apiFetch<CapsCacheGetResult>(`/api/caps/cache/${key}`),
      cacheSet: (key: string, value: unknown) =>
        apiFetch<CapsCacheSetResult>('/api/caps/cache', { method: 'POST', body: JSON.stringify({ key, value }) }),
      filesList: (req: CapsFilesListRequest) => apiFetch<CapsFilesListResult>('/api/caps/files/list', { method: 'POST', body: JSON.stringify(req) }),
      filesCreate: (req: CapsFilesCreateRequest) => apiFetch<CapsFilesCreateResult>('/api/caps/files/create', { method: 'POST', body: JSON.stringify(req) }),
      filesRetrieve: (req: CapsFilesRetrieveRequest) => apiFetch<CapsFilesRetrieveResult>('/api/caps/files/retrieve', { method: 'POST', body: JSON.stringify(req) }),
      filesDelete: (req: CapsFilesDeleteRequest) => apiFetch<CapsFilesDeleteResult>('/api/caps/files/delete', { method: 'POST', body: JSON.stringify(req) }),
      paddle: {
        pickDir: (): Promise<CapsPaddlePickResult> => Promise.resolve({ canceled: true, dir: null }),
        status: (dir: string): Promise<CapsPaddleModelStatus> =>
          Promise.resolve({
            dir,
            installed: false,
            bytes: 0,
            totalBytes: PADDLE_OCR_TOTAL_BYTES,
            files: [],
            runtime: { installed: false },
            service: { state: 'stopped', baseUrl: '', model: '' },
          }),
        download: (): Promise<CapsPaddleDownloadResult> =>
          Promise.resolve({ ok: false, error: '模型下载只在桌面端可用' }),
        start: (): Promise<CapsPaddleServiceResult> =>
          Promise.resolve({ ok: false, error: '本地服务只在桌面端可用' }),
        stop: (): Promise<CapsPaddleServiceResult> => Promise.resolve({ ok: true }),
        cancel: (): Promise<boolean> => Promise.resolve(false),
        onProgress: (_cb: (p: CapsPaddleProgress) => void): (() => void) => () => {},
      },
    },

    update: {
      state: () => Promise.resolve({ phase: 'idle' } as UpdateState),
      check: () => Promise.resolve({ phase: 'idle' } as UpdateState),
      download: () => Promise.resolve({ phase: 'idle' } as UpdateState),
      getAuto: () => Promise.resolve(false),
      setAuto: () => Promise.resolve(false),
      getChannel: () => Promise.resolve('stable' as UpdateChannel),
      setChannel: (c) => Promise.resolve(c),
      install: () => Promise.resolve({ ok: false }),
      openRelease: () => { window.open('https://github.com/maplexrain/unyra/releases', '_blank'); return Promise.resolve(true) },
      onState: () => () => {},
    },

    window: {
      minimize: () => {},
      toggleMaximize: () => {},
      close: () => { window.close() },
      isMaximized: () => Promise.resolve(false),
      devtools: () => {},
      onMaximizeChange: () => () => {},
      beep: () => {},
      capture: () => Promise.resolve({ ok: false, error: 'Web 模式下不支持全屏截图' }),
      logoSource: () => Promise.resolve(''),
      setAppIcon: () => Promise.resolve(true),
      setTrayUnread: () => Promise.resolve(true),
      notify: async (payload) => {
        if (typeof Notification !== 'undefined') {
          if (Notification.permission === 'granted') {
            new Notification(payload.title, { body: payload.body })
            return { ok: true }
          }
          if (Notification.permission !== 'denied') {
            const p = await Notification.requestPermission()
            if (p === 'granted') {
              new Notification(payload.title, { body: payload.body })
              return { ok: true }
            }
          }
        }
        return { ok: true }
      },
      flashTop: () => {},
      getFocusedApp: async () => {
        try {
          const res = await apiFetch<{ ok: boolean; app: string }>('/api/guard/focusedApp')
          return res.app || 'Unyra'
        } catch {
          return 'Unyra (Web 模式)'
        }
      },
    },

    examHost: {
      open: () => Promise.resolve({ ok: true, reused: true }),
      push: () => {},
      close: () => {},
      onEvent: () => () => {},
      onClosed: () => () => {},
    },

    examGuest: {
      emit: () => {},
      getInitialState: () => Promise.resolve(null),
      onState: () => () => {},
      onConfirmClose: () => () => {},
      setFullscreen: () => {},
      allowClose: () => {},
    },

    // The devtools console is also a standalone Electron window; in Web mode there is no main-process log to read
    devConsole: {
      open: () => Promise.resolve({ ok: false, error: t('开发者控制台仅桌面端可用') }),
      logs: () => Promise.resolve([]),
      onEntry: () => () => {},
    },

    designPreview: {
      status: () => Promise.resolve({
        running: false,
        port: 0,
        url: '',
        fileCount: 0,
        error: t('设计预览服务仅桌面端可用'),
      } satisfies DesignPreviewStatus),
      ensure: () => Promise.resolve({
        running: false,
        port: 0,
        url: '',
        fileCount: 0,
        error: t('设计预览服务仅桌面端可用'),
      } satisfies DesignPreviewStatus),
    },

    notice: {
      get: () => apiFetch<NoticeSettings>('/api/notice/get'),
      set: (patch: Partial<NoticeSettings>) =>
        apiFetch<NoticeSettings>('/api/notice/set', { method: 'POST', body: JSON.stringify(patch) }),
      getCachedImage: (url: string) => Promise.resolve(webNoticeImageCache.get(url) ?? null),
      cacheImage: (url: string, dataUrl: string) => {
        webNoticeImageCache.set(url, dataUrl)
        return Promise.resolve(true)
      },
      clearImageCache: () => {
        webNoticeImageCache.clear()
        return Promise.resolve(true)
      },
    },

    shell: {
      getCloseBehavior: () => Promise.resolve('close' as CloseBehavior),
      setCloseBehavior: () => Promise.resolve('close' as CloseBehavior),
      decideClose: () => Promise.resolve({ ok: true, behavior: 'close' as CloseBehavior }),
      openExternal: (url: string) => { window.open(url, '_blank'); return Promise.resolve(true) },
      hideToTray: () => {},
      onCloseRequested: () => () => {},
    },

    web: {
      fetch: (url: string) => apiFetch('/api/web/fetch', { method: 'POST', body: JSON.stringify({ url }) }),
      // Web mode has no main-process binary image channel; see(url) gets this explicit receipt in this mode
      fetchBinary: async () => ({ ok: false as const, error: 'Web 模式暂不支持抓取网络二进制（图片/PDF），可改用 base64 传入' }),
      // Background capture relies on the main process's CDP screenshot (Electron-only); Web mode gives a readable fallback
      capture: async () => ({ ok: false as const, error: 'Web 模式不支持后台抓图' }),
    },

    // Video learning (experimental) is unavailable in Web mode: the media relay protocol lives only in the desktop main process
    video: {
      fetch: async () => ({ ok: false as const, error: '视频学习仅桌面端可用' }),
      openStream: async () => ({ ok: false as const, error: '视频学习仅桌面端可用' }),
    },

    browser: {
      onOpenTab: () => () => {},
      setForwardKeys: () => {},
      onGuestKey: () => () => {},
      onGuestDoubleMod: () => () => {},
      onGuestResetKeys: () => () => {},
      onGuestInput: () => () => {},
      onTranslate: () => () => {},
      onWebSelection: () => () => {},
      onSelectionChange: () => () => {},
      onMarkAction: () => () => {},
      onMarkHover: () => () => {},
      onMarkLeave: () => () => {},
      onBrowseSelection: () => () => {},
      onBrowseDismiss: () => () => {},
      setPluginSelectionItems: () => {},
      onPageMakeNode: () => () => {},
      fastTranslate: (t) => Promise.resolve({ ok: true, text: t }),
      snapshot: () => Promise.resolve({ elements: [] }),
      point: () => Promise.resolve({ ok: true }),
      domOp: () => Promise.resolve({ ok: true }),
      readHtml: () => Promise.resolve({ error: 'Web 模式下直接通过阅读视图呈现' }),
      logs: () => Promise.resolve({ lines: [], shown: 0, totalConsole: 0, totalNetwork: 0, latestSeq: 0, truncated: false }),
      logDetail: () => Promise.resolve({ error: 'Web 模式下不支持' }),
      pageFetch: () => Promise.resolve({ error: 'Web 模式下不支持' }),
      record: () => Promise.resolve({ error: 'Web 模式下不支持' }),
      text: () => Promise.resolve({ text: '', chars: 0 }),
      scroll: () => Promise.resolve({ ok: true, scrollY: 0, scrollHeight: 0, viewport: 0, atBottom: true, atTop: true }),
      waitFor: () => Promise.resolve({ ok: true, matched: 'load', waitedMs: 0, url: '' }),
    },

    files: {
      read: (p, opts) => apiFetch('/api/base/files/read', { method: 'POST', body: JSON.stringify({ path: p, opts }) }),
      write: (p, content, opts) => apiFetch('/api/base/files/write', { method: 'POST', body: JSON.stringify({ path: p, content, opts }) }),
      edit: (p, opts) => apiFetch('/api/base/files/edit', { method: 'POST', body: JSON.stringify({ path: p, opts }) }),
      list: (p) => apiFetch('/api/base/files/list', { method: 'POST', body: JSON.stringify({ path: p }) }),
      stat: (p) => apiFetch('/api/base/files/stat', { method: 'POST', body: JSON.stringify({ path: p }) }),
      mkdir: (p) => apiFetch('/api/base/files/mkdir', { method: 'POST', body: JSON.stringify({ path: p }) }),
      copy: (from, to, opts) => apiFetch('/api/base/files/copy', { method: 'POST', body: JSON.stringify({ from, to, opts }) }),
      move: (from, to) => apiFetch('/api/base/files/move', { method: 'POST', body: JSON.stringify({ from, to }) }),
      delete: (p) => apiFetch('/api/base/files/delete', { method: 'POST', body: JSON.stringify({ path: p }) }),
      onChanged: () => () => {},
    },

    process: {
      create: (opts) => apiFetch('/api/base/process/create', { method: 'POST', body: JSON.stringify({ opts }) }),
      start: (id) => apiFetch('/api/base/process/start', { method: 'POST', body: JSON.stringify({ id }) }),
      status: (id) => apiFetch('/api/base/process/status', { method: 'POST', body: JSON.stringify({ id }) }),
      output: (id, opts) => apiFetch('/api/base/process/output', { method: 'POST', body: JSON.stringify({ id, opts }) }),
      wait: (id, opts) => apiFetch('/api/base/process/wait', { method: 'POST', body: JSON.stringify({ id, opts }) }),
      run: (opts) => apiFetch('/api/base/process/run', { method: 'POST', body: JSON.stringify({ opts }) }),
      stop: (id, opts) => apiFetch('/api/base/process/stop', { method: 'POST', body: JSON.stringify({ id, opts }) }),
      list: () => apiFetch('/api/base/process/list'),
      get: (id) => apiFetch('/api/base/process/get', { method: 'POST', body: JSON.stringify({ id }) }),
      delete: (id) => apiFetch('/api/base/process/delete', { method: 'POST', body: JSON.stringify({ id }) }),
    },

    // MCP client: Web mode has no main process to spawn a subprocess; report unavailable explicitly (no false success)
    mcp: {
      call: (req): Promise<McpCallResult> =>
        Promise.resolve({ ok: false, error: 'Web 模式不支持 MCP（stdio 需要本机主进程）：' + req.config.id }),
    },

    // Project-path file operations (Web mode goes through the same server endpoints; neutral error when the server has not implemented it)
    projectFs: (req): Promise<ProjectFsResult> =>
      apiFetch<ProjectFsResult>('/api/project/fs', { method: 'POST', body: JSON.stringify({ req }) }).catch(
        () => ({ ok: false, error: 'Web 模式暂不支持项目路径的文件操作（project:fs）' }) as ProjectFsResult,
      ),
    // Directory picker: Web mode has no system dialog (the browser cannot obtain absolute paths); report unavailable explicitly
    pickProjectDirectory: async () => ({ canceled: true, path: null }),

    base: {
      files: {
        read: (p, opts) => apiFetch('/api/base/files/read', { method: 'POST', body: JSON.stringify({ path: p, opts }) }),
        write: (p, content, opts) => apiFetch('/api/base/files/write', { method: 'POST', body: JSON.stringify({ path: p, content, opts }) }),
        edit: (p, opts) => apiFetch('/api/base/files/edit', { method: 'POST', body: JSON.stringify({ path: p, opts }) }),
        list: (p) => apiFetch('/api/base/files/list', { method: 'POST', body: JSON.stringify({ path: p }) }),
        stat: (p) => apiFetch('/api/base/files/stat', { method: 'POST', body: JSON.stringify({ path: p }) }),
        mkdir: (p) => apiFetch('/api/base/files/mkdir', { method: 'POST', body: JSON.stringify({ path: p }) }),
        copy: (from, to, opts) => apiFetch('/api/base/files/copy', { method: 'POST', body: JSON.stringify({ from, to, opts }) }),
        move: (from, to) => apiFetch('/api/base/files/move', { method: 'POST', body: JSON.stringify({ from, to }) }),
        delete: (p) => apiFetch('/api/base/files/delete', { method: 'POST', body: JSON.stringify({ path: p }) }),
        onChanged: () => () => {},
      },
      process: {
        create: (opts) => apiFetch('/api/base/process/create', { method: 'POST', body: JSON.stringify({ opts }) }),
        start: (id) => apiFetch('/api/base/process/start', { method: 'POST', body: JSON.stringify({ id }) }),
        status: (id) => apiFetch('/api/base/process/status', { method: 'POST', body: JSON.stringify({ id }) }),
        output: (id, opts) => apiFetch('/api/base/process/output', { method: 'POST', body: JSON.stringify({ id, opts }) }),
        wait: (id, opts) => apiFetch('/api/base/process/wait', { method: 'POST', body: JSON.stringify({ id, opts }) }),
        run: (opts) => apiFetch('/api/base/process/run', { method: 'POST', body: JSON.stringify({ opts }) }),
        stop: (id, opts) => apiFetch('/api/base/process/stop', { method: 'POST', body: JSON.stringify({ id, opts }) }),
        list: () => apiFetch('/api/base/process/list'),
        get: (id) => apiFetch('/api/base/process/get', { method: 'POST', body: JSON.stringify({ id }) }),
        delete: (id) => apiFetch('/api/base/process/delete', { method: 'POST', body: JSON.stringify({ id }) }),
      },
      // Same implementation as the top-level mcp (both mounting points must be complete; bridge callers may use either)
      mcp: {
        call: (req): Promise<McpCallResult> =>
          Promise.resolve({ ok: false, error: 'Web 模式不支持 MCP（stdio 需要本机主进程）：' + req.config.id }),
      },
    },

    tools: {
      captureScreen: async () => {
        try {
          const res = await apiFetch<ScreenCaptureResult>('/api/tools/capture-screen')
          if (res.ok && res.dataUrl) return res
        } catch {
          // When the server screenshot fails, automatically fall back to the browser's native screen-share capture
        }

        if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia) {
          try {
            const stream = await navigator.mediaDevices.getDisplayMedia({
              video: true,
              audio: false,
            })
            const video = document.createElement('video')
            video.srcObject = stream
            await video.play()
            const canvas = document.createElement('canvas')
            canvas.width = video.videoWidth || window.innerWidth
            canvas.height = video.videoHeight || window.innerHeight
            const ctx = canvas.getContext('2d')
            ctx?.drawImage(video, 0, 0, canvas.width, canvas.height)
            stream.getTracks().forEach((track) => track.stop())
            return { ok: true, dataUrl: canvas.toDataURL('image/png') }
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : '获取屏幕画面被取消或失败' }
          }
        }
        return { ok: false, error: '当前环境不支持屏幕截图' }
      },
      copyImage: async (dataUrl: string) => {
        try {
          const res = await fetch(dataUrl)
          const blob = await res.blob()
          if (typeof navigator !== 'undefined' && navigator.clipboard && window.ClipboardItem) {
            await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })])
            return { ok: true }
          }
          return { ok: false, error: '浏览器环境不支持写入剪贴板图片' }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : '写入剪贴板失败' }
        }
      },
      saveImage: async (payload: ImageSavePayload) => {
        try {
          const a = document.createElement('a')
          a.href = payload.dataUrl
          a.download = payload.suggestedName || `Screenshot_${Date.now()}.png`
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
          return { ok: true }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : '保存图片失败' }
        }
      },
      startRecord: async () => {
        return { ok: false, error: '录屏工具占位中' }
      },
      notifyPinReady: () => {},
      movePin: () => {},
      onScreenshotUpdate: () => () => {},
    },
  }

  return bridge
}
