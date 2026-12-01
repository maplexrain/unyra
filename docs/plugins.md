# 插件系统

插件是用户自己放进数据目录的本地代码。应用本体不含任何平台知识；平台适配
（视频站点、播客……）与插件自己的设置界面都由插件提供。

## 目录

一个插件就是一个 uuid 目录，放在数据根下：

```
{root}/plugins/
├─ enabled.json                启用清单（version 2，只存 uuid）
└─ {uuid}/
   ├─ manifest.json            展示信息
   ├─ main.{js|jsx|ts|tsx}     入口，插件在这里完成注册
   ├─ src/                     自己的模块（可继续拆任意层级）
   ├─ unyra.d.ts               宿主 API 的类型声明（只给编辑器，不进运行时）
   ├─ tsconfig.json            编辑器 / tsc 的项目配置（必须 include 到 unyra.d.ts）
   ├─ package.json             开发依赖，以及详情页里可一键执行的 scripts；应用不用于加载插件
   ├─ cover.{png|jpg|jpeg|webp|svg}
   ├─ assets/                  静态资源，经 unyra.asset() 暴露
   └─ data.jsonl               插件私有数据，一行一个 JSON 值
```

`manifest.json` 可写 `name / version / description / author / main`。
`main` 省略时按 `main.tsx → main.ts → main.jsx → main.js` 找第一个。
目录名必须是 uuid；其他目录、旧的单文件 `plugins/*.js` 一律不识别。
插件默认关，用户要在「设置 → 插件」里逐个打开；`enabled.json` 跟着数据目录走。

设置里的插件列表项可以点进二级详情页：上半显示 manifest、目录、入口大小 /
修改时间与已注册能力；下半检测本机 `node.exe` / `npm`，读取插件目录的
`package.json`，把每个 `scripts` 列出来并给出「运行」按钮。运行前主进程会再
校验脚本名确实存在于该 `package.json`，输出回显在详情页，单次最长 10 分钟。

「设置 → 插件 → 创建插件」会一键写出上面这套多文件骨架（manifest、入口、
`src/settings.tsx`、`src/store.ts`、`unyra.d.ts`、`tsconfig.json`、`package.json`、
README、封面、空 data.jsonl），创建后默认不启用。每行的「类型声明」按钮可以把
当前应用内置的 `unyra.d.ts` 重新写进插件目录，升级类型提示不用手抄。

IDE 里的类型推断需要插件目录自己的 `tsconfig.json`：TypeScript 不会因为
`unyra.d.ts` 放在旁边就自动加载它，必须由 `include`（模板里是
`["**/*.ts", "**/*.tsx", "**/*.d.ts"]`）把它纳入项目。`package.json` 不是项目
识别的必要条件，但它负责安装 `@types/react` 和 `typescript`；在插件目录执行
一次 `npm install` 后，JSX 与 `React.ComponentType` 才有类型。插件装载不会
读取 `package.json`，也不会加载 `node_modules`；设置详情页只读它的 `scripts`
供开发者手动执行，不参与插件运行时。

## 模块化

入口不是唯一文件：插件目录里的 `.ts / .tsx / .js / .jsx / .json` 都可以被相对
import。渲染层有一个轻量模块加载器，按文件路径解析，不引入打包器：

- 支持 `./`、`../`、省略扩展名、目录 `index`；
- 扩展名优先级 `ts → tsx → js → jsx → mjs → cjs → json`；
- `import data from './config.json'` 按 JSON 数据模块处理；
- 每个模块单独 Sucrase 编译并缓存，循环依赖返回已开始执行的 exports；
- 路径越出插件根目录直接报错；`.d.ts`、`manifest.json`、`data.jsonl`、
  `cover.*`、`README.md`、`package.json`、`tsconfig.json`、`assets/`、
  `node_modules`、隐藏目录不进入源码集合；- 单模块上限 512 KB、源码总量 6 MB、最多 300 个文件；入口上限仍是 2 MB。

## 入口与 `unyra`

入口由渲染层用 Sucrase 编译（TypeScript / JSX / import 都支持），执行时
`require('unyra')` 指向宿主注入的 API，所以插件源码写：

```tsx
import * as React from 'react'
import * as unyra from 'unyra'
import { SettingsPage } from './src/settings'

unyra.registerSettingsPage({
  id: 'settings',
  title: '示例插件',
  component: SettingsPage,
})
```

白名单依赖只有 `unyra`、`react`、`react/jsx-runtime`、`react/jsx-dev-runtime`；
引入别的模块会当场报错，错误落在设置页里该插件那一行，不会白屏。

## 两个注册 API

目前只开放两个扩展点，每个插件各最多注册一次；重复注册会让整个入口装载失败。

### 配置页

```ts
unyra.registerSettingsPage({
  id?: string,          // 页内 id，只有一页时可省
  title: string,
  description?: string,
  component: React.ComponentType,
})
```

顶栏「插件」按钮悬停列出**所有已启用插件**。点一项打开独立页签，页签内容就是
这个组件——插件自己的 hooks、事件、样式、数据读写都归插件管，宿主只提供滚动容器
和错误边界。没有注册配置页的插件点开是占位说明。

### 音视频来源

```ts
unyra.registerMediaSource({
  id?: string,
  name?: string,
  kinds?: ('video' | 'audio')[],        // 默认 ['video']
  provides?: ('stream' | 'transcript')[], // 默认 ['stream']
  createFields?: PluginSettingField[],   // 创建视频时逐条填
  match(input) { ... },
  resolve(ctx, matched) { ... },
  resolveTranscript?(ctx, matched) { ... },
  onTest?(ctx) { ... },
})
```

派发顺序是 `match → resolve → 宿主归一字幕与时长对账`。`ctx` 是 `UnyraApi`，
`ctx.fields` 是本次创建时填写的 `createFields` 值。`match` 抛错只当不匹配。

## 运行时能力

| API | 说明 |
| --- | --- |
| `unyra.manifest` | `manifest.json` 的只读快照 |
| `unyra.fields` | 视频创建字段；配置页里是空对象 |
| `unyra.storage.read<T>()` | 读 `data.jsonl`，坏行跳过 |
| `unyra.storage.write(values)` | 整份替换（保存配置用这个，不要每次 append） |
| `unyra.storage.append(value)` | 追加一个可 JSON 序列化的值 |
| `unyra.data.*` | 旧名，`storage` 的兼容别名；`replace` = `write`，另有 `append` |
| `unyra.theme.colors` | 应用主题色，值是 `var(--color-*)` 引用 |
| `unyra.theme.fonts` | `sans` / `mono`，值是 `var(--font-*)` 引用 |
| `unyra.theme.radius` | `sm` / `md` / `lg` |
| `unyra.theme.mode` | 当前主题名（`light` / `dark` / `sepia` / `cyber`……） |
| `unyra.theme.isDark()` | 当前是否深色（按 computed `color-scheme`） |
| `unyra.theme.cssVar(name, fallback?)` | 生成 `var(--x)` / `var(--x, fallback)` |
| `unyra.theme.subscribe(fn)` | 主题属性变化时回调，返回取消订阅函数 |
| `unyra.WebView` | 插件专属 `webview` 组件，分区固定 `persist:plugin-{uuid}`；ref 提供 `navigate` / `getCookies` |
| `unyra.asset('logo.png')` | 得到 `unyra-plugin://{uuid}/assets/logo.png` |
| `unyra.fetch(url, opts)` | 经主进程发只读 GET（20 秒超时，请求头只允许 UA / Referer / Cookie / Accept / Accept-Language）；返回 `{ok,status,finalUrl,body}` |
| `unyra.log(...args)` | 带插件前缀的控制台日志 |

`unyra.theme` 的颜色 / 字体不返回当场解析出的十六进制，而是 CSS 变量引用：
插件把值塞进 inline style 或自己的 CSS 变量后，应用切主题时浏览器直接重算，
插件不用监听、也不会出现「插件还是旧配色」的中间态。需要具体值时才用
`cssVar(name, fallback)`；`subscribe` 只给需要 JS 分支的组件用。

旧插件仍可继续用 `unyra.data.read / append / replace`；新代码统一写
`unyra.storage`，读写的是同一份 `data.jsonl`。

`unyra-plugin:` 是主进程注册的只读协议，只放行该插件目录的 `assets/`，
路径里出现 `..` 或越出 `assets/` 一律 404。插件之间不能互相读资产或数据。

## 插件专属网页

`unyra.WebView` 把一块 Electron `<webview>` 嵌进配置页，适合「在站点里登录，
再把登录态交给插件」这类流程：

```tsx
import { useRef } from 'react'
import * as unyra from 'unyra'
import type { PluginWebViewHandle } from 'unyra'

const ref = useRef<PluginWebViewHandle | null>(null)

<unyra.WebView
  ref={ref}
  src="https://www.bilibili.com"
  style={{ width: '100%', height: 420 }}
/>

const cookies = await ref.current?.getCookies('https://www.bilibili.com')
const sessdata = cookies?.find((c) => c.name === 'SESSDATA')?.value
```

分区由宿主按插件 uuid 固定为 `persist:plugin-{uuid}`，插件不能通过 props 改分区；
每个插件的 Cookie / 登录态彼此独立，也不会读写应用内置浏览器的 `persist:web`。
`getCookies` 走主进程 `session.cookies`，所以 HttpOnly 的 `SESSDATA` 也能读到；
主进程会核对调用方 `webContents` 的 session 必须正好是这个插件分区，否则拒绝。
不传 URL 时返回该分区全部 Cookie；传 URL 时只返回匹配该 URL 的 Cookie。

当前只开放两件事：`navigate(url)` 跳转、`getCookies(url?)` 读 Cookie。没有任意
分区、任意 session、Cookie 写入或 Node 能力的入口。注意插件代码仍与应用同渲染
上下文，这条 API 是「插件间默认隔离」的产品边界，不是对恶意插件的完整沙箱。

## 生产构建

**新建插件自带构建脚本**：脚手架会写出 `scripts/build.mjs`，并在
`package.json` 注册 `"build": "node scripts/build.mjs"`。在插件目录执行：

```bash
npm install
npm run build
```

脚本分三段：

1. 编译：用 esbuild 把 `.ts / .tsx / .jsx` 转成 CJS `.js`；
2. 构建：用 esbuild 从编译后的入口把所有模块合并成 `main.js`，`unyra` / `react` /
   `react/jsx-runtime` 保持 external；
3. 打包：把 `main.js`、`assets/`、`cover.*`、`manifest.json` 写进
   `<插件目录>/dist/<name>-<version>.uxt`，并把 manifest 的 `main` 改成 `main.js`。

构建依赖只有插件 `devDependencies` 里的 `esbuild`，不引用应用仓库路径。产物是
ZIP 容器的单文件 `.uxt`：解压后直接是一个可放入 `plugins/{uuid}/` 的插件目录，也
可以直接把 `.uxt` 拖进应用设置 → 插件页安装。

已有插件如果不想在插件目录装依赖，也可以在应用仓库根执行：

```bash
npm run plugin:build -- "<插件目录>"
```

这条命令用仓库自己的 `sucrase` / `esbuild`，与插件自带脚本产出同样的
`dist/<name>-<version>.uxt`。

## 导入与删除

外部 `.uxt` 可以直接拖进设置 → 插件页：主进程解压到临时目录、校验 manifest 与
允许的文件（`manifest.json`、`main.js`、`cover.*`、`assets/**`），通过后落成
`plugins/{新 uuid}/`。导入后默认不启用，用户可在详情页打开开关。

插件详情页可以直接删除插件：删除前弹二次确认，确认后删掉整个 uuid 目录，并从
`enabled.json` 摘除。

## 代码分布

| 文件 | 是什么 |
| --- | --- |
| `shared/ipc/plugins.ts` | 目录化插件 IPC 契约（含多模块源码与脚手架结果） |
| `shared/pluginScaffold.ts` | 创建插件的模板文件与内置 `unyra.d.ts` |
| `shared/pluginWebview.ts` | 插件网页分区命名与 uuid 校验 |
| `electron/plugins.ts` | 主进程：目录扫描、源码递送、manifest、封面、启用清单、data.jsonl、创建模板、写类型声明、环境探测 / scripts / npm install、`.uxt` 安装、删除插件、插件网页 Cookie |
| `electron/uxt.ts` | `.uxt` 单文件 ZIP 读取与路径白名单校验 |
| `src/components/settings/PluginDetail.tsx` | 设置里的插件二级详情页（信息、环境检测、安装依赖、scripts 一键执行、删除插件） |
| `scripts/build-plugin.mjs` | 仓库根的生产构建：编译 → 合并 → 打包，供已有插件使用 |
| `shared/pluginBuildScript.ts` | 脚手架写进每个新插件的自带 `scripts/build.mjs` 模板 |
| `electron/plugin-assets.ts` | `unyra-plugin:` 只读资源协议 |
| `src/lib/pluginApi.ts` | `unyra` 的公共类型契约 |
| `src/lib/pluginModules.ts` | 插件模块加载器（相对 import、JSON、缓存、路径封闭） |
| `src/lib/pluginTheme.ts` | `unyra.theme` 主题令牌 |
| `src/lib/pluginWebView.tsx` | `unyra.WebView` 组件（固定分区、navigate / getCookies） |
| `src/lib/plugins.ts` | 统一插件管理器：编译、注册表、热重载、启用状态、创建/写类型入口 |
| `src/lib/videoPlugins.ts` | 音视频来源派发、字幕归一与时长对账 |
| `src/components/plugins/` | 顶栏按钮、悬停列表、插件配置页宿主 |
| `src/components/settings/PluginsPanel.tsx` | 设置里的插件管理列表（开关、重载、创建、写类型、目录） |
