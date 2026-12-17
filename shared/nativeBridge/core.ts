import type {
  AttachReadResult,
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
  CapsPaddleDownloadResult,
  CapsPaddleModelStatus,
  CapsPaddlePickResult,
  CapsPaddleProgress,
  CapsPaddleServiceResult,
  CapsSttRequest,
  CapsSttResult,
  CapsTtsRequest,
  CapsTtsResult,
  FlushItem,
  PluginCreateResult,
  PluginDeleteResult,
  PluginEnvironmentResult,
  PluginFileHandleStatResult,
  PluginFilePickerOptions,
  PluginFilesHomeResult,
  PluginFilesListResult,
  PluginFilesPickResult,
  PluginFilesTextResult,
  PluginHttpRequest,
  PluginHttpResult,
  PluginInstallResult,
  PluginKvGetResult,
  PluginKvKeysResult,
  PluginListResult,
  PluginScriptRunResult,
  PluginSourceResult,
  PluginWebViewCookiesResult,
  PluginWriteTypesResult,
} from '../ipc'
import type {
  NativeBridge,
  StorageFail,
  StorageImage,
  StorageInfo,
  StorageList,
  StorageOk,
  StorageRead,
  StorageRootResult,
  StorageYaml,
} from './types'
import { bytesToBase64, type BridgeOps } from './ops'

const PADDLE_OCR_TOTAL_BYTES = 1_700_000_000

export function createCoreBridge(ops: BridgeOps): Pick<
  NativeBridge,
  'local' | 'ws' | 'storage' | 'plugins' | 'caps' | 'setProxyHosts' | 'getProxyHosts'
> {
  const { call, isWeb, transport } = ops

  const local: NativeBridge['local'] = {
    read: (path) => call('local:read', path),
    readMedia: (path) => call('local:readMedia', path),
    readBytes: (path) => call('local:readBytes', path),
    write: (path, content) => call('local:write', path, content),
    writeBytes: (path, bytes) => call('local:writeBytes', path, bytesToBase64(bytes)),
    reveal: (path) => (isWeb ? Promise.resolve({ ok: true }) : call('local:reveal', path)),
    ensureVimConfig: () =>
      isWeb
        ? Promise.resolve({ ok: true, path: '/tmp/.vimrc', created: true })
        : call('local:ensureVimConfig'),
    pick: () => (isWeb ? Promise.resolve({ ok: false, canceled: true }) : call('local:pick')),
    pickAttach: () =>
      isWeb ? Promise.resolve({ ok: false, canceled: true }) : call('local:pickAttach'),
    readAttach: (path: string): Promise<AttachReadResult> => call('local:readAttach', path),
    watch: (paths) => (isWeb ? Promise.resolve({ ok: true }) : call('local:watch', paths)),
    onChanged: (cb) => (isWeb ? () => {} : ops.on<[string]>('local:changed', cb)),
  }

  const ws: NativeBridge['ws'] = {
    watch: (dirs) => call('ws:watch', dirs),
    onChanged: (cb) => ops.on('ws:changed', cb),
  }

  const storage: NativeBridge['storage'] = {
    info: (): Promise<StorageInfo> => call('storage:info'),
    setRoot: (dir?: string): Promise<StorageRootResult> => call('storage:setRoot', dir),
    pickRoot: () => call('storage:pickRoot'),
    list: (rel: string): Promise<StorageList> => call('storage:list', rel),
    read: (rel: string): Promise<StorageRead> => call('storage:read', rel),
    write: (rel, content): Promise<StorageOk | StorageFail> => call('storage:write', rel, content),
    writeImage: (rel, dataUrl): Promise<StorageOk | StorageFail> => call('storage:writeImage', rel, dataUrl),
    readImage: (rel): Promise<StorageImage> => call('storage:readImage', rel),
    writeBinary: (rel, dataUrl): Promise<StorageOk | StorageFail> => call('storage:writeBinary', rel, dataUrl),
    readBinary: (rel): Promise<StorageImage> => call('storage:readBinary', rel),
    move: (from, to) => call('storage:move', from, to),
    copy: (from, to) => call('storage:copy', from, to),
    remove: (rel) => call('storage:remove', rel),
    mkdir: (rel) => call('storage:mkdir', rel),
    reveal: (rel) => (isWeb ? Promise.resolve({ ok: true }) : call('storage:reveal', rel)),
    readYaml: (rel): Promise<StorageYaml> => call('storage:readYaml', rel),
    writeYaml: (rel, data) => call('storage:writeYaml', rel, data),
    readSession: (): Promise<StorageYaml> => call('storage:readSession'),
    writeSession: (data) => call('storage:writeSession', data),
    flush: (items: FlushItem[]): { ok: boolean; failed: string[] } =>
      transport.flushSync?.(items) ?? { ok: true, failed: [] },
  }

  const plugins: NativeBridge['plugins'] = isWeb
    ? {
        list: (): Promise<PluginListResult> => Promise.resolve({ ok: true, dir: '', entries: [] }),
        read: (): Promise<PluginSourceResult> => Promise.resolve({ ok: false, error: 'WebUI 模式暂不支持本地外部插件' }),
        dataRead: () => Promise.resolve({ ok: true, values: [] }),
        dataAppend: () => Promise.resolve({ ok: false, error: '插件数据仅桌面端可用' }),
        dataReplace: () => Promise.resolve({ ok: false, error: '插件数据仅桌面端可用' }),
        kvGet: (): Promise<PluginKvGetResult> => Promise.resolve({ ok: false, error: '插件 KV 仅桌面端可用' }),
        kvSet: () => Promise.resolve({ ok: false, error: '插件 KV 仅桌面端可用' }),
        kvDelete: () => Promise.resolve({ ok: false, error: '插件 KV 仅桌面端可用' }),
        kvKeys: (): Promise<PluginKvKeysResult> => Promise.resolve({ ok: false, error: '插件 KV 仅桌面端可用' }),
        http: (_req: PluginHttpRequest): Promise<PluginHttpResult> =>
          Promise.resolve({ ok: false, error: '插件网络请求仅桌面端可用' }),
        filesHome: (): Promise<PluginFilesHomeResult> => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
        filesList: (): Promise<PluginFilesListResult> => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
        filesRead: (): Promise<PluginFilesTextResult> => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
        filesWrite: () => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
        filesMkdir: () => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
        filesRemove: () => Promise.resolve({ ok: false, error: '插件文件仅桌面端可用' }),
        filesPick: (): Promise<PluginFilesPickResult> => Promise.resolve({ ok: false, error: '插件文件选择仅桌面端可用' }),
        filesHandleRead: (): Promise<PluginFilesTextResult> =>
          Promise.resolve({ ok: false, error: '插件文件选择仅桌面端可用' }),
        filesHandleWrite: () => Promise.resolve({ ok: false, error: '插件文件选择仅桌面端可用' }),
        filesHandleStat: (): Promise<PluginFileHandleStatResult> =>
          Promise.resolve({ ok: false, error: '插件文件选择仅桌面端可用' }),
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
        delete: (): Promise<PluginDeleteResult> => Promise.resolve({ ok: false, error: 'WebUI 模式暂不支持删除本地插件' }),
        webviewCookies: (): Promise<PluginWebViewCookiesResult> =>
          Promise.resolve({ ok: false, error: '插件网页登录态仅桌面端可用' }),
      }
    : {
        list: () => call('plugins:list'),
        read: (id) => call('plugins:read', id),
        dataRead: (id) => call('plugins:dataRead', id),
        dataAppend: (id, value) => call('plugins:dataAppend', id, value),
        dataReplace: (id, values) => call('plugins:dataReplace', id, values),
        kvGet: (id, key) => call('plugins:kvGet', id, key),
        kvSet: (id, key, value) => call('plugins:kvSet', id, key, value),
        kvDelete: (id, key) => call('plugins:kvDelete', id, key),
        kvKeys: (id) => call('plugins:kvKeys', id),
        http: (req) => call('plugins:http', req),
        filesHome: (id) => call('plugins:filesHome', id),
        filesList: (id, rel) => call('plugins:filesList', id, rel),
        filesRead: (id, rel) => call('plugins:filesRead', id, rel),
        filesWrite: (id, rel, text) => call('plugins:filesWrite', id, rel, text),
        filesMkdir: (id, rel) => call('plugins:filesMkdir', id, rel),
        filesRemove: (id, rel, recursive) => call('plugins:filesRemove', id, rel, recursive),
        filesPick: (id, opts: PluginFilePickerOptions) => call('plugins:filesPick', id, opts),
        filesHandleRead: (id, token) => call('plugins:filesHandleRead', id, token),
        filesHandleWrite: (id, token, text) => call('plugins:filesHandleWrite', id, token, text),
        filesHandleStat: (id, token) => call('plugins:filesHandleStat', id, token),
        filesHandleRelease: (id, token) => call('plugins:filesHandleRelease', id, token),
        clipboardWrite: (text) => call('plugins:clipboardWrite', text),
        setEnabled: (id, enabled) => call('plugins:setEnabled', id, enabled),
        reveal: (id) => call('plugins:reveal', id),
        create: (name) => call('plugins:create', name),
        writeTypes: (id) => call('plugins:writeTypes', id),
        detail: (id) => call('plugins:detail', id),
        runScript: (id, name) => call('plugins:runScript', id, name),
        installDeps: (id) => call('plugins:installDeps', id),
        installUxt: (filePath) => call('plugins:installUxt', filePath),
        delete: (id) => call('plugins:delete', id),
        webviewCookies: (id, webContentsId, url) => call('plugins:webviewCookies', id, webContentsId, url),
      }

  const caps: NativeBridge['caps'] = {
    ocr: (req: CapsOcrRequest): Promise<CapsOcrResult> => call('caps:ocr', req),
    tts: (req: CapsTtsRequest): Promise<CapsTtsResult> => call('caps:tts', req),
    stt: (req: CapsSttRequest): Promise<CapsSttResult> =>
      call('caps:stt', { ...req, samples: Array.from(req.samples) }),
    cacheGet: (key): Promise<CapsCacheGetResult> => call('caps:cacheGet', key),
    cacheSet: (key, value): Promise<CapsCacheSetResult> => call('caps:cacheSet', key, value),
    filesList: (req: CapsFilesListRequest): Promise<CapsFilesListResult> => call('caps:files:list', req),
    filesCreate: (req: CapsFilesCreateRequest): Promise<CapsFilesCreateResult> => call('caps:files:create', req),
    filesRetrieve: (req: CapsFilesRetrieveRequest): Promise<CapsFilesRetrieveResult> => call('caps:files:retrieve', req),
    filesDelete: (req: CapsFilesDeleteRequest): Promise<CapsFilesDeleteResult> => call('caps:files:delete', req),
    paddle: {
      pickDir: (): Promise<CapsPaddlePickResult> =>
        isWeb ? Promise.resolve({ canceled: true, dir: null }) : call('caps:paddle:pickDir'),
      status: (dir: string): Promise<CapsPaddleModelStatus> =>
        isWeb
          ? Promise.resolve({
              dir,
              installed: false,
              bytes: 0,
              totalBytes: PADDLE_OCR_TOTAL_BYTES,
              files: [],
              runtime: { installed: false },
              service: { state: 'stopped', baseUrl: '', model: '' },
            })
          : call('caps:paddle:status', dir),
      download: (dir: string): Promise<CapsPaddleDownloadResult> =>
        isWeb ? Promise.resolve({ ok: false, error: '模型下载只在桌面端可用' }) : call('caps:paddle:download', dir),
      start: (dir: string): Promise<CapsPaddleServiceResult> =>
        isWeb ? Promise.resolve({ ok: false, error: '本地服务只在桌面端可用' }) : call('caps:paddle:start', dir),
      stop: (): Promise<CapsPaddleServiceResult> => (isWeb ? Promise.resolve({ ok: true }) : call('caps:paddle:stop')),
      cancel: (): Promise<boolean> => (isWeb ? Promise.resolve(false) : call('caps:paddle:cancel')),
      onProgress: (cb: (p: CapsPaddleProgress) => void): (() => void) =>
        isWeb ? () => {} : ops.on<[CapsPaddleProgress]>('caps:paddle:progress', cb),
    },
  }


  return {
    setProxyHosts: (hosts) => call('llm-proxy:setHosts', hosts),
    getProxyHosts: () => call('llm-proxy:getHosts'),
    local,
    ws,
    storage,
    plugins,
    caps,
  }
}
