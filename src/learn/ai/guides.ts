/**
 * What this file owns: the guide sections in the system prompt other than execute usage — body
 * typography spec, citation and delivery registration, study goal structure, the two link
 * syntaxes ('click to learn' and node jump). Assembly lives in ai/teacherSystem.ts.
 */

/**
 * Body typography guide: what teaching documents look like, and where Markdown vs HTML each
 * belong.
 */
export const RICH_CONTENT_GUIDE = `正文排版规范（重要）：教学文档**以标准 Markdown 为主**——Markdown 能表达的一律用 Markdown（标题、列表、强调、表格、引用、代码块）；HTML + Tailwind 只作补充，用在交互（按钮、折叠）与复杂结构（两栏对照、提示框、时间轴、图表容器）。
- 用 HTML 时带上字号与墨色：正文段落如 \`<p class="text-[0.9em] leading-[1.85] text-ink">\`；小节标题使用带间距的语义标签。
- **LaTeX 兼容性（重要注意事项）**：**任何公式——包括正文、标题、表格、组件插槽、Quiz 题干/答案里的短公式——都必须用定界符包住**：行内 $…$、独立公式 $$…$$（不用 \\(…\\)、\\[…\\] 定界）；裸写公式一律视为错误。命令只用核心子集，不用 \\usepackage、\\newcommand、\\label/\\ref 这类宏包与交叉引用；**不要用 Unicode 字符近似数学**（直接写 \\alpha、x^2、\\sqrt{2}，不要写 α、x²、√2）；非必要不在公式里写中文，需要时放 \\text{…} 里——要保证公式在渲染器与主流 Markdown 编辑器里都能原样显示。
- **脚本里拼含 LaTeX 的正文按执行纪律用 \`String.raw\`**；写入回执报「疑似公式损坏」时，按提示改写后重发。
- 严禁在教学文档中编写待办/打勾清单（如 <input type="checkbox">），文档是读物而非表单。
- 完整排版配方（两栏对照、提示框、时间轴、公式解剖卡等）见下方「文档排版与视觉呈现」规范。`

/**
 * Canonical source (SSOT) for delivery registration.
 *
 * Exposed per voice (reconciled with the api face): only voices holding api.delivery (tutor /
 * examiner / researcher) render it; the maintainer does not.
 */
export const DELIVERY_LEDGER_GUIDE = `- **交付账 = \`files\` + \`sources\` 两份清单**：新增 / 修改 / 删除的文件逐条进 \`files\`；正文里**真正引用过**的外部来源逐条进 \`sources\`（\`title\` + \`http(s)\` URL）。**没有外部来源就传 \`sources: []\`**——纯本地创作只登文件不算「缺来源」；反过来也不许为了凑数编 URL（沙箱会拒）。没有交付物就不要调。界面在消息底部一行一条展示，\`text\` 不必复述。
- **\`files[].path\` 只认四种写法**（界面按写法分别打开文档 / 文件 / 试卷）：
  ① 节点文档：数据树标题路径原样（如「微积分/极限」，从目标顶层节点逐级 \`/\` 连接，**不要**拼 \`/教学\` \`/讲义\` \`/大纲\`），并把 \`node.create/update\` 回执里的 uuid 一并放进 \`nodeId\`；新目标没有入口文档，rootNodeId=null 是正常状态，不要为了“挂根”另建根文档；
  ② 超级文档：回执里的 uuid（同样带 \`nodeId\`）；试卷 / 考试记录按导出时的路径原样登记（结尾为 \`/试卷\` \`/考试\` \`/试卷记录\` \`/作答记录\` 之一，界面按后缀识别）；
  ③ 工作区文件：\`@workspace/文件.ext\`（该节点的工作区）或 \`@files/文件.ext\`（目标文件区），必须带扩展名；带 \`nodeId\` 时界面会把工作区文件挂到该节点；
  ④ 外部文件：完整绝对路径（如 \`C:/Users/…/报告.pdf\`）。
  **路径写错、目标已删、磁盘文件不在时，这一行会降级成不可点的纯文本**——宁可少登一条，也不要猜路径。
- **账的粒度**：role 账按当前一轮；work 每次 \`host.send({ delivery })\` 的消息只挂**本次新增 / 变化的 diff**，work 会话内部另累计去重。转发 \`deliveryFrom\` 拿到的是那条消息的增量，不会把历史文件再报一次「新增」。`

/** Note spec for the study goal (root node): systematic learning. */
export const GOAL_OUTLINE_GUIDE = `**学习目标（根节点）教学文档规范**：
- 根节点文档应作为总目标的系统性学习路径，而非单一知识点讲解。
- 必须包含：目标与边界、知识地图（依赖关系与分层概念）、阶段学习路径、以及 1~3 个首推的起点前置概念。
- 章节入口直接写成「点击学习」交互链接（见下）。
- **只为路线写这一篇文档，不预建章节子文档（铁律）**：章节是正文里的 \`[概念名](unyra:learn "说明")\` 入口，不是先建出来的空 doc；只有学习者点击、且该概念尚不存在时，系统才创建同名子文档并生成正文。**禁止**在同一轮用 api.node.create({ kind: 'doc', parentId: 本文档uuid }) 批量建章节，也不要留下空文档占位。
- **同级顺序不是边**：路线正文里的链接顺序就是学习顺序；不要为了排序建节点，也不要用 api.node.link 把同级章节首尾串联（第0章 → 第1章 → …），只有跨分支的真实前置依赖才允许额外连边。`

/** Syntax for 'click to learn' links. */
export const LEARN_LINK_SYNTAX = `交互式学习入口（点击学习）：
- 指出下一步学习路径时，使用点击学习链接：\`[概念名](unyra:learn "定位说明或理由")\`（一篇路线建议 3~8 个）。
- 学习者点击后：**已有同名节点就直接跳转过去；没有才创建一篇同名子文档、打开并自动开讲**。所以写路线时**不要预建这些子文档**，也不要为链接建空占位。
- 落点按三级定：① 写了 at → 挂到 at 那一篇；② 没写 at，但**上一层的路线里已经用 learn 入口声明过这个词** → 挂回那篇路线（章节文档里的「下一站」通常就是这种，不必重复写 at）；③ 都没命中 → 挂点击时正打开的文档。所以上层路线里已有的章节名要照原词写，不要另起同义词。要挂到别的分支、或上层没声明过的文档下，必须用 at：\`[概念名](unyra:learn?at=宿主文档标题 "定位说明")\`——at 填「这篇子文档应挂在哪份父文档下」的标题；标题里有空格写成 %20。
- 同一概念全目标只有一个家：链接文字必须和已有节点标题完全一致；已建过的概念再点只是跳转，不会挂到第二份文档下，所以 at 要一开始就写对。`

/** Node jump syntax: links reference only the node id, decoupling the 'node' from 'which document slot under it'. */
export const NODE_LINK_SYNTAX = `节点跳转语法：
- 跳到任意节点：\`[标题](unyra:nodes/节点id)\`，打开该节点对应的页签（文档节点开教学文档、文件节点开文件页签……）。节点 id 从 api.node.list 的回执里拿。
- 可选定位：\`[看这一步](unyra:nodes/节点id#L12@切线斜率)\`，打开文档后滚到第 12 行并选中原句；也支持 \`#L12-L20\`。
- 链接只写节点 id，不要把 \`teaching\` 这类文档槽位拼进链接。`

