# 文档内置围栏与代码块高亮

> 文档里「一种围栏语言对应一种画法」现在是应用内置的固定集合，不再有外部插件扩展点。
> 代码块的**编译与运行**见 [code-run.md](code-run.md)。

## 文档里的图片

三种来源，各走各的通道：

| 写法 | 用途 | 怎么显示 |
| --- | --- | --- |
| `![图](hero.png)` · `![](shots/a.png)` | 图片文件就放在**文档自己的目录**（或其子目录）旁边 | 水合时按文档目录解析、读字节贴成 data URL（`lib/docImages`；节点文档必须落在数据树 `docs/` 内，外部本地文件只认它自己的目录） |
| `![图](moji:static/<uuid>)` | **资源库**里的图（见 [learning.md](learning.md)） | `lib/staticView` 按清单与缓存水合成 data URL；非图片资源退化成文件卡片 |
| `![图](https://…)` | 远程图片 | 直接由浏览器加载（CSP 的 img-src 放行 http(s)——图片是被动资源） |

为什么本地图片要走 data URL 水合而不是直接引用：生产页面以 `file://` 加载，CSP 的
`img-src 'self'` 对 `file:` 来源**什么也不匹配**，相对路径又会解析到应用安装目录而不是
文档所在目录——直接引用在生产里必然显示不出来（2026-10-01 修的正是这个）。读字节走
既有的存储桥，与聊天气泡共用同一份缓存。

## 文档里的 Tailwind（正文为什么能写 HTML）

教学文档的正文可以内嵌 HTML + Tailwind 工具类（`<div class="grid grid-cols-2 gap-4">`，
默认「混合」策略下 HTML 只做补充；纯 HTML 策略下整篇都是），
而工具类是**运行时才知道**的：类名不在任何源码文件里，`@tailwindcss/vite` 只扫 `src/**`，
构建期能生成的永远只有应用自己用过的那几十个类。所以文档这一路**自己起一个 Tailwind 编译器**
（`lib/docTailwind`）：

```text
文档 DOM ──→ 收类名（class 属性，含后代）
        ──→ compile()/build()（tailwindcss 的核心编译器是纯 JS，能直接进渲染进程）
        ──→ 一份只含这些类的 CSS
        ──→ scopeDocCss：加作用域前缀、拆掉 @layer 的壳
        ──→ 写进唯一那块 <style data-moji-doc-tailwind>
```

这样写出来的一份讲义（提示框、两栏对照、KaTeX 公式、柱状图、SVG 折线图与图注，全部由
运行时 Tailwind + 应用自己的主题令牌排出来）：

![HTML + Tailwind 写的教学文档](assets/doc-html-sample.png)

四件事必须做对。**做错了都不会报错**，只是「写了 class 却没反应」，是这一块最难查的一类问题：

| 事 | 为什么 |
| --- | --- |
| 作用域前缀 `.moji-doc-tw.moji-doc-tw <选择器>` | 工具类落在应用自己的页面上，不限定就会改整个界面；同一个类**写两遍是有意的**——特异性抬到 (0,2,0)，压得住 `.note-preview h2` 那一层元素排版。不抬这一档，`<h2 class="text-[19px]">` 的字号会被它盖掉 |
| 拆掉 `@layer utilities` 的壳 | CSS 的层叠顺序是「无层级的规则赢过一切分层规则」：不拆壳，上面那档特异性也白搭 |
| 判 at-rule 前先剥掉前导注释 | Tailwind 产物第一行是版权注释，它会并进紧随其后的 `@layer theme` 的规则头。拿整段去 `startsWith('@')` 会判成普通选择器，于是 `:root` 那一块被加上文档前缀——浏览器整块丢弃，主题变量一个都不生效（`bg-paper` 静默变透明）。2026-11 真踩过这一脚，用例钉在 `tests/docTailwind.test.ts` |
| 主题吃两份 | Tailwind 默认主题 **+ `styles/theme.css` 的 `@theme`**：文档因此能写 `bg-paper` / `text-ink` 这些**应用自己的令牌**，深色模式自动跟随，而不是只有默认调色板 |

几处边界：

- 编译器按需分包（283 KB，gzip 71 KB），导入即空闲预热一次——第一次打开文档不该付加载那一笔；
- 全局只有**一块** `<style>`（所有类名的并集）：拆成多块之后，`p-2` 与 `px-4` 谁赢就取决于哪篇文档先渲染；
- **字号只能用 em**：正文有一个整篇的字号系数（`--doc-scale`，Ctrl + 滚轮 / 设置里的字号），
  它只等比缩放 em；文档里写死的 px 字号不会跟手，一篇里就会出现「一半字放大了、一半没动」——
  提示词里因此明令字号走 em，间距与图宽照旧 px / rem；
- 正文列宽是**与提示词之间的约定**：默认 1000px、可用约 945px，导师按这个数排多栏与图表（见 `styles/typography.css` 的 `.doc-measure`）；
- 文档自己的 `<style>` 仍是页面级的（DOMPurify 放行 style，见 `lib/sanitize`），提示词要求选择器带前缀、不写 `@apply`；
- 导出（HTML / PDF）走同一条路：`exportBody` 现算一份 CSS 塞进导出件的 `<style>`，`<main>` 上挂 `.moji-doc-tw`——预览那份是注入 `<head>` 的，带不进文件；
- 聊天回复、试卷副本、本地 md 文件用的都是同一个 `MarkdownView`，因此工具类在那些地方同样生效。

## 一个内置注册表管所有文档围栏

`src/lib/documentFences.ts` 是唯一的事实来源：七个围栏语言全部编译进应用，没有外部注册表，
也不再有「Markdown 文档插件」这一类别。

| 围栏 | 用途 | 水合 |
| --- | --- | --- |
| `plot` | 函数图像（function-plot） | 需要 |
| `mermaid` | 流程图 / 图表 | 需要 |
| `videos` | 视频选集链路 | 需要 |
| `quote` | 原文引用（`@文件路径(行范围)`） | 需要 |
| `aiqa` | AI 问答考察 | 需要 |
| `pisc` | 参数化可交互仿真 | 需要 |
| `component` | 设计资源里的组件标签（`<Plot>`、`<Chart>` 等） | 视组件而定 |

原则：

- `renderDocumentFence(lang, source, info)` 同步产出 HTML 占位；`renderNote` 仍是同步纯函数；
- 解析抛异常或语言不认识时返回 `null` / `false`，marked 退回普通 `<pre><code>`，不会出现空白；
- 水合统一走 `hydrateDocumentFences(root)`：plot → mermaid → videos → quote → aiqa → pisc，
  最后补代码块高亮与复制菜单；清理函数逆序执行；
- 历史文档里的旧围栏语法**原样保留**，解析与渲染都不变，只是不再由插件提供；
- `component` 围栏里的 `<Plot>` / `<Chart>` / `<AIQA>` / `<Videos>` / `<Quote>` / `<Pisc>`
  直接复用各自原来的渲染函数（见 `componentBlock/fenceRenderers.ts`），正文取标签体原文。

设计资源（设置 → 设计资源 → 文档组件）列出了 15 个内置组件：9 个出版级排版配方，
加上函数图像、图表、AIQA、视频选集、原文引用、PISC 六个视觉组件。Agent 写文档前应先用
`api.design.component.list` / `api.design.component.get` 查询签名、`payload` 与示例，
而不是背围栏语法。

外部插件不再是文档渲染的一部分：`src/lib/plugins.ts` 是统一插件管理器，只开放
插件配置页与音视频来源两个注册 API，见 [plugins.md](plugins.md)。

## 代码块语法高亮（TextMate）

带语言的围栏代码块会被**真正解析**成 VS Code 那套高亮：

```text
围栏 ──→ languageId（js → javascript，见 src/syntax/LanguageAliases.ts）
     ──→ 按需下载那份 TextMate 语法（@shikijs/langs：VS Code 生态里那份，40 门语言）
     ──→ vscode-textmate + oniguruma(wasm) 逐行 tokenize → tokens / scopes
     ──→ scope 归成十来个令牌类型（src/syntax/Theme.ts）
     ──→ <span class="tok tok-keyword">…</span>，颜色由 CSS 变量给
```

- **一行高亮正则都不写**：语法本体是现成的 TextMate 语法，加一门语言 = 在语言表里加一行 +
  在加载表里加一行（用例会盯着这两边一致）。
- **按需加载**：每门语言是独立分包，oniguruma 的 wasm（473 KB）也一样——**第一次真的出现代码块**
  时才下载；同一个语言只加载一次，tokenize 结果也按「语言 + 源码」缓存。
- **解析期不出颜色**：tokenize 是异步的，而 renderNote 是同步纯函数、产物还按源文缓存。
  所以正文里先落 marked 默认的 `<pre><code>`，DOM 提交之后由 `hydrateDocumentFences`
  统一补颜色——与 `plot` / `mermaid` 的水合同一套路（见 lib/codeHighlight）。
- **换主题不重新解析**：令牌只带类名，颜色全在 `--color-code-*` 这组变量上（index.css 里浅色一套、
  深色族一套）。切浅色/深色是纯 CSS 的事；自定义主题＝给一份 `CodeTheme`，
  它被写成那块代码上的内联变量，一个 token 都不用重算。
- **代码块不会被正文染色**：正文没有文字规则渲染器；代码是 code / codespan 令牌，不参与。
- 导出件（HTML / PDF）里也有颜色：exportDoc 在序列化之前等一次高亮，export.css 自带同一套 `--color-code-*`。
- 已知边界：单块超过 3000 行或 15 万字符不高亮（不拿主线程去赌一段日志）；
  超级文档 iframe 里那份 markdown 是同步合成的，暂不着色。

代码块高亮与右侧「复制」菜单都是应用内置的渲染步骤，不对外注册，也没有开关。

## 代码分布

| 文件 | 是什么 |
| --- | --- |
| `src/lib/documentFences.ts` | 七个内置围栏的唯一注册表、渲染派发与统一水合 |
| `src/lib/fenceContext.ts` | 围栏渲染上下文与转义工具（`escapeHtml` / `encodeAttr` / `decodeAttr`） |
| `src/lib/plot.ts` / `mermaid.ts` / `pisc.ts` / `videosBlock.ts` / `quoteBlock/` / `aiqaBlock/` | 各围栏自己的渲染与水合实现 |
| `src/lib/componentBlock/` | 设计资源组件解析、注册表与预览；`fenceRenderers.ts` 复用上面的渲染函数 |
| `src/lib/plugins.ts` | 统一插件管理器（与文档渲染无关，见 plugins.md） |
| `electron/plugins.ts` | 主进程的插件目录扫描、模块源码递送、启用清单、data.jsonl 与脚手架 |
| `src/lib/sanitize.ts` | 正文与围栏共用的消毒白名单 |
| `src/syntax/` | 高亮里与渲染无关的那一半（语言表、语法加载、tokenize、主题） |
| `src/lib/codeHighlight.ts` | 高亮的 DOM 那一层：找块、认语言、写回颜色；正文与导出共用 |
