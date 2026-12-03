/**
 * 插件脚手架：设置页「创建插件」一键写出的模板文件。
 *
 * 模板本身放在 shared：主进程创建目录时直接用，渲染层的「重建 unyra.d.ts」
 * 也用同一份 `UNYRA_DTS`——模板只有一份，升级时不会两处漂移。
 *
 * 模板刻意拆成 main.tsx + src/settings.tsx + src/store.ts：新插件从第一天起
 * 就是多文件结构，作者不用先学「怎么拆」再改。
 */
import { PLUGIN_BUILD_SCRIPT } from './pluginBuildScript'

/** 宿主 `unyra` 模块的完整类型声明，写到插件根目录的 unyra.d.ts。 */
export const UNYRA_DTS = `/**
 * unyra 模块类型声明（应用自动生成，可用设置 → 插件里的「类型声明」按钮重建）。
 *
 * 这个文件只声明应用注入的模块；插件自己的模块照常 import './xxx'。
 */
declare module 'unyra' {
  import type { ComponentType, CSSProperties, RefAttributes } from 'react'

  export type PluginPermission = 'network' | 'notifications' | 'openExternal'

  export interface PluginManifest {
    name?: string
    version?: string
    description?: string
    author?: string
    main?: string
    /** 要求的最小 unyra API 大版本；如 "2" */
    apiVersion?: string
    /** 额外权限；未声明时对应 API 会抛错 */
    permissions?: PluginPermission[]
  }

  export interface TranscriptSegment {
    startMs: number
    endMs: number
    text: string
    speaker?: string
  }

  export interface Transcript {
    version: 1
    origin: 'stt' | 'subtitle'
    language?: string
    segments: TranscriptSegment[]
  }

  export type StreamHandle =
    | { kind: 'url'; url: string; headers?: Record<string, string> }
    | { kind: 'file'; path: string }

  export interface VideoSource {
    mediaId: string
    title: string
    durationMs?: number
    stream?: StreamHandle
    transcript?: Transcript
    transcriptError?: string
    collection?: {
      name: string
      items: Array<{ source: string; title: string; durationMs?: number; current?: boolean }>
    }
    pages?: Array<{ source: string; page: number; title: string; durationMs?: number; current?: boolean }>
  }

  export type PluginSettingType =
    | 'text'
    | 'password'
    | 'number'
    | 'select'
    | 'boolean'
    | 'textarea'
    | 'static'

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

  export interface PluginSettingsPageDef {
    id?: string
    title: string
    description?: string
    component: ComponentType
  }

  export interface PluginCommandDef {
    id: string
    title: string
    description?: string
    run(): void | Promise<void>
  }

  export interface PluginToastOptions {
    action?: { label: string; onClick: () => void }
  }

  export interface PluginUi {
    toast(message: string, opts?: PluginToastOptions): void
    notify(payload: { title: string; body?: string }): Promise<{ ok: boolean; error?: string }>
    openExternal(url: string): Promise<void>
  }

  export interface PluginPages {
    open(id?: string): boolean
    list(): string[]
  }

  export interface PluginKvStore {
    get<T = unknown>(key: string): Promise<T | undefined>
    set(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
    keys(): Promise<string[]>
  }

  export type PluginHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'

  export interface PluginHttpRequest {
    url: string
    method?: PluginHttpMethod
    headers?: Record<string, string>
    body?: string
    timeoutMs?: number
  }

  export type PluginHttpResult =
    | { ok: true; status: number; finalUrl: string; body: string; truncated?: boolean }
    | { ok: false; error: string }

  export type PluginMediaSourceKind = 'video' | 'audio'
  export type PluginMediaProvides = 'stream' | 'transcript'

  export interface PluginMediaSourceDef {
    id?: string
    name?: string
    kinds?: PluginMediaSourceKind[]
    provides?: PluginMediaProvides[]
    createFields?: PluginSettingField[]
    match(input: string): { input: string } | null
    resolve(ctx: UnyraApi, matched: { input: string }): Promise<VideoSource>
    resolveTranscript?(ctx: UnyraApi, matched: { input: string }): Promise<Transcript>
    onTest?(ctx: UnyraApi): Promise<{ ok: boolean; message?: string }>
  }

  export interface PluginStorage {
    read<T = unknown>(): Promise<T[]>
    write(values: unknown[]): Promise<void>
    append(value: unknown): Promise<void>
    readonly kv: PluginKvStore
  }

  export interface PluginDataStore extends PluginStorage {
    replace(values: unknown[]): Promise<void>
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

  export interface PluginTheme {
    readonly colors: Readonly<PluginThemeColors>
    readonly fonts: Readonly<{ sans: string; mono: string }>
    readonly radius: Readonly<{ sm: string; md: string; lg: string }>
    /** 当前主题名，如 light / dark / sepia / cyber */
    readonly mode: string
    isDark(): boolean
    /** CSS 变量引用；name 可写 '--color-card' 或 'color-card'，返回 var(...) */
    cssVar(name: string, fallback?: string): string
    /** 主题切换时回调；返回取消订阅函数 */
    subscribe(listener: () => void): () => void
  }

  export type PluginFetchResult = PluginHttpResult

  /** unyra.WebView 读到的 Cookie；来自该插件自己的 persist:plugin-uuid 分区。 */
  export interface PluginWebViewCookie {
    name: string
    value: string
    domain: string
    path: string
    secure: boolean
    httpOnly: boolean
    session: boolean
    expirationDate?: number
    sameSite?: string
  }

  export interface PluginWebViewHandle {
    /** 跳到指定 http(s) 地址；非法地址会抛错 */
    navigate(url: string): void
    /** 读当前 webview 分区、指定 URL 的 Cookie；不传 URL 则读全部分区 Cookie */
    getCookies(url?: string): Promise<PluginWebViewCookie[]>
  }

  export interface PluginWebViewProps {
    src?: string
    title?: string
    className?: string
    style?: CSSProperties
  }

  export type PluginWebViewComponent = ComponentType<PluginWebViewProps & RefAttributes<PluginWebViewHandle>>

  export interface UnyraApi {
    /** 宿主当前 unyra API 版本（如 "2"） */
    readonly apiVersion: string
    /** 应用版本号，如 "1.2.3" */
    readonly appVersion: string
    /** 当前界面语言（zh / en） */
    readonly locale: string
    /** 宿主平台（win32 / darwin / linux / web） */
    readonly platform: string
    readonly manifest: Readonly<PluginManifest>
    readonly fields: Readonly<Record<string, string | number | boolean>>
    /** 读写 data.jsonl：read / write / append；另有 storage.kv */
    readonly storage: PluginStorage
    /** @deprecated 旧名，等价于 storage（read / append / replace） */
    readonly data: PluginDataStore
    /** 应用主题令牌：值是 var(--color-*) 引用，跟主题切换实时生效 */
    readonly theme: PluginTheme
    /** 插件专属网页：分区固定为 persist:plugin-{插件 uuid}，只提供跳转与读 Cookie */
    readonly WebView: PluginWebViewComponent
    /** 打开自己的某个页面页签；不传 id 时打开第一页 */
    readonly pages: PluginPages
    /** 插件命令：出现在顶栏插件菜单，也可自己 execute */
    readonly commands: {
      register(command: PluginCommandDef): void
      execute(id: string): Promise<void>
      list(): Array<{ id: string; title: string; description?: string }>
    }
    /** 应用内提示、系统通知与打开浏览器 */
    readonly ui: PluginUi
    /** 通用 HTTP 请求；需要 manifest.permissions 声明 network */
    readonly http: { request(req: PluginHttpRequest): Promise<PluginHttpResult> }
    asset(path: string): string
    /** @deprecated 只读 GET 的旧通道；需要方法/请求体时用 http.request */
    fetch(url: string, opts?: { headers?: Record<string, string> }): Promise<PluginFetchResult>
    log(...args: unknown[]): void
    /** 注册插件页面；可多次调用，不同页面必须用不同 id。返回取消注册函数。 */
    registerPage(page: PluginSettingsPageDef): () => void
    /** @deprecated 旧名，等价于 registerPage；现在也支持多页。 */
    registerSettingsPage(page: PluginSettingsPageDef): void
    registerMediaSource(source: PluginMediaSourceDef): void
    /** 卸载 / 重新加载时执行清理；返回取消注册函数 */
    onDispose(fn: () => void): () => void
  }

  export const apiVersion: string
  export const appVersion: string
  export const locale: string
  export const platform: string
  export const manifest: Readonly<PluginManifest>
  export const fields: Readonly<Record<string, string | number | boolean>>
  export const storage: PluginStorage
  export const data: PluginDataStore
  export const theme: PluginTheme
  export const WebView: PluginWebViewComponent
  export const pages: PluginPages
  export const commands: {
    register(command: PluginCommandDef): void
    execute(id: string): Promise<void>
    list(): Array<{ id: string; title: string; description?: string }>
  }
  export const ui: PluginUi
  export const http: { request(req: PluginHttpRequest): Promise<PluginHttpResult> }
  export function asset(path: string): string
  export function fetch(url: string, opts?: { headers?: Record<string, string> }): Promise<PluginFetchResult>
  export function log(...args: unknown[]): void
  export function registerPage(page: PluginSettingsPageDef): () => void
  export function registerSettingsPage(page: PluginSettingsPageDef): void
  export function registerMediaSource(source: PluginMediaSourceDef): void
  export function onDispose(fn: () => void): () => void
}
`

const MAIN_TSX = `/**
 * 插件入口：尽量只做注册，具体逻辑放 src/。
 *
 * 宿主把 \`unyra\` 指向应用注入的 API；相对路径 import 会被宿主的模块加载器
 * 按文件名解析，支持 ./、../、省略扩展名与目录 index。
 */
import * as unyra from 'unyra'
import { SettingsPage } from './src/settings'

unyra.registerPage({
  id: 'settings',
  title: unyra.manifest.name || '新插件',
  description: '插件模板自带的配置页',
  component: SettingsPage,
})

/*
 * 需要更多页面时继续调用 registerPage（id 不能重复）：
 *
 * unyra.registerPage({ id: 'detail', title: '详情', component: DetailPage })
 *
 * 需要顶栏菜单里的命令时：
 *
 * unyra.commands.register({
 *   id: 'refresh',
 *   title: '刷新缓存',
 *   run: () => unyra.ui.toast('已刷新'),
 * })
 *
 * 需要音视频来源时，在 src/ 里另开模块并注册：
 *
 * import { source } from './src/source'
 * unyra.registerMediaSource(source)
 *
 * 有定时器 / 订阅 / WebView 时要 onDispose 清理，热重载才不会泄漏：
 *
 * const timer = setInterval(...)
 * unyra.onDispose(() => clearInterval(timer))
 */
`

const SETTINGS_TSX = `import { useEffect, useState } from 'react'
import * as unyra from 'unyra'
import { loadConfig, saveConfig, type DemoConfig } from './store'

const c = unyra.theme.colors

const ui = {
  page: {
    maxWidth: 720,
    margin: '0 auto',
    padding: '28px 32px 56px',
    boxSizing: 'border-box' as const,
    color: c.text,
    fontFamily: unyra.theme.fonts.sans,
  },
  title: { margin: 0, fontSize: 18, fontWeight: 650, color: c.textStrong },
  subtitle: { margin: '6px 0 0', fontSize: 12.5, lineHeight: 1.7, color: c.textSoft },
  card: {
    marginTop: 20,
    padding: '18px 20px 20px',
    border: '1px solid ' + c.border,
    borderRadius: unyra.theme.radius.lg,
    background: c.card,
  },
  label: { display: 'block', fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: c.text },
  input: {
    width: '100%',
    height: 34,
    padding: '0 10px',
    boxSizing: 'border-box' as const,
    border: '1px solid ' + c.borderStrong,
    borderRadius: unyra.theme.radius.md,
    background: c.elevated,
    color: c.text,
    fontSize: 12.5,
    fontFamily: 'inherit',
    outline: 'none',
  },
  button: {
    height: 34,
    padding: '0 13px',
    border: '1px solid ' + c.accent,
    borderRadius: unyra.theme.radius.md,
    background: c.accent,
    color: c.canvas,
    fontSize: 12.5,
    fontFamily: 'inherit',
    cursor: 'pointer',
  },
  note: { marginTop: 12, fontSize: 12, lineHeight: 1.6, color: c.textSoft },
}

export function SettingsPage() {
  const [config, setConfig] = useState<DemoConfig | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void loadConfig()
      .then(setConfig)
      .catch((err) => setNote(err instanceof Error ? err.message : String(err)))
  }, [])

  const save = async () => {
    if (!config) return
    setBusy(true)
    setNote('')
    try {
      await saveConfig(config)
      setNote('已写入 data.jsonl。')
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={ui.page}>
      <h2 style={ui.title}>{unyra.manifest.name || '新插件'}</h2>
      <p style={ui.subtitle}>
        {unyra.manifest.description || '这是脚手架生成的配置页，直接改成你要的样子。'}
      </p>

      <div style={ui.card}>
        <label style={ui.label} htmlFor="demo-greeting">一句配置</label>
        <input
          id="demo-greeting"
          style={ui.input}
          value={config?.greeting ?? ''}
          placeholder="写点什么，然后保存"
          onChange={(e) => {
            setConfig((prev) => ({ ...(prev ?? { greeting: '', count: 0 }), greeting: e.target.value }))
          }}
        />

        <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
          <button type="button" style={ui.button} disabled={busy || !config} onClick={() => void save()}>
            {busy ? '保存中…' : '保存'}
          </button>
          <span style={ui.note}>
            {config ? '已读取 ' + config.count + ' 条记录' : '读取中…'}
          </span>
        </div>

        {note && <p style={ui.note}>{note}</p>}
        <p style={{ ...ui.note, color: c.textFaint }}>
          配色全部来自 unyra.theme，切换应用主题时这里会一起变。
        </p>
      </div>
    </div>
  )
}
`

const STORE_TS = `import * as unyra from 'unyra'

export interface DemoConfig {
  greeting: string
  count: number
}

const DEFAULTS: DemoConfig = { greeting: '', count: 0 }

/** 读 data.jsonl：取最后一条对象，坏行由宿主跳过。 */
export async function loadConfig(): Promise<DemoConfig> {
  const rows = await unyra.storage.read<Partial<DemoConfig>>()
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]
    if (row && typeof row === 'object') return { ...DEFAULTS, ...row }
  }
  return { ...DEFAULTS }
}

/** 整份替换成一条配置，避免每次保存都往文件里追加。 */
export async function saveConfig(config: DemoConfig): Promise<void> {
  await unyra.storage.write([{ ...config, updatedAt: Date.now() }])
}
`

const README_MD = `# 插件骨架

这个目录由应用的「设置 → 插件 → 创建插件」一键生成。

- \`manifest.json\`：名称、版本、入口文件、API 版本与权限
- \`main.tsx\`：入口，只做注册
- \`src/\`：自己的模块，可以继续拆任意层级
- \`unyra.d.ts\`：宿主 \`unyra\` 模块的类型声明（完整 API 文档也在这里）
- \`package.json\` / \`tsconfig.json\`：开发依赖与类型检查；先在插件目录执行 \`npm install\`
- \`scripts/build.mjs\`：插件自带的 production 构建脚本，\`npm run build\` 调用
- \`assets/\`：静态资源，用 \`unyra.asset('logo.png')\` 取地址
- \`data.jsonl\`：插件数据，用 \`unyra.storage\` 读写
- \`kv.json\`：插件键值小存储，用 \`unyra.storage.kv\` 读写
- \`cover.*\`：设置页与顶栏里的封面

改完源码后在设置页点该插件的「重新加载」，不用重启应用。

## 能注册什么

- \`unyra.registerPage({ id, title, component })\`：插件页面，可多页；顶栏插件菜单打开第一页
- \`unyra.commands.register({ id, title, run })\`：顶栏插件菜单里的命令
- \`unyra.registerMediaSource(source)\`：音视频来源，最多一个

旧接口 \`registerSettingsPage\` 仍然可用，等价于 \`registerPage\`。

## 运行时能力

- \`unyra.storage\`：data.jsonl 的 read / write / append，\`storage.kv\` 是键值小存储
- \`unyra.http.request({ url, method, headers, body })\`：通用 HTTP；需在 manifest 声明 \`network\`
- \`unyra.ui.toast / notify / openExternal\`：应用内提示、系统通知、系统浏览器
- \`unyra.pages.open(id)\`：在自己的插件里跳转到另一页
- \`unyra.theme\` / \`unyra.WebView\` / \`unyra.asset()\`：主题令牌、插件网页、静态资源
- \`unyra.onDispose(fn)\`：卸载或重新加载时清理定时器、订阅与 WebView

## manifest 的权限

\`permissions\` 目前只控制本批新增的高风险能力：

- \`network\`：\`unyra.http.request\`
- \`notifications\`：\`unyra.ui.notify\`
- \`openExternal\`：\`unyra.ui.openExternal\`

未声明就调用会当场抛错。插件仍与应用同渲染上下文，权限是产品边界与告知，
不是恶意代码沙箱；不要安装来路不明的插件。

## 生产构建

\`\`\`bash
npm install
npm run build
\`\`\`

产物是 \`dist/<name>-<version>.uxt\`：里面是合并后的 \`main.js\`、
\`assets/\`、\`cover.*\` 和写入了 \`main: "main.js"\` 的 \`manifest.json\`。
构建脚本用插件自己的 \`node_modules\`，不依赖应用仓库路径。把 \`.uxt\` 拖进
应用的「设置 → 插件」页即可安装。

> \`tsconfig.json\` 里的 \`include\` 必须把 \`unyra.d.ts\` 包进去，否则 IDE 的
> TypeScript 程序根本不会加载这份环境声明。\`package.json\` 只用于安装开发
> 依赖和提供构建命令——运行时 React 与 \`unyra\` 都由宿主注入，应用不会加载
> 插件自己的 \`node_modules\`。
`

const TSCONFIG_JSON = `{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "jsxImportSource": "react",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "allowImportingTsExtensions": true,
    "types": []
  },
  "include": ["**/*.ts", "**/*.tsx", "**/*.d.ts"],
  "exclude": ["node_modules", "assets"]
}
`

const PACKAGE_JSON = `{
  "name": "unyra-plugin",
  "private": true,
  "version": "0.1.0",
  "description": "开发依赖与构建脚本；运行时 React 与 unyra 由宿主注入。",
  "scripts": {
    "typecheck": "tsc --noEmit",
    "build": "node scripts/build.mjs"
  },
  "devDependencies": {
    "@types/react": "^19.3.0",
    "esbuild": "^0.28.2",
    "typescript": "^5.6.0"
  }
}
`

const COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="270" viewBox="0 0 720 270">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fdf8f1"/>
      <stop offset="1" stop-color="#f1e3d3"/>
    </linearGradient>
  </defs>
  <rect width="720" height="270" fill="url(#g)"/>
  <rect x="64" y="72" width="78" height="78" rx="19" fill="#2b241c"/>
  <path d="M88 94h10v20h20v10H98v20H88V96z" fill="#fffdfa"/>
  <text x="170" y="124" font-family="Georgia, 'Times New Roman', serif" font-size="48" font-weight="600" fill="#2b241c">Plugin</text>
  <text x="172" y="163" font-family="-apple-system, 'Segoe UI', sans-serif" font-size="16" fill="#7c7167">unyra 模块化插件骨架</text>
</svg>
`

export interface ScaffoldFile {
  /** 相对插件目录的路径，正斜杠 */
  path: string
  content: string
}

/** 生成一套可直接运行的最小插件骨架（未启用，创建后由用户打开开关）。 */
export function scaffoldPluginFiles(name: string): ScaffoldFile[] {
  const display = name.trim().slice(0, 60) || '新插件'
  const manifest = {
    name: display,
    version: '0.1.0',
    description: '脚手架生成的示例插件',
    main: 'main.tsx',
    apiVersion: '2',
  }
  return [
    { path: 'manifest.json', content: JSON.stringify(manifest, null, 2) + '\n' },
    { path: 'main.tsx', content: MAIN_TSX },
    { path: 'src/settings.tsx', content: SETTINGS_TSX },
    { path: 'src/store.ts', content: STORE_TS },
    { path: 'unyra.d.ts', content: UNYRA_DTS },
    { path: 'tsconfig.json', content: TSCONFIG_JSON },
    { path: 'package.json', content: PACKAGE_JSON },
    { path: 'scripts/build.mjs', content: PLUGIN_BUILD_SCRIPT },
    { path: 'README.md', content: README_MD },
    { path: 'cover.svg', content: COVER_SVG },
    { path: 'data.jsonl', content: '' },
    { path: 'kv.json', content: '{}\n' },
  ]
}
