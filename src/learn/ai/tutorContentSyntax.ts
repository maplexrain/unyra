/**
 * 导师 work 的领域语法 SSOT：只保留 Markdown 生态内的教学入口、根节点大纲与富媒体动画。
 *
 * 函数图像、图表、AIQA、视频选集、原文引用、PISC 已迁入设计资源的文档组件目录，
 * 不再在提示词里维护领域语法；使用前由 agent 调 `api.design.component.list/get` 取签名。
 * 外层由 workSystem 用 `<content_syntax>` 包住，常量本身不再带标签。
 */
export const TUTOR_CONTENT_SYNTAX_GUIDE = [
  '### 1. 交互链接、跳转与根节点大纲',
  '- **点击学习入口**：`[概念名](moji:learn "定位说明或理由")`（每次建议 2~5 个）。默认挂在当前文档大纲下；跨层指向其他计划文档时必须加 `at`：`[概念名](moji:learn?at=宿主文档标题 "说明")`（标题空格写 `%20`）。同一概念全局唯一，首次务必写对 `at`。',
  '- **文档跳转与锚点**：`[看笔记](moji:doc/note)` / `[回文档](moji:doc/teaching)`；跨节点加 id `moji:doc/#节点id/note`；行与原文高亮定位：`moji:doc/teaching#L12@切线斜率`。',
  '- **根节点（学习目标）文档规范**：须作为系统性路径而非单点讲解，包含目标与边界、知识地图、阶段路径、1~3 个起点前置概念（用 `moji:learn` 入口）。',
  "- **双落盘铁律**：首次创建根文档或父级教学文档时，同一轮必须把结构化大纲建成独立节点（`api.node.create({ kind: 'outline', title: '大纲', parentId: 文档uuid })`）并写入它的 `data`（`await api.node.update(大纲uuid, { data: { intro, children, guide } })`），使大纲树 `children` 与正文 `moji:learn` 对齐；拿不准时把缺口写进交付，让 role 决定是否再派。",
  "- **章节必须挂大纲并传 slot**：大纲写完后逐章建文档，一律 `api.node.create({ kind: 'doc', title, parentId: 大纲uuid, slot: child.key })`；**严禁**把已列入大纲的章节再挂回根文档（那会让大纲槽位全部悬空）。",
  "- **同级章节禁止首尾串联**：`children[]` 的顺序就是学习顺序，禁止 `api.node.link(第0章, 第1章)` 这类同级链；只有跨分支的显式前置依赖才连边。",
  '',
  '### 2. 富媒体动画（同屏 ≤1~2 处，仅服务讲解）',
  '- 优先用内置工具类：`animate-doc-fade`、`animate-doc-rise`、`animate-doc-grow`（配 `origin-bottom`）、`animate-doc-draw`（配 `pathLength="1"` `stroke-dasharray="1"`）。',
  '- SVG SMIL：用 `<animate>` / `<animateTransform>` / `<animateMotion>` / `<set>`（加 `repeatCount="indefinite"` 循环）；`fill`/`stroke` 用具体颜色或 `currentColor` 兼顾深浅色。',
  '- 内嵌 CSS：`<style>` 内所有选择器必须带独立前缀（如 `.moji-demo-xxx`）防样式泄漏。HTML 须闭合良好，拿不准退回 Markdown。',
].join('\n')
