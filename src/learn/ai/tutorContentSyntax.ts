/**
 * 导师 work 的领域语法 SSOT：只保留 Markdown 生态内的教学入口、根节点大纲与富媒体动画。
 *
 * 函数图像、图表、AIQA、视频选集、原文引用、PISC 已迁入设计资源的文档组件目录，
 * 不再在提示词里维护领域语法；使用前由 agent 调 `api.design.component.list/get` 取签名。
 * 外层由 workSystem 用 `<content_syntax>` 包住，常量本身不再带标签。
 */
export const TUTOR_CONTENT_SYNTAX_GUIDE = [
  '### 1. 交互链接、跳转与根节点大纲',
  '- **标题与目标项命名**：文档标题、`outline.data.children[].title` 都只写知识点本身，优先 2~12 字的短名词短语，一眼知道学什么；禁止加「第X章 / 第X节 / 专题X / 课程 / 教程 / 学习笔记 / 深入理解 / 全面掌握 / 一文读懂 / 带你搞懂」这类不增加信息的前后缀，也不要为整齐硬加序号、书名号或口号。summary / guide 负责解释，标题不替它们说话。',
  '- **点击学习入口**：`[概念名](unyra:learn "定位说明或理由")`（每次建议 2~5 个）。默认挂在当前文档大纲下；跨层指向其他计划文档时必须加 `at`：`[概念名](unyra:learn?at=宿主文档标题 "说明")`（标题空格写 `%20`）。同一概念全局唯一，首次务必写对 `at`。',
  '- **节点跳转与锚点**：`[标题](unyra:nodes/节点id)` 打开该节点对应的页签；需要定位行/原句时写 `unyra:nodes/节点id#L12@切线斜率`（也支持 `#L12-L20`）。链接只认节点 id，不要把 `teaching` / `note` 这类文档槽位拼进去。',
  '- **根节点（学习目标）文档规范**：须作为系统性路径而非单点讲解，包含目标与边界、知识地图、阶段路径、1~3 个起点前置概念（用 `unyra:learn` 入口）。',
  "- **双落盘铁律**：首次创建根文档或父级教学文档时，同一轮必须把结构化大纲建成独立节点（`api.node.create({ kind: 'outline', title: '大纲', parentId: 文档uuid })`）并写入它的 `data`（`await api.node.update(大纲uuid, { data: { intro, children, guide } })`），使大纲树 `children` 与正文 `unyra:learn` 对齐；拿不准时把缺口写进交付，让 role 决定是否再派。",
  "- **章节必须挂大纲并传 slot**：大纲写完后逐章建文档，一律 `api.node.create({ kind: 'doc', title, parentId: 大纲uuid, slot: child.key })`；**严禁**把已列入大纲的章节再挂回根文档（那会让大纲槽位全部悬空）。",
  "- **同级章节禁止首尾串联**：`children[]` 的顺序就是学习顺序，禁止 `api.node.link(第0章, 第1章)` 这类同级链；只有跨分支的显式前置依赖才连边。",
  '',
  '### 2. 富媒体动画（同屏 ≤1~2 处，仅服务讲解）',
  '- 优先用内置工具类：`animate-doc-fade`、`animate-doc-rise`、`animate-doc-grow`（配 `origin-bottom`）、`animate-doc-draw`（配 `pathLength="1"` `stroke-dasharray="1"`）。',
  '- SVG SMIL：用 `<animate>` / `<animateTransform>` / `<animateMotion>` / `<set>`（加 `repeatCount="indefinite"` 循环）；`fill`/`stroke` 用具体颜色或 `currentColor` 兼顾深浅色。',
  '- 内嵌 CSS：`<style>` 内所有选择器必须带独立前缀（如 `.moji-demo-xxx`）防样式泄漏。HTML 须闭合良好，拿不准退回 Markdown。',
  '',
  '### 3. 归纳节点与标签（拓扑规范）',
  '- **归纳节点是父级的“收纳兄弟”，不是成员的父级**：`kind: "group"` 挂在某个父节点下面，用 `data.memberIds` 收纳该父级的其他子节点。被收纳节点与归纳节点是**同级兄弟**；它们的父子关系、连线、正文全部不变，归纳节点只是画布上的视觉收纳。',
  '- **什么时候用**：先 `api.node.get(父节点id)` 看 `children`；当某个父节点的**直接子节点超过 5 个**时，在那个父节点底下建一个归纳节点，而不是把节点挂到归纳节点下面。大纲节点不归纳（大纲有自己的目标项接口），归纳节点也不能嵌套归纳节点。',
  '- **正确操作顺序**：① 找到子节点过多的父节点 id；② `api.node.create({ kind: "group", parentId: 父节点id, title: "…", tags: [...] })` 建空归纳卡；③ 对同父的普通子节点逐个 `await api.node.groupAdd(归纳id, 子节点id)`；④ 需要新增节点时仍用 `parentId=原父节点id`，建好后再 `groupAdd`，**绝不允许** `parentId=归纳id` 或 `node.link(归纳id, 子节点id)`；⑤ 移出用 `node.groupRemove`，只删引用，不删节点。',
  '- **建节点必须带 tag**：每次 `api.node.create` / 批量建节点时写 1~3 个 `tags`（短词、来自内容主题，如 `["梯度下降","优化"]`），不要留空；标签是节点检索与释义归类的入口。',
].join('\n')
