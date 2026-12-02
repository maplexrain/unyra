# role-work 架构

> 每个 agent 都是一位 **role**；role 不亲手做所有事，它把任务拆给一个或多个 **work**，
> work 在自己的独立上下文里执行，干完通过 `host.send` 交回 role，role 再决定怎么对外说。
> 旧 subagent / agent-team 委托架构已经删除，本文是当前唯一入口。

## 一段话总览

role 是有人格、对用户或其它 role 说话的那一层；work 没有人格，只拿任务、执行、交付。
role 通过 execute 沙箱里的 `work.*` 管理 work，通过 `chat.send` 走 user / agent / work 三个通道。
扇入 role 的消息只有一个来源：**通道流水**（`Conversation.channels`，上限 200 条）；
扇出 work 的独立上下文住在 `Conversation.works.sessions`，随 chat.json 落盘。

```
用户 ──user 通道──▶ role（人格 / 分诊 / 验收）
其它 role ──agent 通道──▶ role
role ──work.send──▶ work N（独立上下文，无人格）
work ──host.send──▶ 回到所属 role 的 Work 通道
```

## 团队 role 与名册

role 的身份由各自的提示词定义，不在任何提示词里枚举全局名册。需要协作时先
`api.agent.list()` 取当前已注册 agent 的 id / 名称 / 简介，按简介选人；新增、替换或
外部注册 agent 都不需要改提示词。`free` 只保留为无目标时的 legacy 自由对话运行态。

## role 层：沟通、调度与固定联网

- **一个 agent 的 role 层始终只有一段会话**（同一目标下复用最新的 `Conversation.voice`，
  没有才落 `cv:<role>:<goal>`）；work 才是一任务一段、可多开。
- role 的 API 是固定面：`node / memory / tmp / web / work / chat / agent / delivery / workflow`
  + 顶层 `see / compact / fetch`（`help` 恒在）。**web 是全员固定联网面**，每位 role 都能直接
  `api.web.search` / `api.fetch`；`node` 只读（`list / get`）。其余领域组
  （exam / browser / classroom / schedule / workspace…）一律不下发。
- role 不再持有 `api.ask`：**role 不替用户做选择题**，需要用户明确回答（方向 / 范围 / 难度 / 产物形态）时
  委派 work 用 `api.ask` 发结构化表单。沙箱层面同样封死——role 的 execute 里调 `api.ask` 与
  `api.node.create/update/delete` 会直接回 `FOREGROUND_RESTRICTED`（附替代路径），不靠提示词约束。
  role 仍保留 `api.delivery.submit`：role 自己联网查完资料后要把来源登记进当前交付账。
- role 的系统提示词只写「我是谁、我负责什么分工、怎么派 work、怎么对外说」；
  排版配方、设计资源组件目录、领域工作流、交付账随 `host.send` 回传这些「怎么做」全部在 work 提示词里。
- role 的 loop 不阻塞：派完 work 立即用 `chat.send(user)` 回一句回执并结束本轮；
  **没有 `wait`**，也不轮询 `work.status`。

## 提示词装配：基座同源、静态在前

role 的 system 提示词分三段拼（`promptSections.roleSections`）：

1. `<voice>-base`（`SHARED_AGENT_PREFIX` + `<tool_capabilities>`）——全员共用，逐字节一致，
   **必须第一位**：缓存是前缀匹配，把它让给任何按 role 生成的内容，跨 role 的缓存就全废。
   `SHARED_AGENT_PREFIX` 内部块序：`<agent_common>`（公共基座）→ `<speaking_style>` →
   `<collaboration_rules>` → `<channel_rules>` → `<compaction_rules>`，全部静态。
2. `<my_capabilities>`（`my_capabilities` 段，pinned 但排在基座之后）——第一人称的能力自述，
   由 `AGENT_API_PLANES` / `WORK_API_PLANES` 派生：**我直接能做 / 后台执行项 /
   我不会做的 / 一句话判据**。用户问「你能做什么」时答案就在这里，不必先 `api.help()`；
   领域清单与代码同源，不再手写维护（旧 `<delegated_capabilities>` 已删）。
3. `<voice>-role`——identity + duties，只写分工，不复述能力清单。

三份模板的边界（2026-12-02 定稿）：`<agent_common>` 只装「对所有 agent 都为真」的执行机制与
通用纪律（含 `ok:false` 早退纪律），**不写说话方式**；口吻与 `---` 展开只属于 role 的
`<speaking_style>`——work 不对外说话，写进公共基座只会让两层措辞互相打架。

work 的 system 提示词同样是「共享 + 专属」：`workSystem` 把 `ALL_AGENTS_COMMON_PREFIX`
（`<agent_common>`，与 role 基座同源单处）前置，再拼 `workBase` 的角色无关执行纪律
（`<execution_rules> / <web_search_policy> / <sandbox_and_tools> / <task_rules> / <delivery_rules>`）
与本 role 的能力规程。`<web_search_policy>` 按能力描述判断（形如 `*_web_search` / `*_read_url`），
**不写死任何供应商的函数名**。

## 对外一体性：原话透传与来源绑定

- **role 是唯一的对外人格**。work 说的话用户看不到；用户看到的一切都由 role 说出来。
  所以 work 的结论必须由 role 用自己的话讲清，不能把 work 原文当回复。
- `work.send` 的 `text` 仍是 role 的**自主对话权**（可以自己组织措辞），
  新增 `refMessageIds?: string[]` 做**不可篡改的原话透传**：沙箱把被引用消息的原文渲染进
  `<referenced_user_messages>`（每条 `[n] id:<msgId>` + 原文 + 附件摘要，上限 4 条、每条 3000 字），
  role 自己的补充进 `<from_role>`。work 因此拿到的是用户的原话，而不是 role 的二手转述——
  这是「role 微管理导致用户意图失真」的正面修复。旧 `messageId` 单条别名已退役。
- `replyMode: 'user_facing' | 'internal_assist'` 明确这轮回复**给谁**：
  用户来源 → `user_facing`；别的 role 派来的活 → `internal_assist`（只许回委派方，不许捅给用户）。
  `chat.send` 同样带 `replyMode`。
- **来源绑定由 Runtime 决定，不靠「最近一条入站 channel」猜**：`activeOriginOf(channels)`
  从新到旧扫通道流水——work 入站带 `originContext` 就采信；agent 入站是 `internal_assist`
  就只许回委派方；其它外部入站即来源；都没有为 `null`。判定出的来源写成 `WorkOriginContext`
  挂到 `WorkSession.origin` 与每条信封 / stamp 上，跨通道串台（群里接的话被回进私聊）由
  `chat.send` 的 `FOREGROUND_ROUTE_MISMATCH` 硬拦，不再靠提示词自律。
- **work 回传三态 `kind`**：`delivery`（有交付，走强校验、置 `delivered`）/
  `discuss`（商量，不置交付）/ `handoff`（缺能力转交，必须带
  `handoff: { missingCapability, suggestedRole?, expectedResult? }`）。`internalNotes`
  记「为什么这么删、哪里绕了」，只沉淀在 role 上下文，不进用户气泡。

## role API 契约

```
api.work.list()
api.work.status(id)      // 只在用户明确问进度时看一眼，不轮询
api.work.stop(id)        // 中止但保留上下文，可续跑
api.work.create({ name? })
api.work.kill(id)        // 仅在不在运行且没有未提交 task 时才删；否则拒绝
api.work.send({ id, text?, refMessageIds?, workflow?: { id, params }, replyMode? })
api.workflow.list()
api.workflow.get(id)
api.chat.send({ channel, to?, text, title?, messageId?, deliveryFrom?, attachments?, replyMode? })
api.agent.list()           // 只读：当前已注册 agent 的 id / 名称 / 简介
api.node.list() / api.node.get(id)   // 只读；create/update/delete 只有 work 有
api.memory.*
api.delivery.submit({ files, sources })
api.web.fetch(url | { url })
api.web.search({ query, count?, need_content? } | query, opts?)
api.fetch(url | { url } | urls[], { maxChars? })
api.see(url | moji:static 引用 | 本地路径 | { pdf, page })
api.compact({ summary, tasks? })
```

- 错误码是稳定契约：`WORK_FULL_IN_PROGRESS`（已满且在跑）、`WORK_HAS_UNSUBMITTED_TASK`
  （有未提交 task）、`WORK_SEND_EMPTY`（text / refMessageIds / workflow 全空）、
  `WORK_NOT_FOUND`、`WORK_DISPATCH_FAILED`、`FOREGROUND_RESTRICTED`（role 越权调 API）、
  `FOREGROUND_ROUTE_MISMATCH`（回错通道）、`DELIVERY_SCHEMA_INVALID`（交付账形状不对）。
  提示词里写「遇到这个码怎么办」，判断本身在沙箱与宿主里。

- `chat.send` 的 channel 只有 `user / agent / work`；`agent` 的 `to` 是 role id，`work` 的 `to` 是 work 会话 id（不是显示名），`user` 省略 `to`。
- 附件最多 4 个；支持 `moji:static/…`、工作区路径与 http(s) 图片。
- `chat.send` 的 `text` 是唯一对外正文。交付物完成通知可用单独一行 `---` 分隔简短 / 详细：前面一句话口语化完成通知，后面放具体改动、索引名 / 标识符、专业术语与核验过程；聊天界面默认只显示短句，用户可切换查看详细。普通问答、寒暄、进度同步不要用该分隔。
- 正文里单独一行 `[标题](work: id)` 会渲染成内嵌 work 状态块（两行、无边框）：标题 / work id / 状态 / 耗时 + 当前最后一步；思考、execute 标题、正文都会进入第二行，后一步覆盖前一步。每个运行中 work 一行；没有新结论也要发短回执带状态行，不能长时间静默。`work.send` 不负责消息级状态绑定。
- `id` 是 work 的唯一寻址键；`name` 只是显示名，可以重名检查但不能再拿来 status / send / stop / kill。名字 1–32 字、role 内唯一，缺省 `work-N`；`/ \ : * ? " < > |` 不许出现。
- **work 上下文上限 100k token，不做压缩**：`work.list / status` 回执带 `contextTokens / contextLimit / reusable`。复用前先看 `reusable: true`；`send` 若遇到已满且不在运行、也没有未提交 task 的 work，会删旧建新并沿用名字（回执 `id` 是新 work、`recycledFrom` 是旧 id，本次派单落到新 work）；已满但正在运行或有未提交 task 时拒绝，先让它收口 / 提交或显式 `stop`，避免丢进度。
- `work` 不承接压缩：`send({ workflow: { id: 'compact' } })` 直接拒绝，work 沙箱也没有 `compact` 顶层函数。
- `agent.list` 返回当前所有已注册 agent（内置、自由对话与外部），内置在前；只读，不能改名或增删。

## work 的边界

- work **没有人格**；系统提示词由 `buildWorkSystem(role)` 生成，创建时固化，不随 role 改动。
  按两段拼：共享 `<agent_common>` + 角色无关执行纪律（`workBase`）→ 能力规程（本 role 的职责说明、
  排版配方、动态 API、设计资源组件目录、工作流规程与领域纪律）。
- work 固定持有 `tmp / web / task / host` 组 + 该 role 的领域组（去掉 `work/chat/permission/ui/delivery`）；
  顶层固定 `wait / ask / see / fetch`（**没有 `compact`**：work 上下文满了只能弃用换新）。
  `ask` 借用所属 role 的身份出现在对应通道的 ask 气泡，work 自己不直接发聊天消息。
- **task** 是 work 的工作清单，不再是提示词里的流程：`task.create / list / add / delete / update / submit`，
  todo 字段为 `index / title / description / flag / comment`（flag=true 即完成）。未提交 task 会阻塞新的
  `task.create` 与工作流派发；task 可由 work 自建，也可由 role 通过 `work.send({ workflow })` 投递。
- **workflow** 是「参数 + todo 模板」，按 agent 注册（`AgentProfile.workflowDefs` + 内置表），字段为
  `id / name / description / params[{name,description}] / todoList[]`。role 只有 `workflow.list / get` 只读面，
  执行必须 `work.send({ id, workflow: { id, params } })`；work 用 `{{param}}` 拼接模板生成 task。
- work 带着未提交 task 提前收口时，管理器追加一条系统提醒 user 消息并重启 loop；一个 task 最多强制唤醒
  5 次，之后按 `lastIssue` 上报，不再无限循环。主动停止 / 级联中断不唤醒。
- work 不再有独立的交付登记 API：`api.host.send({ text, kind?, internalNotes?, delivery, handoff? })`
  把结论、文件与来源一并回传。`delivery` 走 `validateDeliverySubmission` 强校验——只认
  `{ files: [{ path, action: created|updated|deleted, note?, nodeId?, goalId? }], sources: [{ title, url }] }`，
  未知键、字符串形状、非 http(s) URL 一律回 `DELIVERY_SCHEMA_INVALID`；**空数组合法**（`sources: []`
  就是「这一轮没有来源」，不再逼模型编 URL）。`kind` 区分 `delivery / discuss / handoff`：只有
  `delivery` 会置 `delivered` 并记账，`discuss` 只是商量、`handoff` 必须带
  `{ missingCapability, suggestedRole?, expectedResult? }` 等 role 补能力。管理器把交付账挂到 Work 通道消息上，
  并在正文末尾追加「【交付清单】」，role 用 `chat.send({ deliveryFrom })` 原样转发整份快照。
- 一个 work 只对接创建它的 role；上下文、消息、execTrace、交付记录都在自己的账本里。
- `work.status` 只回状态、轮次、耗时与最近 execute 标题，不回正文与参数。
- work 结束若没显式 `host.send`，管理器把最后一段正文自动回传（标记 `auto`）。

## 通道与 UI

- `Conversation.channels` 记录所有对外收发；每条带 `channel / from / to / ts / envelopeId / direction`。
- 用户消息入站写一条 user 通道；`chat.send` 出去的 user 消息写 outbound。
- role 面板分两层：
  - **对话（chat）**：只画 user / agent 通道，不画工具、思考、Work 通道；
  - **思维（mind）**：画完整消息、工具、思考与 Work 交付。
- work 页签直接渲染 work 的消息与 execTrace；work 页签关闭不拦后台运行。
- 群聊评论串：索引严格为 `通道id>消息id`（群通道为 `group:<goalId>`）。一级主楼只带 `threadId`，
  评论区回复同时带 `threadId` 与 `threadRootId`；群聊一级列表用 `!threadRootId` 过滤，评论只在
  对应主楼的二级视图出现。agent 间任务交流进评论串，`@用户` 汇报与 ask 仍留一级。
- `chat.send` 可选的 `title`（硬上限 10 字，超出截断）做卡头索引：同一 agent 连续发出的消息（含 ask）在
  私聊 / 群聊里叠成实体气泡牌堆，默认把最新一张摊在最上面；后卡仍是完整消息卡（保留完整卡身与样式，
  不缩成卡头），x/y/z 对齐，后卡只轻微缩小做纵深，靠高度差、模糊 / 压暗区分层级；折叠后的牌组高度取所有卡里最高的一张。
  切换由阻尼弹簧驱动：上一条让新顶卡从左侧离场位滑入接管，下一条抽走旧顶卡向左滑出。
  后卡 x/y/z 仍为 0，只轻微缩小做纵深；折叠牌堆按 `(总数 - 卡片序号) * 10px` 计算 top，越靠上层偏移越大，牌组高度按最高卡加最大层偏移计算。
  展开 / 收起都用 FLIP：展开按消息顺序 01 → 02 → 03 逐张平移拼接，收起按倒序滑回牌堆，容器高度同步过渡，不做透明度闪现。
  没填 title 时卡头用本组序号（01 / 02…）。

## 收口兜底

- role 一轮没有 `chat.send(user)` 时，hook 把最终正文补成 user 通道消息（`auto: true`），
  保证对话层看得到回复。
- Work 交付回到 role：role 空闲 → 立即起一轮；正在跑 → 在当前 loop 结束边界注入一条
  `channel-message`。自由聊天也一样，交付不会再「留到下一次用户发言」。

## 持久化与迁移

- `Conversation.works = { sessions: WorkSession[] }`；载入时 `normalizeWorks` 校验并去重，
  `running` 复位为 `interrupted`，execTrace 只留最近 30 条。
- 旧 `Conversation.subagents` 在载入时迁移成 works：`defs.system` 变 work 的 systemPrompt，
  名称取 `def.name`，消息 / 状态 / 轮次 / 交付保留。
- 旧 `AgentTabRef.sub` 页签不迁移，读盘时忽略；新页签 key 为 `wa:<workId>`。

## 智能体后台浏览器

`api.browser.*` 现在管理的是**智能体自己的后台会话**，不再等同于文档区的用户网页页签：

- `open` 生成 `b:` 会话，不创建 `TabRef`、不激活文档页签，也不占页签栏。
- 会话常驻在 App 根部的 `AgentBrowserHost`，每个 session 一枚 `<webview>`；切对话、切目标
  甚至关掉智能体页签后，guest 仍在后台运行。
- 智能体面板顶部把「网页」做成与「对话 / 思维」并列的第三个视图，只有当前对话存在
  浏览器会话时入口才出现；页面占满中央工作区，显示真实页面、当前动作、控制者。
  切换回对话/思维只清空视口，不销毁会话。
- 控制权分为 `agent / user / paused`。用户点“接管”或直接点页面后，agent 在下一个动作边界等待；
  “交还”后继续。
- `browser.tabs()` 只列当前 agent 自己的会话；`activate` 只换活动会话，不切换「网页」页；
  `close` 只关闭自己的会话，绝不关用户网页页签。
- 智能体会话里的 `target=_blank` 会回流成同 owner 的新会话，不落成文档区页签。
- 会话按 `goalId + role + conversationId` 归属；每 owner 最多 2 个、全局最多 4 个，
  超限先回收最久未活跃的空闲会话。

相关路径：

| 位置 | 是什么 |
| --- | --- |
| `src/learn/web/agentBrowser/runtime.ts` | 会话池、控制权、动作状态、viewport、guest 归属 |
| `src/learn/web/browserOps.ts` | `browser.*` 的会话模式与旧 docArea 兼容路径 |
| `src/components/learn/agent-team/AgentBrowserHost.tsx` | App 根部常驻的 webview 宿主 |
| `src/components/agent/panel/AgentBrowserPage.tsx` | 智能体面板的第三个「网页」页 / 视口 / 接管控制 |

## 相关路径

| 位置 | 是什么 |
| --- | --- |
| `src/agent/roleWork/types.ts` | role / work / host / chat 的调用契约（含 `refMessageIds` / `kind` / 错误码） |
| `src/agent/roleWork/inboundBody.ts` | work 入站正文的双区块渲染：`<referenced_user_messages>` + `<from_role>` |
| `src/agent/deliverySchema.ts` | `delivery` 的形状强校验（`DELIVERY_SCHEMA_INVALID`） |
| `src/agent/roleWork/registry.ts` | channels 与 works 的载入归一化、旧 subagent 迁移 |
| `src/agent/work/manager.ts` | work 生命周期、并发、注入、自动交付、`host.send` 三态 |
| `src/agent/work/runner.ts` | 一次 work 任务的 agent loop 与交付提取 |
| `src/learn/roleWork/channels.ts` | 来源戳、信封、通道过滤（`kind` / `origin` / `reply` 元信息行） |
| `src/learn/roleWork/origin.ts` | `activeOriginOf`：本轮该回谁（来源绑定，取代「最近一条入站通道」） |
| `src/learn/roleWork/dispatch.ts` | 入站落账、忙时排队、跳边界注入 |
| `src/learn/ops/chat.ts` | `chat.send` 三通道的宿主实现与 `FOREGROUND_ROUTE_MISMATCH` |
| `src/learn/ops/host.ts` | work → role 的回传（与 `manager.hostApi.send` 必须同构） |
| `src/learn/ai/myCapabilities.ts` | `<my_capabilities>`：由 API 面派生的第一人称能力自述 |
| `src/learn/ai/promptSections.ts` | role 三段装配：能力（pinned）→ 共同基座 → 角色分工 |
| `src/learn/ai/workBase.ts` | work 的角色无关执行纪律（含 `<web_search_policy>`） |
| `src/learn/ai/roleWorkGuide.ts` | role 的中文规程：对外一体性、原话透传、来源绑定、错误码 |
| `src/learn/ai/workSystem.ts` | work 的系统提示词（无人格） |
