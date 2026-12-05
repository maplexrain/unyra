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
   ├─ files/                   插件私有文件目录（20 MB，单文件 5 MB）
   ├─ data.jsonl               插件私有数据，一行一个 JSON 值
   └─ kv.json                  插件键值小存储，经 storage.kv 读写
```

`manifest.json` 可写 `name / version / description / author / main / apiVersion / permissions`。
`main` 省略时按 `main.tsx → main.ts → main.jsx → main.js` 找第一个。
`apiVersion` 是插件要求的最小 unyra API 大版本（当前宿主是 `4`）：大于宿主时
拒绝装载并提示升级应用；省略按兼容处理。`permissions` 见下文「权限」。
目录名必须是 uuid；其他目录、旧的单文件 `plugins/*.js` 一律不识别。
插件默认关，用户要在「设置 → 插件」里逐个打开；`enabled.json` 跟着数据目录走。

设置里的插件列表项可以点进二级详情页：上半显示 manifest、目录、入口大小 /
修改时间与已注册能力；下半检测本机 `node.exe` / `npm`，读取插件目录的
`package.json`，把每个 `scripts` 列出来并给出「运行」按钮。运行前主进程会再
校验脚本名确实存在于该 `package.json`，输出回显在详情页，单次最长 10 分钟。

「设置 → 插件 → 创建插件」会一键写出上面这套多文件骨架（manifest、入口、
`src/settings.tsx`、`src/store.ts`、`unyra.d.ts`、`tsconfig.json`、`package.json`、
README、封面、空 data.jsonl、空 kv.json），创建后默认不启用。每行的「类型声明」按钮可以把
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
- 路径越出插件根目录直接报错；`.d.ts`、`manifest.json`、`data.jsonl`、`kv.json`、
  `cover.*`、`README.md`、`package.json`、`tsconfig.json`、`assets/`、
  `node_modules`、隐藏目录不进入源码集合；
- 单模块上限 512 KB、源码总量 6 MB、最多 300 个文件；入口上限仍是 2 MB。

## 入口与 `unyra`

入口由渲染层用 Sucrase 编译（TypeScript / JSX / import 都支持），执行时
`require('unyra')` 指向宿主注入的 API，所以插件源码写：

```tsx
import * as React from 'react'
import * as unyra from 'unyra'
import { SettingsPage } from './src/settings'

unyra.registerPage({
  id: 'settings',
  title: '示例插件',
  component: SettingsPage,
})
```

白名单依赖只有 `unyra`、`react`、`react/jsx-runtime`、`react/jsx-dev-runtime`；
引入别的模块会当场报错，错误落在设置页里该插件那一行，不会白屏。

## 注册 API

每个插件入口可以注册页面、命令与一路音视频来源；同一个 id 重复注册会让整个
入口装载失败。注册只在装载期有效，卸载 / 重新加载时宿主会先执行 `onDispose`。

### 页面（可多页）

```ts
unyra.registerPage({
  id?: string,          // 页内 id；同一插件不能重复，省略时是 'settings'
  title: string,
  description?: string,
  component: React.ComponentType,
})
```

可以多次调用。顶栏「插件」按钮列出所有已启用插件，点插件名打开第一页；插件
自己可以在页面里 `unyra.pages.open('detail')` 跳到其他页，页签按 `pluginId +
pageId` 区分。旧接口 `unyra.registerSettingsPage` 保留为 `registerPage` 的别名。

### 命令

```ts
unyra.commands.register({
  id: 'refresh',
  title: '刷新缓存',
  description?: string,
  run: async () => { ... },
})
```

命令出现在顶栏插件菜单的插件名下方，点击直接执行；异常会以 toast 显示。
插件内部可以用 `unyra.commands.execute('refresh')` 调另一条命令，
`unyra.commands.list()` 取当前插件已注册命令。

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
每个插件最多一路来源。

### 文档组件与课堂扩展

```ts
unyra.design.registerDocComponent({
  tag: 'PluginCard',        // 大写字母开头，只含字母 / 数字 / 下划线
  name: '插件卡片',
  description: '...',
  component: PluginCard,    // React 组件，props 与外部文档组件一致
})

unyra.classroom.registerView({
  tag: 'ui-plugin-widget',  // 必须以 ui- 或 x- 开头
  name: '插件课堂卡片',
  component: PluginWidget,
})

unyra.classroom.registerAction({
  verb: 'pluginShake',      // 自定义动词，注册后进入课堂白名单
  name: '插件抖动',
  duration: 400,
  run(target, params) { target.animate([{ transform: 'rotate(3deg)' }, { transform: 'none' }], 400) },
})
```

文档组件在 component 围栏里用 `<PluginCard>`；课堂视图在课堂 HTML 里用
`<ui-plugin-widget>`。两者都只存在于插件启用期间，卸载 / 重新加载会清掉，
不会写进用户的设计资源目录，也不出现在「设计」面板的外部组件列表。

## 运行时能力

| API | 说明 |
| --- | --- |
| `unyra.apiVersion` | 宿主 unyra API 版本（当前 `4`） |
| `unyra.appVersion` | 应用版本号 |
| `unyra.locale` / `unyra.platform` | 当前界面语言 / 宿主平台 |
| `unyra.manifest` | `manifest.json` 的只读快照 |
| `unyra.fields` | 视频创建字段；插件页面里是空对象 |
| `unyra.storage.read<T>()` | 读 `data.jsonl`，坏行跳过 |
| `unyra.storage.write(values)` | 整份替换（保存配置用这个，不要每次 append） |
| `unyra.storage.append(value)` | 追加一个可 JSON 序列化的值 |
| `unyra.storage.kv.get / set / delete / keys` | `kv.json` 键值小存储，整份上限 2 MB |
| `unyra.data.*` | 旧名，`storage` 的兼容别名；`replace` = `write`，另有 `append` |
| `unyra.pages.open(id?)` / `list()` | 打开本插件页面页签 / 列出页面 id |
| `unyra.commands.register / execute / list` | 注册命令、执行命令、列出命令 |
| `unyra.ui.toast(message, opts?)` | 应用内 toast，可带一个 action 按钮 |
| `unyra.ui.notify({title, body, action?})` | 系统通知；带 `action` 时退化为应用内可点击 toast；需声明 `notifications` |
| `unyra.ui.confirm(opts \| string)` | 宿主确认框，返回是否确认；无宿主时按取消 |
| `unyra.ui.prompt(opts \| string)` | 宿主输入框；取消返回 `null` |
| `unyra.ui.openExternal(url)` | 系统浏览器打开 http(s) / mailto；需声明 `openExternal` |
| `unyra.files.home()` | 私有 `files/` 绝对目录与配额（只用于展示） |
| `unyra.files.list / readText / writeText / mkdir / remove` | 私有目录相对路径读写；拒绝绝对路径与 `..` |
| `unyra.files.pick(opts?)` / `save(opts?)` | 系统选择文件 / 保存文件，返回能力句柄；句柄 30 分钟有效 |
| `unyra.files` 句柄 `readText / writeText / stat / release` | 用户已选中的文件；写权限按「用户已选择」放行 |
| `unyra.clipboard.writeText(text)` | 只写系统剪贴板；需声明 `clipboard` |
| `unyra.docs.active()` | 当前焦点文档的只读快照；没有文档返回 `null` |
| `unyra.docs.insert(text, {position?})` | 先弹确认，再写入当前文档暂存区（不直接落盘） |
| `unyra.events.on(name, fn)` | 只读事件订阅，返回取消函数 |
| `unyra.page.active()` | 当前激活的网页页签 `{ tabId, url, title }`；没有网页时 `null`；需声明 `page` |
| `unyra.page.selection()` | 该页最近一次划词 `{ text, term, occurrence, … }`；需声明 `page` |
| `unyra.page.marks.add / update / remove / list / clear` | 在网页正文里加一层自己的高亮（锚点是 `term` + 第几次出现）；需声明 `page` |
| `unyra.page.marks.onAction(fn)` | 悬停卡片上的按钮被点：`(markId, actionId)`；需声明 `page` |
| `unyra.ui.surface.toolButton(def)` | 网页页签左侧 40px 工具条加一枚按钮，返回 `setActive / dispose`；需声明 `page` |
| `unyra.ui.surface.panel(def)` | 浮层，返回 `open / close / toggle / isOpen / dispose`；默认在页签右上角，`trigger: 'hover'` 时改成贴着同 id 的工具条按钮、鼠标经过弹出；需声明 `page` |
| `unyra.ui.surface.selectionAction(def)` | 划词菜单加一项（内置四项之后顺延）；`shortOnly` 只在短词条上出现；需声明 `page` |
| `unyra.speech.speak(text, {rate, voiceId})` | 走宿主 TTS 管线朗读（与应用设置里的音色/语速一致）；需声明 `speech` |
| `unyra.speech.stop / pause / resume / isSpeaking / voices` | 停 / 暂停 / 继续 / 状态 / 可用音色 |
| `unyra.design.registerDocComponent(def)` | 注册文档组件，返回取消函数 |
| `unyra.classroom.registerView / registerAction` | 注册课堂视图 / 自定义动作，返回取消函数 |
| `unyra.media.list / test / resolve` | 查询已注册来源、调来源的 `onTest`、按输入解析 |
| `unyra.http.request(req)` | 通用 HTTP（GET/POST/PUT/PATCH/DELETE/HEAD）；需声明 `network` |
| `unyra.theme.colors` | 应用主题色，值是 `var(--color-*)` 引用 |
| `unyra.theme.fonts` | `sans` / `mono`，值是 `var(--font-*)` 引用 |
| `unyra.theme.radius` | `sm` / `md` / `lg` |
| `unyra.theme.mode` | 当前主题名（`light` / `dark` / `sepia` / `cyber`……） |
| `unyra.theme.isDark()` | 当前是否深色（按 computed `color-scheme`） |
| `unyra.theme.cssVar(name, fallback?)` | 生成 `var(--x)` / `var(--x, fallback)` |
| `unyra.theme.subscribe(fn)` | 主题属性变化时回调，返回取消订阅函数 |
| `unyra.WebView` | 插件专属 `webview` 组件，分区固定 `persist:plugin-{uuid}`；ref 提供 `navigate` / `getCookies` |
| `unyra.asset('logo.png')` | 得到 `unyra-plugin://{uuid}/assets/logo.png` |
| `unyra.fetch(url, opts)` | 旧只读 GET（20 秒超时，只允许 UA / Referer / Cookie / Accept / Accept-Language） |
| `unyra.log(...args)` | 运行日志：写 DevTools，同时进插件详情页「运行日志」的内存缓冲 |
| `unyra.log.debug / info / warn / error` | 分级日志，同上；`unyra.log(...)` 等价 info |
| `unyra.onDispose(fn)` | 卸载 / 重新加载时清理定时器、订阅与 WebView |

运行日志只保存在内存里（每个插件最多 200 条，进程退出即清空），不会写进插件目录。
设置 → 插件 → 插件详情 的「运行日志」会实时显示 `unyra.log` 的输出；它同时照旧打到
DevTools 控制台，开发时仍可看调用栈。

`unyra.theme` 的颜色 / 字体不返回当场解析出的十六进制，而是 CSS 变量引用：
插件把值塞进 inline style 或自己的 CSS 变量后，应用切主题时浏览器直接重算，
插件不用监听、也不会出现「插件还是旧配色」的中间态。需要具体值时才用
`cssVar(name, fallback)`；`subscribe` 只给需要 JS 分支的组件用。

旧插件仍可继续用 `unyra.data.read / append / replace`；新代码统一写
`unyra.storage`，读写的是同一份 `data.jsonl`。KV 与 data.jsonl 分开：
`kv.json` 适合配置、游标与缓存索引，`data.jsonl` 适合日志式追加。

```ts
// 配置：整份覆盖
await unyra.storage.kv.set('config', { endpoint: 'https://example.com', pageSize: 20 })
const config = await unyra.storage.kv.get<{ endpoint: string }>('config')

// 通用 HTTP：manifest 需要 { "permissions": ["network"] }
const res = await unyra.http.request({
  url: 'https://example.com/api/items',
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ...' },
  body: JSON.stringify({ page: 1 }),
  timeoutMs: 15000,
})
if (res.ok) unyra.log(res.status, res.body)
```

`http.request` 只接受 http(s) 与 GET / POST / PUT / PATCH / DELETE / HEAD；请求体
是文本，上限 1 MB；响应最多读 8 MB，超过时只保留前 8 MB 并带回
`truncated: true`；超时默认 20 秒、最多 60 秒。`host` /
`content-length` 这类由底层决定的请求头会被丢弃。旧 `unyra.fetch` 仍是只读 GET，
不需要 `network` 权限。

### 文件

插件只能直接读写自己的 `plugins/{uuid}/files/`，路径一律相对：

```ts
await unyra.files.writeText('notes/today.md', '# 今天')
const text = await unyra.files.readText('notes/today.md')
const list = await unyra.files.list('notes')
```

绝对路径、盘符、`..` 与 symlink 逃逸都会拒绝；整目录上限 20 MB、单文件
5 MB，写入走临时文件再替换。需要读用户选中的任意文件时用
`unyra.files.pick({ multiple, filters, title })`，拿到的是 token 句柄而不是路径；
句柄 30 分钟不活跃自动失效，每个插件最多 32 个，超出时本次选择只返回可容纳的
前几个。`save()` 是 `pick({mode:'save'})` 的快捷方式，取消返回 `null`。
句柄同时允许 `writeText`：语义是「用户已经选过这个文件」，插件不能拿它去写
别的路径。

### 文档与剪贴板

```ts
const doc = unyra.docs.active()
if (doc?.canInsert) await unyra.docs.insert('## 插件追加\n', { position: 'end' })
await unyra.clipboard.writeText('已复制')
```

`docs.active()` 只返回焦点格里节点文档的快照，`content` 是已保存版本，不含未保存
草稿。`docs.insert()` 会先弹宿主确认框，确认后只写进工作区暂存区，用户仍要在源码
视图里检查并按 Ctrl+S；本地文件、超级文档、试卷与大纲不支持插入。

### 事件

```ts
const off = unyra.events.on('theme:change', (payload) => {
  unyra.log('theme', payload)
})
```

现有事件：`app:ready`、`theme:change`、`tab:open`、`tab:close`、
`plugin:enable`、`plugin:disable`、`page:selection`、`page:navigate`、`page:ready`、`page:closed`。
事件只读，插件不能 emit；`page:*` 带选区文本与地址，订阅需要声明 `page`；`app:ready`
在宿主挂载后只发一次，晚订阅会在微任务里补发。`page:ready` 在页面 DOM 就绪、页签被激活、
或插件刚装载时发出——标记层只在宿主内存里，重启 / 重载后插件要在这里按自己的持久化数据回填。

### 网页上下文、页内标记与界面插槽

这三组都落在「内置浏览器的网页页签」上（`surfaces = 'web'`），没有一条是给某个插件定制的：

```ts
const sel = unyra.page.selection()      // 用户刚划的词：{ text, term, occurrence }
const tab = unyra.page.active()         // { tabId, url, title }
if (sel && tab) {
  const markId = unyra.page.marks.add({
    term: sel.term,                     // 锚点：宿主在正文里包 <span>，不接受任意 DOM
    occurrence: sel.occurrence,
    card: {
      title: sel.term,
      body: '自定义释义',
      actions: [{ id: 'speak', label: '朗读' }, { id: 'learn', label: '已学' }],
    },
  })
}
unyra.page.marks.onAction((markId, actionId) => { /* … */ })
```

- 锚点找不到就整条不画（不会退化成浮层）；多插件 / 内置标注各占一层，重画只拆自己那层。
- 插槽：`ui.surface.toolButton({ id, title, icon, onClick })` 落在网页页签左侧 40px 竖栏；
  `ui.surface.panel({ id, width, component })` 默认落在页签右上角，传
  `trigger: 'hover'` 就改成贴着**同 id** 的工具条按钮弹出（与内置「注解统计」同一手感：
  鼠标经过出现，离开按钮和卡片 180ms 后收起）；`ui.surface.selectionAction(...)`
  加进划词菜单（内置「了解/注解/询问/标记」之后，数字键 1~4 仍归内置）。

## 权限

`manifest.json` 的 `permissions` 控制以下能力：

| 权限 | 控制的 API |
| --- | --- |
| `network` | `unyra.http.request` |
| `notifications` | `unyra.ui.notify` |
| `openExternal` | `unyra.ui.openExternal` |
| `files` | `unyra.files.*` |
| `clipboard` | `unyra.clipboard.writeText` |
| `docs` | `unyra.docs.active / insert` |
| `page` | `unyra.page.*`、`unyra.ui.surface.*`（网页页签的选区、标记、插槽） |
| `speech` | `unyra.speech.*`（朗读） |

未声明就调用会当场抛错，错误落在插件自己的页面或命令调用处。设置里的插件详情
会列出已声明权限。**这不是沙箱**：插件仍与应用同渲染上下文，能直接碰到
`window` / `document`，权限声明是产品边界与告知；真正强制需要把插件执行迁到
Worker / iframe 或独立进程，目前没做。旧 `unyra.fetch` 保持原样，不受 `network`
约束（音视频来源插件已有依赖）。

## 生命周期

- 注册只在插件入口装载期有效；`registerPage` / `onDispose` 返回取消函数。
- 停用、重新加载、删除或启动时目录消失，都会先执行该插件登记的 `onDispose`。
- 入口装载中途抛错，已经登记的 `onDispose` 也会执行，避免定时器 / 订阅残留。
- 热重载会先卸载旧实例再编译新入口；插件自己开的 WebView 与定时器应在
  `onDispose` 里清掉。

`unyra-plugin:` 是主进程注册的只读协议，只放行该插件目录的 `assets/`，
路径里出现 `..` 或越出 `assets/` 一律 404。插件之间不能互相读资产或数据。

## 插件专属网页

`unyra.WebView` 把一块 Electron `<webview>` 嵌进插件页面，适合「在站点里登录，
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

## 完整案例：单词本

`docs/examples/wordbook/` 是一个只调用公开 API 的完整插件（同一份代码也装在
`%APPDATA%/unyra/plugins/<uuid>/`）：网页划词 → 加入单词本 → 正文高亮 →
悬停卡片显示**中文释义**并有「朗读 / 标为已学」→ 左侧工具条入口 →
鼠标经过工具条按钮就贴着弹出词本 tip（未学习 / 已学习分类）。

| 步骤 | 用的 API |
| --- | --- |
| 划词菜单出现「加入单词本」 | `ui.surface.selectionAction({ shortOnly: true })` |
| 拿到选中的词与第几次出现 | `page.selection()` / `events.on('page:selection')` |
| 在正文里标出来 + 悬停卡片按钮 | `page.marks.add({ term, occurrence, card })` / `page.marks.onAction` |
| 左侧工具条入口 / 悬停 tip | `ui.surface.toolButton` / `ui.surface.panel({ trigger: 'hover' })` |
| 朗读 | 系统自带的 `window.speechSynthesis`（不走云端 TTS，不产生 API 费用） |
| 词表与释义 | `storage.kv` + `http.request`（有道免费词条接口，中文释义 + 音标；划词即预取，查不到留空可手填） |

插件只声明 `page` / `network`：朗读走系统能力，所以不需要 `speech` 权限。
测试 `tests/wordbookPlugin.test.ts` 会把这套源码真正交给插件管理器装载一遍，
用来保证「示例只用公开能力且能装起来」不是文档口径，而是回归项。

## 代码分布

| 文件 | 是什么 |
| --- | --- |
| `shared/ipc/plugins.ts` | 目录化插件 IPC 契约（含多模块源码与脚手架结果） |
| `shared/pluginScaffold.ts` | 创建插件的模板文件与内置 `unyra.d.ts` |
| `shared/pluginManifest.ts` | manifest 清洗（权限白名单唯一真源在 `PLUGIN_PERMISSIONS`） |
| `shared/keyedQueue.ts` | 同 key 串行队列（插件 KV 写入用它，避免 temp 文件互相抢） |
| `shared/pluginWebview.ts` | 插件网页分区命名与 uuid 校验 |
| `electron/plugins.ts` | 主进程：目录扫描、源码递送、manifest、封面、启用清单、data.jsonl、创建模板、写类型声明、环境探测 / scripts / npm install、`.uxt` 安装、删除插件、插件网页 Cookie |
| `electron/pluginExtras.ts` | 主进程：`kv.json`、通用 HTTP、插件私有 files/、文件选择句柄与剪贴板（`plugins:kv*` / `plugins:http` / `plugins:files*` / `plugins:clipboardWrite`） |
| `electron/uxt.ts` | `.uxt` 单文件 ZIP 读取与路径白名单校验 |
| `src/components/settings/PluginDetail.tsx` | 设置里的插件二级详情页（信息、环境检测、安装依赖、scripts 一键执行、删除插件） |
| `scripts/build-plugin.mjs` | 仓库根的生产构建：编译 → 合并 → 打包，供已有插件使用 |
| `shared/pluginBuildScript.ts` | 脚手架写进每个新插件的自带 `scripts/build.mjs` 模板 |
| `electron/plugin-assets.ts` | `unyra-plugin:` 只读资源协议 |
| `src/lib/pluginApi.ts` | `unyra` 的公共类型契约 |
| `src/lib/pluginApiExtras.ts` | `files / clipboard / docs / events / design / classroom` 的运行时实现（避免撑大 `plugins.ts`） |
| `src/lib/pluginWebApi.ts` | v4 三组能力的权限包装：`page` / `ui.surface` / `speech` |
| `src/lib/pluginPage.ts` | 网页页签登记表 + 插件标注分层（`plugin:<uuid>`）+ 选区/按钮回执路由 |
| `src/lib/pluginSurface.ts` | 界面插槽注册表（工具条按钮 / 页签浮层 / 划词菜单项）并同步给主进程 |
| `src/lib/pluginSpeech.ts` | `unyra.speech` 对宿主 TTS 管线的薄封装 |
| `src/components/plugins/PluginSurfaceTools.tsx` | 网页左侧工具条里的插件按钮；`trigger: 'hover'` 的面板也在这里贴按钮渲染 |
| `src/components/plugins/PluginSurfacePanels.tsx` | 网页页签右上角的插件浮层宿主 |
| `electron/preloadWebExtra.ts` | preload 里插件网页能力的三条桥（选区 / 卡片按钮 / 划词菜单项） |
| `src/lib/pluginEvents.ts` | 插件只读事件通道 |
| `src/lib/pluginDocs.ts` | 当前文档快照与插入的宿主桥 |
| `src/components/plugins/PluginDialogHost.tsx` | `ui.confirm / ui.prompt` 的确认框与输入框宿主 |
| `src/lib/componentBlock/pluginComponents.ts` | 插件文档组件运行时注册表 |
| `src/learn/classroom/pluginRegistry.ts` | 插件课堂视图与自定义动作注册表 |
| `src/lib/pluginHost.ts` | 插件 API 与宿主 UI 的小桥（toast、打开插件页签） |
| `src/lib/pluginLogs.ts` | 插件运行日志的内存环形缓冲与可调用 logger |
| `src/components/settings/PluginRuntimeLogs.tsx` | 插件详情页的「运行日志」面板 |
| `src/lib/pluginModules.ts` | 插件模块加载器（相对 import、JSON、缓存、路径封闭） |
| `src/lib/pluginTheme.ts` | `unyra.theme` 主题令牌 |
| `src/lib/pluginWebView.tsx` | `unyra.WebView` 组件（固定分区、navigate / getCookies） |
| `src/lib/plugins.ts` | 统一插件管理器：编译、注册表、热重载、启用状态、创建/写类型入口 |
| `src/lib/videoPlugins.ts` | 音视频来源派发、字幕归一与时长对账 |
| `src/components/plugins/` | 顶栏按钮、悬停列表、插件页面宿主 |
| `src/components/settings/PluginsPanel.tsx` | 设置里的插件管理列表（开关、重载、创建、写类型、目录） |
