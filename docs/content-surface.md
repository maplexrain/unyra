# 内容渲染显示层与统一侧边工具栏

2026-12-14。两份东西解决的是同一类问题：**同一个页面能力在几种文件类型上各写一遍，口径慢慢就散了**。

- 内容渲染显示层（content surface）：把「渲染出来的字」和「它在源码里是哪一段」绑在一起，
  额外信息（标记 / 了解 / 注解）挂在渲染结果上，正文一个字符不改；
- 侧边工具栏（side rail）：文档页、PDF、网页页签原本各画一条 40px 竖栏，现在共用一只外壳。

## 内容渲染显示层

目录：

- `src/lib/contentSurface/bind.ts` —— 元素 ↔ 源文区间
- `src/lib/contentSurface/doc.ts` —— Markdown / TeX / Typst 正文的选区 → `SurfaceSelection`
- `src/lib/contentSurface/pdf.ts` —— pdf.js 文字层（矢量）与 OCR 挂贴的页文字流、页内百分比矩形与区间
- `src/lib/contentSurface/extras.ts` —— 额外信息的挂载顺序：渲染 → 挂标记 / 了解 / 注解 → 绑区间
- `src/components/learn/surface/SideRail.tsx` —— 统一侧边工具栏
- `src/components/learn/editor/selectionLink.ts` —— 分栏预览 → 编辑栏的单向选区通道

### 区间怎么绑

渲染完成后，按**文档顺序**遍历文字节点，用一个只前进的游标在 surface 文本里各归其位：

- 同一个词出现多次时按出现顺序分配，第二处不会指回第一处；
- 每个文字节点的区间**向上合并**到所有祖先元素，元素上写
  `data-src-start` / `data-src-end`——这就是「元素在源码内容里对应的索引范围」；
- 公式排版件、图形与仿真组件跳过（它们与源文不同形）；**代码块不跳过**（逐字相同，最该有精确区间）；
- 绑定幂等：重建正文或注解补丁插了新 span，再跑一遍即可，旧区间先清掉。

「源文」按载体不同：

| 载体 | surface 文本 | 持久化锚点 |
| --- | --- | --- |
| Markdown / TeX / Typst | 源文（md / tex / typ 全文） | doc 源文区间 + 引文上下文 |
| PDF（矢量文字层） | 这一页的文字流（`textContent` item 顺序拼起来，换行补 `\n`） | 页码 + 页内百分比矩形 |
| PDF（扫描件 OCR 挂贴） | 这一页 OCR 行文字（`cleanOcrText` 后按行拼起来） | 页码 + 页内百分比矩形 |
| 纯文本（.txt 分栏预览） | 源文 | 无（不写注解，只做区间与联动） |

### 选区 → SurfaceSelection

`docSelection()` / `pdfSelectionAt()` 产出的 `SurfaceSelection` 是这一层对外的唯一数据形状
（见 `src/lib/contentSurface/types.ts`）：

- `text`：用户看到的那一段（空白折叠后的选区文字）；
- `term`：按选区 DOM 重取的词条（跨元素选择时 text 不能当词条）；
- `loc`：surface 文本里的字符区间——**先读绑定索引**，没绑定才退回全文匹配；
- `anchor`：持久化位置（doc 区间或 pdf 页码 + 矩形）；
- `targets` / `hasMark`：选区真正碰到的既有标注（按 id），标记 toggle 只认它。

文档页的选词菜单（`note/useSelectionMenu`）不再自己算这些，改调 `docSelection`；
菜单卡片本体（`selection/SelectionMenuCard`）与 PDF、网页页签本就是同一份。

### 额外信息怎么挂

这一层**不修改正文**：

- 文档页：渲染完成后由 `lib/annotation` 在正文 DOM 上包一层 span（标记 / 注解 / 了解），
  区间在包完之后再绑，新 span 因此也带索引；
- PDF：页内覆盖矩形层（`pdfAnnotations`），文字层保持干净，只拿 `data-src-*` 做区间。

挂载是「渲染 → 挂额外信息 → 绑区间」三步（`extras.ts` 的 `mountExtras` / `patchExtras` /
`bindSurface` 就是这三步的入口），不是「把标注写进 markdown」。顺序不能倒：先绑再挂的话，
新插进来的包裹 span 就是没有区间的一层壳。换主题、换字号、重渲染都不会把标注的内容弄丢，
也不会因为删一条标注而改动正文。

### 文件浏览页（LocalDoc）也走同一套

本地 / 工作区的 markdown、tex、typ 阅读页（`components/learn/LocalDoc`）不再只有右键菜单：

- 选词菜单（`note/useSelectionMenu` + `SelectionMenuPopup`）与节点文档页是同一份卡片，
  「标记 / 注解 / 了解」三个动作都在；词条校验也共用 `canAnnotate`。
- 注解存储见 `components/learn/localDocAnnotations`：**绑定到文件节点时唯一真相在节点上**
  （`onUpdateNode({ annotations })`），未绑定的外部文件退回 localStorage（按路径分键）；
  从未绑定变成已绑定的那一刻，本地那份合并进节点，用户做过的标记不会消失。
- 「了解」的页签上下文摘录由 `lib/contentSurface` 的 `excerptAround` 统一提供，
  节点文档页与文件浏览页不再各写一份。

### 接一种新载体

1. 渲染完成后调 `bindTextRanges(root, 文本, kind)`（PDF 用 `bindPdfPage(host, items)`，
   OCR 挂贴在 `OcrTextOverlay` 里已经按行文字绑好）；
2. 有额外信息要挂的话，按 `mountExtras` → `bindSurface` 的顺序走；
3. 选区交给 `selectionSpan(root, range)` 得到区间；
4. 菜单与写入复用现有的 `SurfaceSelection` 形状；持久化锚点不适用就自己加一个 `type`。

## 分栏预览 → 编辑栏联动

`LiveSplitPreview` 为每一对分栏建一条 `PreviewSelectionLink`（`editor/selectionLink.ts`），
只套在源码那一栏上：

- 在阅读栏里 `mouseup` 时，把选区经 `selectionSpan` 映射成源文区间，`emit` 出去；
- `SourceEditor` 订阅到之后 `dispatch({ selection, scrollIntoView: true })`，**不 focus**——
  用户还在阅读栏里划词，焦点被抢走下一次拖选就断了；
- 单栏编辑没有 Provider，编辑器不接任何联动；分栏可以开好几份，通道各是各的，不会互相滚。

## 统一侧边工具栏

`SideRail` 收的是**外壳**，三种摆放：

- `float`：浮在页签左上（文档页 `DocFloat`），不占正文一列；
- `column`：布局里实打实的一列（网页页签 `AnnotRail`），占宽、不遮正文；
- `overlay`：贴页面左缘覆盖（PDF `PdfOcrRail`），正文仍从 0 起排、栏压在最左。

共同的：40px 宽（`SIDE_RAIL_W`）、直角、28px 图标位、右描边 + 纸底 + 背板模糊。
`RailButton` 给普通图标按钮；带进度环、特殊配色的按钮（OCR 进度、Vim 徽标、红旗）仍由各页自绘，
套在栏里即可。各页的 `data-*` 标记通过 `attrs` 透传，拖拽几何与测试锚点照旧认得。

DOCX / EPUB / PPTX 的浏览页没有接这只栏：它们的页内工具条带着保存、翻页、缩放这类
**编辑器自己的控制**，搬进通用栏会把状态机扯成两半；栏组件本身不绑页面，等那些页把
「页级动作」和「编辑器动作」分开之后再接。

## 编辑器默认换行与行号底

- `SourceEditor` 的 `wrapComp` 默认 `EditorView.lineWrapping`（`docs/learning.md` 里的
  「所有文本文件编辑模式自动换行」）。`:nowrap` / `:wrap` 仍可实时切换；Vim 的 `j`/`k`
  在换行时映射到 `gj`/`gk`（跟屏幕行）。
- `lib/cmMarkdown` 的 `.cm-gutters` 背景从透明改为 `paper-deep` 的 55% 混色：行号列是一条边，
  与正文分开但不做成色块。
