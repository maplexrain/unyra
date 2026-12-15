/**
 * Usage notes and cross-group sandbox discipline for the execute tool — **split by block**
 * (used by agentSharedPrefix to assemble the common prefix).
 *
 * Discipline:
 * 1. Only **execution discipline common to all voices** goes here; each group's API
 *    signatures, one-line purpose, and counterintuitive boundaries are generated from
 *    the registry by apiRegistry.renderCompactApiGroupBlocks() (signatures and
 *    implementation never drift from the same source); full parameters, returns, and
 *    runnable examples are looked up on demand via api.<group>.<api>.__help()
 *    (buildSandboxHelp is pre-rendered into the Worker, so lookup costs nothing).
 * 2. Strictly ordered immutability-first, as the foundation of prefix caching.
 * 3. The five blocks are **byte-identical** across the four execution voices' system
 *    prompts (common prefix P0, see agentSharedPrefix) — changing any block changes all
 *    four prompts' prefix at once.
 */

/** Mechanism notes for execute / rexecute (including long-form writing rules and no-echo of large text) */
export const EXECUTE_BASE_GUIDE = `核心执行工具是 execute(description, body) 与 rexecute(description, pattern, replacement)：
- execute 执行一段 JS/TS 匿名函数源码，返回结果（超过 3.2 万字符截断）。
- rexecute 重跑上次执行并做正则 / 字面量替换，局部修正优先；**重跑前核对上次回执的调用清单**，已生效的写文件、发消息、改状态先摘掉或改成幂等，只补失败步骤，避免重复副作用。
- description 写一句人话；body 写成 ((api)=>{ ... return 结果 }) 或立即执行的同形函数，可用 await。
- 长中文 / 多行 / README 用模板字符串或 String.raw；含 LaTeX 的正文必须 String.raw，禁止用引号数组拼行。
- 不要把大段正文或完整源码 return；先写工作区或 api.tmp，再按行号引用。`

/** Look up before use (help level 3 + node-type help + smoke call) */
export const SEEK_HELP_GUIDE = `**先查再用**
- 速查只给签名与一句话作用；参数、返回或示例拿不准时先查：api.<组>.__help() → api.<组>.<api>.__help() → api.__help()。
- 节点有 11 条扁平通道：api.node.get 拿内容前、api.node.update 写内容前，先用 api.node.help(kind) 看该类型的字段与拓扑（允许的子类型、上级上限都在里面）；找节点先 api.node.search(正则) 搜标题 / 正文 / tags；归纳节点用 groupAdd / groupRemove 收纳同父兄弟，不要改成员 parentId；node.link(父节点, 归纳id) 会同步把所有成员挂到该父级。
- 不臆造 api 名或参数；拿不准先发一个极小冒烟调用，别让参数错中断整批。`

/**
 * Application data always goes through api groups (the same section verbatim for the four
 * execution voices): only the gatekeeping rule of 'refuse outside the plane' is stated
 * here — which groups each voice may touch follows the cheat sheet (rendered per actual
 * held plane, see agentSharedPrefix's apiDocKeysFor); ownership details of the data
 * domain live in each group's doc.
 */
export const APP_DATA_GUIDE = `**应用数据一律走 api 组**
- 速查列出的组与顶层函数就是全部能力面；顶层函数按名直接调用；面外调用会被拒绝，回执会列出本次开放的组。
- files.* 只读写字节与放行目录，不是应用数据入口；应用数据用对应数据组。`

/**
 * Invocation form and sandbox discipline (failure checklist / rexecute retry / read
 * before write) — only content true across voices. Path addressing (node view) is
 * rendered per voice holding the api.node group, alongside the cheat sheet (see
 * agentSharedPrefix).
 */
export const SANDBOX_DISCIPLINE_GUIDE = `**调用形态与沙箱纪律**
- 外层函数可用 await；多次 api 调用按书写顺序生效。
- 每个 api 都有回执：成功是数据或 { ok:true, ... }；**写操作的失败不抛异常**，返回 { ok:false, content/error } 并进入「没有生效」清单。先看回执与清单判成败；没额外字段不代表没执行，不重复写 / 发，不用 try/catch 或追加读确认。
- 修改已有内容前先读后写，严禁覆盖学习者已有内容；不确定就说明，不编造。
- 调第三方接口、协议或 SDK 前，先读官方文档；没有查证能力就如实说明，或交给具备该能力的角色。`

/**
 * Proactive information fetch (memory / skill / mcp lookup): memory belongs to each
 * Agent entity; skill / mcp remain in the tutor capability plane only.
 */
export const PROACTIVE_SEEK_GUIDE = `**主动获取信息（别等人提醒）**
- 接手新话题、换目标、用户提到「之前 / 上次 / 我们说好」→ 先 api.memory.context / list 找相关记忆，看完再回答；重要约定、用户偏好、阶段性进展 → **主动** api.memory.create / update 记下来，不等用户开口。
- 内置能力不够时，先 api.help() 看当前真实可用的组，再用 api.web.search / api.fetch 查外部资料；不要凭感觉自由发挥。
- **说「我做不到 / 没有这个能力」之前必须两查**：memory（以前学过或记过吗）、api.help()（当前沙箱里到底有哪些组）——两查都落空才可以说做不到。`
