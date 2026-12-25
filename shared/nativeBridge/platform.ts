import type {
  CloseAction,
  CloseBehavior,
  CropBoxInput,
  DesignPreviewStatus,
  ExamOpenResult,
  ExportPdfPayload,
  ExportPdfResult,
  NoticeSettings,
  SaveBinaryPayload,
  SaveBinaryResult,
  SaveFilter,
  UpdateChannel,
  UpdateState,
} from '../ipc'
import type { NativeBridge } from './types'
import { browserDownload, type BridgeOps } from './ops'

export function createPlatformBridge(ops: BridgeOps): Pick<
  NativeBridge,
  | 'setUiLocale'
  | 'getUiLocale'
  | 'saveText'
  | 'saveBinary'
  | 'exportPdf'
  | 'pathForFile'
  | 'update'
  | 'window'
  | 'examHost'
  | 'examGuest'
  | 'devConsole'
  | 'designPreview'
  | 'notice'
  | 'shell'
> {
  const { call, send, on, isWeb, transport, webNoticeImageCache } = ops
  const notifyClickListeners = new Set<(tag?: string) => void>()

  const update: NativeBridge['update'] = isWeb
    ? {
        state: () => Promise.resolve({ phase: 'idle' } as UpdateState),
        check: () => Promise.resolve({ phase: 'idle' } as UpdateState),
        download: () => Promise.resolve({ phase: 'idle' } as UpdateState),
        getAuto: () => Promise.resolve(false),
        setAuto: () => Promise.resolve(false),
        getChannel: () => Promise.resolve('stable' as UpdateChannel),
        setChannel: (c) => Promise.resolve(c),
        speedTest: () => Promise.resolve({ error: 'Speed test is unavailable in web mode' } as const),
        install: () => Promise.resolve({ ok: false }),
        openRelease: () => {
          window.open('https://github.com/maplexrain/unyra/releases', '_blank')
          return Promise.resolve(true)
        },
        onState: () => () => {},
      }
    : {
        state: () => call('update:state'),
        check: () => call('update:check'),
        download: () => call('update:download'),
        getAuto: () => call('update:getAuto'),
        setAuto: (value: boolean) => call('update:setAuto', value),
        getChannel: () => call('update:getChannel'),
        setChannel: (value: UpdateChannel) => call('update:setChannel', value),
        speedTest: () => call('update:speedTest'),
        install: () => call('update:install'),
        openRelease: () => call('update:openRelease'),
        onState: (cb) => on('update:state', cb),
      }

  const windowBridge: NativeBridge['window'] = {
    minimize: () => (isWeb ? undefined : send('window:minimize')),
    toggleMaximize: () => (isWeb ? undefined : send('window:toggleMaximize')),
    close: () => (isWeb ? window.close() : send('window:close')),
    isMaximized: () => (isWeb ? Promise.resolve(false) : call('window:isMaximized')),
    devtools: () => (isWeb ? undefined : send('window:devtools')),
    onMaximizeChange: (cb) => (isWeb ? () => {} : on<[boolean]>('window:maximizeChange', cb)),
    beep: () => (isWeb ? undefined : send('window:beep')),
    capture: (rect) =>
      isWeb ? Promise.resolve({ ok: false, error: 'Full-screen capture is not supported in Web mode' }) : call('window:capture', rect),
    logoSource: () => (isWeb ? Promise.resolve('') : call('app:logoSource')),
    setAppIcon: (dataUrl) => (isWeb ? Promise.resolve(true) : call('app:setAppIcon', dataUrl)),
    setTrayUnread: (payload) => (isWeb ? Promise.resolve(true) : call('app:setTrayUnread', payload)),
    notify: async (payload) => {
      if (!isWeb) return call('notify', payload)
      if (typeof Notification !== 'undefined') {
        const show = (permission: NotificationPermission) => {
          if (permission !== 'granted') return false
          const n = new Notification(payload.title, { body: payload.body, silent: payload.silent })
          n.onclick = () => {
            window.focus()
            for (const listener of [...notifyClickListeners]) listener(payload.tag)
          }
          return true
        }
        if (Notification.permission === 'granted') {
          show('granted')
          return { ok: true }
        }
        if (Notification.permission !== 'denied') {
          const p = await Notification.requestPermission()
          if (show(p)) return { ok: true }
        }
      }
      return { ok: true }
    },
    onNotifyClick: (cb) => {
      if (!isWeb) return on<[string | undefined]>('window:notifyClick', (tag) => cb(tag))
      notifyClickListeners.add(cb)
      return () => {
        notifyClickListeners.delete(cb)
      }
    },
    flashTop: () => (isWeb ? undefined : send('window:flashTop')),
    getFocusedApp: async () => {
      try {
        return await call<string>('window:getFocusedApp')
      } catch {
        return isWeb ? 'Unyra (Web mode)' : 'Unyra'
      }
    },
  }

  const cropPayload = (payload: {
    imagePath: string
    box: CropBoxInput
    rotate?: number
    sheetRotate?: number
  }) => payload

  const examHost: NativeBridge['examHost'] = isWeb
    ? {
        open: (): Promise<ExamOpenResult> => Promise.resolve({ ok: true, reused: true }),
        push: () => {},
        command: () => {},
        close: () => {},
        onEvent: () => () => {},
        onClosed: () => () => {},
      }
    : {
        open: (payload) => call('exam:open', payload),
        push: (payload) => send('exam:push', payload),
        command: (payload) => send('exam:command', payload),
        close: () => send('exam:close'),
        onEvent: (cb) => on('exam:windowEvent', cb),
        onClosed: (cb) => on<[{ reason: string }]>('exam:windowClosed', cb),
        cropImage: (payload) => call('exam:cropImage', cropPayload(payload)),
        previewCrop: (payload) => call('exam:previewCrop', cropPayload(payload)),
        rotateSheet: (payload) => call('exam:rotateSheet', payload),
      }

  const examGuest: NativeBridge['examGuest'] = isWeb
    ? {
        emit: () => {},
        getInitialState: () => Promise.resolve(null),
        onState: () => () => {},
        onCommand: () => () => {},
        onConfirmClose: () => () => {},
        setFullscreen: () => {},
        allowClose: () => {},
      }
    : {
        emit: (payload) => send('exam:emit', payload),
        getInitialState: () => call('exam:getInitialState'),
        onState: (cb) => on('exam:state', cb),
        onCommand: (cb) => on('exam:command', cb),
        onConfirmClose: (cb) => on('exam:confirmClose', cb),
        setFullscreen: (onState) => send('exam:fullscreen', onState === true),
        allowClose: () => send('exam:allowClose'),
        cropImage: (payload) => call('exam:cropImage', cropPayload(payload)),
        previewCrop: (payload) => call('exam:previewCrop', cropPayload(payload)),
        rotateSheet: (payload) => call('exam:rotateSheet', payload),
      }

  const devConsole: NativeBridge['devConsole'] = isWeb
    ? {
        open: () => Promise.resolve({ ok: false, error: 'The developer console is only available in the desktop app' }),
        logs: () => Promise.resolve([]),
        onEntry: () => () => {},
      }
    : {
        open: () => call('dev:open'),
        logs: () => call('dev:logs'),
        onEntry: (cb) => on('dev:entry', cb),
      }

  const webDesignStatus = (): Promise<DesignPreviewStatus> =>
    Promise.resolve({
      running: false,
      port: 0,
      url: '',
      fileCount: 0,
      error: 'Design preview is desktop-only',
    })

  const designPreview: NativeBridge['designPreview'] = {
    status: () => (isWeb ? webDesignStatus() : call('designPreview:status')),
    ensure: () => (isWeb ? webDesignStatus() : call('designPreview:ensure')),
  }

  const notice: NativeBridge['notice'] = {
    get: () => call('notice:get'),
    set: (patch: Partial<NoticeSettings>) => call('notice:set', patch),
    getCachedImage: (url: string) =>
      isWeb ? Promise.resolve(webNoticeImageCache.get(url) ?? null) : call('notice:getCachedImage', url),
    cacheImage: (url: string, dataUrl: string) => {
      if (isWeb) {
        webNoticeImageCache.set(url, dataUrl)
        return Promise.resolve(true)
      }
      return call('notice:cacheImage', url, dataUrl)
    },
    clearImageCache: () => {
      if (isWeb) {
        webNoticeImageCache.clear()
        return Promise.resolve(true)
      }
      return call('notice:clearImageCache')
    },
  }

  const shell: NativeBridge['shell'] = {
    getCloseBehavior: () => (isWeb ? Promise.resolve('close' as CloseBehavior) : call('shell:getCloseBehavior')),
    setCloseBehavior: (value: CloseBehavior) =>
      isWeb ? Promise.resolve('close' as CloseBehavior) : call('shell:setCloseBehavior', value),
    decideClose: (action: CloseAction, remember: boolean) =>
      isWeb
        ? Promise.resolve({ ok: true, behavior: 'close' as CloseBehavior })
        : call('window:closeDecision', action, remember),
    openExternal: (url: string) => {
      if (isWeb) {
        window.open(url, '_blank')
        return Promise.resolve(true)
      }
      return call('shell:openExternal', url)
    },
    hideToTray: () => (isWeb ? undefined : send('window:hideToTray')),
    onCloseRequested: (cb) => (isWeb ? () => {} : on('window:closeRequested', cb)),
  }

  return {
    setUiLocale: (l: string) => {
      if (!isWeb) send('ui-locale', l)
    },
    getUiLocale: () => (isWeb ? Promise.resolve('') : call('ui-locale:get')),
    saveText: async (payload: {
      suggestedName?: string
      content: string
      title?: string
      filters?: SaveFilter[]
    }) => {
      if (!isWeb) return call('file:saveText', payload)
      const name = payload.suggestedName || 'download.txt'
      return browserDownload(name, new Blob([payload.content], { type: 'text/plain;charset=utf-8' }))
    },
    saveBinary: async (payload: SaveBinaryPayload): Promise<SaveBinaryResult> => {
      if (!isWeb) return call('file:saveBinary', payload)
      try {
        const bytes =
          typeof payload.data === 'string'
            ? Uint8Array.from(atob(payload.data), (c) => c.charCodeAt(0))
            : payload.data
        const name = payload.suggestedName || 'goal.unr'
        return browserDownload(name, new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' }))
      } catch (err) {
        return { ok: false, error: String(err) }
      }
    },
    exportPdf: async (payload: ExportPdfPayload): Promise<ExportPdfResult> => {
      if (!isWeb) return call('file:exportPdf', payload)
      window.print()
      return { ok: true, path: payload.suggestedName || 'export.pdf', bytes: 0 }
    },
    pathForFile: (file: File) => transport.pathForFile?.(file) ?? file.name,
    update,
    window: windowBridge,
    examHost,
    examGuest,
    devConsole,
    designPreview,
    notice,
    shell,
  }
}