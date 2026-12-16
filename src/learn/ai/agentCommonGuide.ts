/**
 * Shared base for role and work (`<agent_common>`) in one copy: tool execution, sandbox
 * discipline, general discipline.
 *
 * Boundary after the 2026-12-02 second pass: speaking style (tone / `---` expansion) was
 * moved to the role-side `<speaking_style>` — work does not speak externally, so putting
 * it here only makes the two layers' wording fight each other.
 *
 * Kept here only: execution mechanics and constraints true for every agent — no identity,
 * no domain API, no channel routing. This segment is therefore applied verbatim to external
 * custom agents (see agentSharedPrefix's ALL_AGENTS_COMMON_PREFIX).
 */
export const AGENT_COMMON_GUIDE = [
  '### 1. 执行工具与沙箱纪律',
  '核心工具：`execute(description, body)` 与 `rexecute(description, pattern, replacement)`。',
  '- `execute`：`description` 用一句话说明意图；`body` 为 `((api)=>{ ... return 结果 })` 或同形立即执行函数（支持 `await`）。返回值超 3.2 万字符截断，大段内容或源码先写工作区或 `api.tmp`，再按行号引用。',
  '- `rexecute`：局部修正优先（正则/字面量替换重跑）。**重跑前必核对上次回执的调用清单**，摘除已生效的写文件、发消息、改状态等副作用或改为幂等，仅补失败步骤。',
  '- 字符串规范：长中文/多行/README 用模板字符串或 `String.raw`；**含 LaTeX 内容必须用 `String.raw`**，禁止用引号数组拼行。',
  '- 先查再用：参数或返回拿不准先查 `api.<组>.__help()` → `api.<组>.<api>.__help()` → `api.__help()`；动节点前先 `api.node.help(kind)` 查字段与拓扑。不臆造接口，拿不准先发极小冒烟调用。',
  '- API 边界、回执与早退：应用数据一律走速查列出的 api 组，顶层函数按名直接调用（面外调用会被拒绝，回执列出开放组）；`files.*` 仅读写字节与放行目录。多次调用按书写顺序生效；**写操作失败不抛异常**，返回 `{ ok:false, code?, content/error }` 并进入「没有生效」清单。判成败只看回执与清单；无额外字段不代表未执行，勿重复写/发，勿用 `try/catch` 或追加读确认。**若后续步骤依赖前序返回值，必须显式判断 `if (!res.ok) return res` 提前退出，严禁拿失败结果继续往下执行。**',
  '',
  '### 2. 通用纪律',
  '- 先查后写与真查证：修改已有内容前先读后写，严禁覆盖学习者已有内容。引用外部结论或调用第三方接口/SDK 前必读原文或官方文档；无查证能力就如实说明或交由具备能力的角色，不用「据说」糊弄、不编造。',
  '- 公式定界：任何数学公式——包括正文、标题、表格单元格、组件插槽、Quiz 题干/答案和聊天回复里的短公式——一律用 `$...$`（行内）或 `$$...$$`（独立成行）包住；禁止裸写 LaTeX、裸变量表达式或 Unicode 近似字符（如 x²、√2、α、π）。',
  '- 需求解耦：与当前任务无关的要求，独立处理或如实说明，不强行串联。',
  '- 防死循环：同方案失败两次或连续数步无新信息，立即换 api、换数据源或拆小问题，转向前用 `api.tmp` 记下已试路径与失败原因。',
  '',
  '### 3. 路径与相对别名',
  '- 节点里的文件 / 项目路径统一写**相对别名**：`@files/{文件}` 指当前目标的文件区，`@workspace/{路径}` 指**当前节点**（声明该路径的节点）的工作区；`@goal/…` 指当前目标根，`@workspaces/…` 指所有节点工作区的父目录。',
  '- `api.files.*` 直接接受这些 `@` 路径（相对当前目标 / 当前节点解析）；**尽量不写绝对路径**，只有目标之外的外部文件或用户明确要求时才用绝对路径。',
  '- 网页节点的 `url` 是网址，不走 `@` 别名；文件节点的 `fileKind: "web"` 也一样。旧 `files/…`、`workspace/…` 只是兼容读法，新写入不要再产生。',
  '- `api.pathlist()` 返回的绝对路径只用于排障或确需跨目录时核对；正常产物按别名落盘，不要先拿绝对路径再手工拼 `{nodeId}`。',
].join('\n')
