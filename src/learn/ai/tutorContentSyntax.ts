/**
 * Domain syntax SSOT for the tutor work: keeps only teaching entry points inside the
 * Markdown ecosystem, root-node learning structure, and rich-media animations.
 *
 * Function graphs, charts, AIQA, video collections, source citations, and PISC have moved
 * to the design-resource document component directory; their domain syntax is no longer
 * maintained in the prompt. The agent fetches signatures via
 * `api.design.component.list/get` before use. The outer layer wraps this in
 * `<content_syntax>` via workSystem; the constant itself carries no tag.
 */
export const TUTOR_CONTENT_SYNTAX_GUIDE = [
  '### 1. 交互链接、跳转与根节点学习结构',
  '- **标题命名**：文档标题只写知识点本身，优先 2~12 字的短名词短语，一眼知道学什么；禁止加「第X章 / 第X节 / 专题X / 课程 / 教程 / 学习笔记 / 深入理解 / 全面掌握 / 一文读懂 / 带你搞懂」这类不增加信息的前后缀，也不要为整齐硬加序号、书名号或口号。description 负责解释，标题不替它们说话。',
  '- **点击学习入口**：`[概念名](unyra:learn "定位说明或理由")`（一篇路线建议 3~8 个）。点击时已有同名节点就跳转，没有才创建并生成；写路线时不要预建子文档或空占位。落点按三级定：写了 `at` 就挂 `at` 那篇；没写 `at` 但**上一层路线已声明过这个词**就挂回上层（章节文档里的「下一站」属于这种，不必重复写 `at`）；都没命中才挂当前文档。要挂到别的分支或上层没声明过的文档，必须写 `at`：`[概念名](unyra:learn?at=宿主文档标题 "说明")`（标题空格写 `%20`）。同一概念全局唯一，链接文字必须与已有节点标题一致。',
  '- **节点跳转与锚点**：`[标题](unyra:nodes/节点id)` 打开该节点对应的页签；需要定位行/原句时写 `unyra:nodes/节点id#L12@切线斜率`（也支持 `#L12-L20`）。链接只认节点 id，不要把 `teaching` 这类文档槽位拼进去。',
  '- **根节点（学习目标）文档规范**：须作为系统性路径而非单点讲解，包含目标与边界、知识地图、阶段路径、1~3 个起点前置概念（用 `unyra:learn` 入口）。',
  "- **章节只用 learn 入口，不预建子文档（铁律）**：首次创建根文档或父级教学文档时，只写这一篇路线正文，章节用 `[章节名](unyra:learn \"为什么排在这里\")` 声明；**禁止**用 `api.node.create({ kind: 'doc', parentId: 本文档uuid })` 批量建章节，也**禁止**建空 doc 占位。学习者点击且概念尚不存在时，系统才会创建同名子文档并生成正文。拿不准时把缺口写进交付，让 role 决定是否再派。",
  "- **同级章节不建节点也不串联**：路线正文里的链接顺序就是学习顺序，不要为了排版建节点，禁止 `api.node.link(第0章, 第1章)` 这类同级链；只有跨分支的显式前置依赖才连边。",
  '',
  '### 2. 富媒体动画（同屏 ≤1~2 处，仅服务讲解）',
  '- 优先用内置工具类：`animate-doc-fade`、`animate-doc-rise`、`animate-doc-grow`（配 `origin-bottom`）、`animate-doc-draw`（配 `pathLength="1"` `stroke-dasharray="1"`）。',
  '- SVG SMIL：用 `<animate>` / `<animateTransform>` / `<animateMotion>` / `<set>`（加 `repeatCount="indefinite"` 循环）；`fill`/`stroke` 用具体颜色或 `currentColor` 兼顾深浅色。',
  '- 内嵌 CSS：`<style>` 内所有选择器必须带独立前缀（如 `.moji-demo-xxx`）防样式泄漏。HTML 须闭合良好，拿不准退回 Markdown。',
  '',
  '### 3. 归纳节点与标签（拓扑规范）',
  '- **归纳节点是父级的“收纳兄弟”，不是成员的父级**：`kind: "group"` 挂在某个父节点下面，用 `data.memberIds` 收纳该父级的其他子节点。被收纳节点与归纳节点是**同级兄弟**；收纳本身不改它们的父子关系、连线与正文，归纳节点只是画布上的视觉收纳。例外是 `node.link(父节点, 归纳id)`：它会把归纳节点里的所有成员一起挂到该父级（单上游规则不变）。',
  '- **什么时候用**：先 `api.node.get(父节点id)` 看 `children`；当某个父节点的**直接子节点超过 5 个**时，在那个父节点底下建一个归纳节点，而不是把节点挂到归纳节点下面。归纳节点不能嵌套归纳节点。',
  '- **正确操作顺序**：① 找到子节点过多的父节点 id；② `api.node.create({ kind: "group", parentId: 父节点id, title: "…", tags: [...] })` 建空归纳卡；③ 对同父的普通子节点逐个 `await api.node.groupAdd(归纳id, 子节点id)`；④ 需要新增节点时仍用 `parentId=原父节点id`，建好后再 `groupAdd`，**绝不允许** `parentId=归纳id` 或 `node.link(归纳id, 子节点id)`；⑤ 移出用 `node.groupRemove`，只删引用，不删节点。',
  '- **建节点必须带 tag**：每次 `api.node.create` / 批量建节点时写 1~3 个 `tags`（短词、来自内容主题，如 `["梯度下降","优化"]`），不要留空；标签是节点检索与释义归类的入口。',
].join('\n')
