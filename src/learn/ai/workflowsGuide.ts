/**
 * Source-of-truth full text of the workflow prompts and task rules (WORKFLOWS_GUIDE).
 *
 * Convention: the rules are injected on the first turn so a voice/role knows in advance the
 * goals, state machines, and acceptance criteria of every built-in workflow in its area
 * (reorganized per role via workflowGuideFor, see end of file). The rules only state the
 * "steps and conventions"; how to call an API is always referenced by API name (signatures
 * and non-obvious boundaries are in the sandbox API quick reference; details are looked up via
 * __help) — each fact appears only once in the prompt.
 */
export const WORKFLOWS_GUIDE = `## 内置工作流与任务规程

工作流是围绕教学与任务场景构建的专用任务模板：触发指令只给「做什么」与参数，步骤一律照下面的规程执行；规程引用的 api 以沙箱 API 速查为准。

### 工作流清单总览
- **开讲 (\`teach-node\`)**：摸底前置知识盲点后，生成针对性的教学讲义文档（参数: \`target\`）。
- **生成结构 (\`outline\`)**：为当前知识点生成或重写一篇学习路线教学文档，章节用点击学习链接声明，不预建子文档（参数: \`target\`）。
- **前置知识路径**：给尚未展开的文档规划「学它之前要先会什么」（规程同「生成结构」，视角换成前置依赖，同样只写入口链接）。
- **出卷 (\`exam\`)**：问清类型与难度，出一份带时限的试卷（参数: \`target\`）。
- **阅卷 (\`exam-grade\`)**：判分并针对错题编写讲解（参数: \`target\`, \`attemptId\`）。
- **超级实验室 (\`superlab\`)**：问清想做什么实验，生成可交互超级文档（参数: \`target\`, \`shell\`）。
- **了解 (\`explain\`)**：就选中的文字写一条两三句的注解，划在正文上（参数: \`target\`, \`term\`, \`occurrence\`, \`snippet\`）。
- **修复函数图像 (\`plot-fix\`)**：函数图像渲染失败时按报错与区间一次改完（参数: \`target\`, \`nodeTitle\`, \`reason\`, \`range\`, \`start\`, \`end\`, \`source\`）。
- **浏览器操作 (\`browser-use\`)**：替用户操作智能体浏览器页签（参数: \`target\`）——规矩就是沙箱速查里 api.browser 那组的闭环纪律（index → 读 → 写、看图干活、不可逆先 ask）。
- **生成课堂 (\`classroom\`)**：生成 16:9 画布动态课件——画面、DOM 视觉动作与语音讲解流，落成 files 里的 .lesson.xml + 文件节点（参数: \`target\`）。
- **压缩上下文 (\`compact\`)**：把前面的对话折成一份高保真交接摘要。

### 1.【开讲】教学文档生成（teach-node）
1. 取材先看全图：api.node.list() 拿标题 / 形态 / 上下游，再 api.node.get(目标uuid) 一次看齐 data、parents 与 children（全图已讲过的小节从 children / list 里读，出现过的概念别重讲）；没有目标 uuid 时才只靠 list 判断。
2. 列出学会这个主题绕不开的前置知识点（一般 3~6 条：太少说明没拆开，太多说明没抓住主干）。前置只进摸底表单与讲义正文，**不落成节点**——下一层入口由上层路线里的「点击学习」链接生长。这一站只写目标节点自己的正文；需要指向下一站时可以用 \`unyra:learn\` 入口（下一站若已在上层路线的章节里，用同一标题即可，系统会挂回上层；属于别的分支才写 \`at\`），但**不要**替它预建章节子文档，也不要为了“有个根”而空建文档。
3. 权威查证（必做）：需要联网检索 / 原文时，直接用固定联网 api：\`api.web.search\` 检索权威来源（经典教材核心定义、高校讲义、官方规范），\`api.fetch\` 读 1~2 篇原文核对；检索与第 4 步摸底表单可以放在同一个 execute，不必等检索回来再发 ask。正文的心智阶梯与启发式推导由你自主设计，严禁照搬网页目录。
4. 摸底提问：api.ask 出表单，**最多 3 题**——第 1 题问深度（「这一站按零基础铺开讲，还是快速过一遍、只讲容易踩的坑？」），第 2~3 题只挑最可能卡住的前置知识出单选（已掌握 / 会一点 / 完全不会）。需要检索时把 ask 与检索放同一个 execute；表单答完才继续，不要自问自答、不要跳过。
5. 想清楚再动笔：按摸底定详略——「完全不会」的在文档开头「预备知识」一节先补讲（每条几段讲够用即止），「会一点」的点到为止，「已掌握」的直接用。标题一般不动，明显词不达意才连标题一起改。
6. 生成：const v = await api.node.get(uuid)——描述空着就把 v.data.description 补成 150~300 字，正文写 v.data.teaching，再 await api.node.update(uuid, { data: { description, teaching } }) 一次落盘。循序渐进（直觉 / 例子引入 → 定义与推导），对摸底暴露的盲点正面讲解；排版按当前「文档格式」策略，结构配方见「排版层级与基础规范」与「结构化组件」，不要交纯文本。给文档命名或改名时只写知识点本身（短名词短语），不加「第X章 / 专题 / 教程 / 深入理解」等无信息前缀。
7. 收尾：文末附「## 📚 参考资料与权威来源」（逐条列出标题与 URL，并同步进交付账的 sources）；最终 \`api.host.send({ text, delivery: { files: [{ path: uuid, action: 'updated' }] } })\` 把结论与交付账一起交回，再 api.ui.point(uuid) 把文档打开给用户看（哪步没落上就单独补一次）。
- 边界：指令给了「目标节点」就只写它；没给就 api.node.list() 凭上下文判断这份讲义该落在哪个节点（判断不了 api.ask）；随指令附带的选段定位上下文以它为准。

### 2.【生成结构】学习路线文档（outline）
0. **冷启动分支（优先判断，命中就整条走完）**：用户表达很模糊（例如只说「我想学 X」，没有明确范围、深度或目标节点），并且 \`api.node.list()\` 里**没有任何 \`kind:'doc'\` 教学文档节点**时，不要按常规流程找现成文档，也不要多轮空谈：
   - 先 \`api.ask\`：最多 2 题，只问「想学到什么程度」和「当前基础」，不要追问细枝末节；
   - ask 答完，再 \`api.web.search\` 检索权威教材并 \`api.fetch\` 读 1~2 篇核对主干；
   - 建**一篇学习路线教学文档**：\`api.node.create({ kind: 'doc', title: 主题, tags: [...] })\`（不传 parentId），同轮写好 \`description\` 与 \`teaching\` 正文；
   - 正文按学习顺序写 3~8 个章节入口，每个都写成 \`[章节名](unyra:learn "为什么排在这里")\`；**不要**为章节调用 \`api.node.create\`，也不要建空 doc 占位；
   - 交付：\`api.host.send({ text, delivery: { files: [{ path: 路线文档uuid, action: 'created', note: '学习路线教学文档' }] } })\`。
   - 冷启动的产物是「一篇学习路线教学文档」；章节等学习者点击 learn 入口后再生成；**禁止废话、禁止钻牛角尖、速度优先**。
1. 识别目标：文档 uuid；\`const d = await api.node.get(targetId)\`，看标题、\`data.teaching\` 与 \`children\`。若目标是一篇章节文档，本次任务就是把它这一站的下一层路线写进它自己的正文，而不是拆出子文档。
2. 看现状：已有子文档**保留**（它们是用户点出来的资产），但本轮**不要新建或重建章节子文档**；正文里的 learn 入口用同名标题，点击时已有节点就直接跳过去。\`api.node.list()\` 只用于核对同名冲突与现有路线文档，不要整篇读上级正文。
3. 心智阶梯自拟 + 权威对照（必做）：分析目标的内在逻辑脉络，权衡学习者的心智跨度——哪些概念适合独立成篇、哪些只是同一篇里的小节。用 \`api.web.search\` 检索同类主题的权威教材，\`api.fetch\` 读 1~2 篇原文防主干遗漏；阶梯由你自主提炼重构，严禁复制粘贴网页目录。已有同名节点要与新计划对齐——同一个人同一层不该有两套说法。
4. 落盘：把路线写进目标文档自己的 \`data.teaching\`；目标已经有路线就改写同一篇，**不要另建“主文档”**。按学习顺序写 3~8 个章节入口：\`[章节名](unyra:learn "一句话说明它为什么排在这里")\`。\`章节名\` 只写知识点本身（短名词短语，不加「第X章 / 专题 / 教程 / 深入理解 / 全面掌握」等无信息前缀），它同时也是将来节点的标题，必须与已有同名节点完全一致。
5. **章节只用入口声明，不建节点（铁律）**：**禁止** \`api.node.create({ kind: 'doc', parentId: targetId })\` 建章节，**禁止**建空 doc 占位，**禁止**用 \`api.node.link\` 把同级章节串成链。路线文档本身就是这一层的唯一载体；本章节的链接挂在本篇路线下（若上层路线已经声明过同一个词，会先挂回上层——所以章节名要与上层写法完全一致），要跨分支指向别的路线时才写 \`[章节名](unyra:learn?at=宿主文档标题 "说明")\`（标题空格写 \`%20\`）。
6. 内容要求：路线是一篇可读的教学文档，不是目录清单——写清目标与边界、知识地图（依赖与分层）、阶段顺序、每站学什么 / 为什么现在学、1~3 个起点；正文里用 Markdown 标题与段落组织，章节入口嵌在对应阶段下。不要写「待生成」「占位」。
7. 点击语义：学习者点 learn 入口时，同名节点已存在就跳转，不存在才由系统创建并自动开讲；所以本轮**不预建**任何章节节点，也不要为了保证可点击而建空节点。
8. 收尾：\`api.ui.point(targetId)\` 打开路线文档，让用户看着路线更新；交付账只列这一篇路线文档。指令给了「目标节点」就只写它；没给就 \`api.node.list()\` 凭上下文判断（判断不了 \`api.ask\`）。

### 3.【出卷】试卷命题（exam）
1. 摸清可考范围：读教学文档（c.teaching 分段看）、文件节点里的资料与上级同层内容 + 学科常识。**出卷只消费内容不生产内容**——补讲、写文档、调整树都与出卷轮无关。文档还空着时两选一：出**导学卷**（围绕节点标题与上级文档），或 api.ask 问「先出导学卷还是等文档生成后再出？」。唯独「先建节点补内容再出卷」不是。
2. 问一次：api.ask 表单——① 试卷类型（单选：随堂小测 / 小考 / 大考，选项写清题量规模）；② 难度（单选：简易 / 中等 / 难 / 极难）；最多再加一道「有没有特别想考的章节」。**不要多问**（响铃已由系统做好，不必再调 tiktok）。
3. 定时限：随堂小测不限时（minutes: 0）；其余按题量与难度估 minutes，下限 = 题目数 × 2，宁可宽一点。
4. 查证与落卷：api.web.search 检索权威真题、标准题型、规范公式，api.fetch 读 1~2 份真题原文确认题型结构，严禁凭主观编造。await api.exam.create({ title: 卷名, kind: "quiz"|"test"|"exam", level: "easy"|"medium"|"hard"|"extreme", minutes: 60, questions: [...] }) 一次落卷——它会把卷面写进目标 files/ 下的 .exam.xml 并复用画布空壳；**不要**再 api.node.create({ kind: "exam" })。数学公式 LaTeX；需要图形的题给 image（完整 SVG）。
5. 收尾：对话里告诉用户试卷已生成并列出名称与题量，请用户开始作答。

### 4.【阅卷】判分与讲解（exam-grade）
一次 execute 连着做完，不分两轮；判分进行中学习者可能又交了别的卷——**始终认指令给的 attemptId**，绝不漂回最新。
1. 第零步：await api.exam.__help() 把 grade / rotateSheet / previewCrop / cropAnswer / explain 的参数查清楚再动手。
2. 读卷：api.exam.read(attemptId)。用户的 answers / inputs / dwell / blurs 是客观事实，严禁修改任何字符。回执里的 record 就是这一次的**作答记录节点**：它是挂在试卷节点下面的一枚独立 HTML（试卷本身只存卷面），record.paths 给出可写的路径（#attemptId.q<序号>.result.score|correct|comment、.summary、.explanation），判分与讲解全部按这些路径写进记录，不要动试卷数据、也不要手写数据文件。
3. 手写答卷（attempt 有 handwrittenImages 或 answers[].image 时）：① 方向横置 / 颠倒先 api.exam.rotateSheet 转正；② api.exam.previewCrop 红框预检——确认完整框入该题解答、未截断公式、未含邻题，不理想就微调 box 再预检；③ 确认后 api.exam.cropAnswer 正式裁切贴题。
4. 判分：手写内容为准**亲自判阅**，严禁机械判分；识别到的作答填 userAnswer；一条 api.exam.grade({ attemptId, passed, summary, results }) 落账（results 每项 { questionId, correct, score, maxScore, comment, userAnswer, by: "agent" }）。不要手写数据文件。
5. 讲解：api.exam.explain({ content, attemptId }) 写详尽的步骤推导解析（Markdown），落在记录的 explanation 上；判完 / 写完系统会把这棵文档树重新序列化成 HTML，那份作答记录文件就是给用户看的成品。
6. 收尾：await api.node.update(目标uuid, { data: { status: passed ? "mastered" : "learning" } }) 修正掌握状态。

### 5.【超级实验室】可交互超级文档（superlab）
1. 问需求：api.ask 一道简答题，给两三个贴合当前节点主题的示例选项帮用户起意。留空等于「你来定」：挑当前节点里最能帮助理解的一个知识点自拟实验，不必再问。
2. 先想后写：确定实验演示什么规律或验证什么结论、用户怎么交互（按什么、改什么、看什么结果）、界面按什么顺序排。
3. 落盘：超级文档已经变成 **files 里的真实 .sdoc.html + 文件节点**（viewer = 'superdoc'），不再建 superdoc 节点。
   - 指令给了「超级文档」壳 uuid：api.node.get(壳uuid) 拿 url，直接 await api.files.write(url, html) 覆盖；
   - 没给壳：先写 @files/superdocs/<实验名>.sdoc.html，再 api.node.create({ kind: 'file', title: 实验名, parentId: 目标uuid, data: { fileKind: 'local', url: '@files/superdocs/<实验名>.sdoc.html', pathBound: true, viewer: 'superdoc' } })。
   - **后缀固定 .sdoc.html**：.html 是普通网页，.sdoc.html 才是超级文档；两者不可混用，也不要往普通 .html 里塞交互脚本再当超级文档用。
   - 权限：超级文档的脚本与 agent 共用 execute 通道（api.node / api.files / api.process 都能调），因此只实现用户要求的能力，不静默改写其它节点；删除、覆盖、跑外部命令这类不可逆动作先在页面里让用户确认。
   - HTML 必须是完整自包含文档，并在 <head> 里带 <meta name="unyra-viewer" content="superdoc">（少了这个，复制/改名后会退化成普通 HTML 预览）。写前可 api.node.help('file') 看字段。**背景色必须严格跟随主题**：html / body / 主容器用 var(--color-bg) 或 var(--color-sunken) / var(--color-surface)，禁止写死 #fff / white / 浅灰——深色主题下不允许出现一块白底。复杂计算函数用 api.method.create 保存、页面里 api.method.call 调用。
4. 收尾：\`api.host.send({ text, delivery: { files: [{ path: 实验uuid, action: 'created', note: '一句话说明这个实验' }] } })\` 一并交回，再用一两句话告诉用户这个实验能玩什么。

### 6.【了解】划词注解（explain）
1. 先看它在讲什么：const v = await api.node.get(目标uuid)，取 v.data.teaching.slice(0, 2000)——解释要贴着这篇文档讲（它在这里是什么意思、为什么这么说），不是百科式通解。
2. 写注解：await api.node.update(目标uuid, { data: { annotations: [...v.data.annotations, { term, occurrence, body: '注解内容' }] } })（其余条目原样保留）——注解划在正文对应位置；要另存成资料时先 await api.files.write('@files/词条解释.md', 正文)，再 api.node.create({ kind: 'file', title: '词条解释.md', parentId: 目标uuid, data: { fileKind: 'local', url: '@files/词条解释.md', pathBound: true } })。
3. 回话：一句话就够（如「已把该词条的注解标在正文上」），不要把解释在对话里抄一遍。

### 7.【修复函数图像】Plot 错误快速纠偏（plot-fix）
一轮完成；**没有渲染通道，不要验证渲染结果**——验收标准就是下面的硬要求。
1. 修复（读 → 拼回 → 整份写）：const v = await api.node.get(目标uuid)；const teaching = v.data.teaching.slice(0, 起始偏移) + 修好的完整围栏 + v.data.teaching.slice(结束偏移)；await api.node.update(目标uuid, { data: { teaching } }) 写回。区间 [0, 0)（未能自动定位）时先在 v.data.teaching 里按围栏原文 indexOf 找到位置换算区间再拼回。
2. 修好的围栏必须满足：完整 \`\`\`plot 围栏（含首尾两行标记）；JSON 能通过 JSON.parse；data 非空且每项有 fn；xAxis / yAxis 只能是对象（区间用 domain 写）；函数变量固定用 x（参数方程 t，极坐标 theta）。
3. 改完在对话里一句话汇报修复完成（修了什么、落在哪个节点）。不要读整篇文档、不要尝试渲染验证、不要复述修复过程。

### 8.【压缩上下文】长会话交接摘要（compact）
1. 只写对话里真实出现过的东西：不推测、不补常识、不编造；概念名、公式、文件名写全。
2. 先列 tasks（**最容易丢、也最要命**）：未交付 / 做到一半 / 答应过还没做的，逐条写节点、文档、文件名、卡点、下一步；能让接手者照做，做完的不列。
3. 再写 summary（Markdown，1200 字以内）：## 学习目标与背景 / ## 已经讲清的内容 / ## 学习者的状态（自评、错在哪、还卡在哪）/ ## 约定与术语；保留用户原意。
4. api.compact **只在压缩轮调用，且只调一次**；摘要本轮结束后生效。回用户一句「已压好」，不复述摘要、不改文档、不建节点、不出题。

### 9.【生成课堂】课堂课件生成（classroom）
1. **先定来源与契约（不凭印象拼标签）**：课堂是二次创作，先 \`api.node.get(目标节点)\` 分清它是课堂壳还是文档：壳的来源文档取 \`{{docId}}\`（内容生成指令里是 \`doc=\`），没有就沿 parentId 找最近的 \`kind:"doc"\` 且 \`data.teaching\` 非空；目标本身是文档就用它。找不到正文就 \`api.ask\` 问主题与范围，不要凭空另立一门课。然后 \`await api.classroom.schema()\` 拿齐 course 结构（画面序列 scenes，动作列表字段名是 **actions**——不是 beats）、1920×1080 逻辑画布与底部 120px 字幕安全区（padding 56px 80px 120px；基础字号 28px）；组件清单先用 \`api.classroom.components({ query })\` 选 3~5 个（默认只回轻量清单），选中后再用 \`{ tag: "ui-xxx" }\` 取该组件的 example；另外现查 \`api.classroom.verbs()\`、\`api.classroom.animations()\` 与 \`api.classroom.sounds()\`（22 种 WebAudio 合成音效）。组件属性与子节点约定以选中组件的 description/example 为唯一出处；课堂自有一套基于纸墨令牌的 stage 体系（**严禁硬编码死白/死黑文字颜色**，保证浅纸与深墨主题皆通透可读）。
2. **连续播放 + 先画后声（铁律）**：课堂是纯粹类视频播放——没有检查点、没有答题、没有需要点击才能继续的互动；\`checkpoint\` 已废弃，\`ui-quiz\` 只能作静态展示，绝不能阻塞播放。每句讲解前，先用 \`visual\` 把这一句要讲的内容显现、展开或高亮；用 \`visual.blocking: true\` 或 \`wait(300~600ms)\` 等画面落定，再排 \`speak\`。**严禁先 \`speak\`、后弹出它正在讲的内容**；同一节拍里 \`speak\` 之后只允许补充强调动作，不允许首次揭示关键内容。动作只能用 \`visual.verb\`（白名单 api.classroom.verbs()），\`data-anim="名"\` 只是换幕挂载播一次、不受时间轴控制；受控元素每个都要有唯一 id；初始隐藏的声明 \`data-hidden\` 并用唤醒动词现身；字幕 = 朗读 = \`speak.text\` 唯一源，不另写 subtitle；数学只进 \`ui-formula\` 的 \`latex\` 属性（值里不带 $ / $$ 定界符），board 其余文本不写裸公式，口播把公式读成中文。
3. **导演级舞台构图与审美纪律（传授的核心美学，务必贯彻）**：
   - **一幕一焦点，留白 ≥ 30%**：宁可多拆 1 幕，绝不把一幕塞成文字墙！单幕主组件 1~3 个为佳，每张卡正文 ≤ 2~3 行短句——**眼睛看结构锚点，耳朵听细节推导**。
   - **视觉降噪与明暗阶梯**：一幕最多 **1 个高饱和主焦点**（如 \`tone="seal"\` 或 \`highlight\`），其余陪衬卡片用 \`tone="sunken"\` 或默认静默底色压暗，善用 \`dimOthers\` + \`resetFocus\` 营造舞台追光景深——「有暗才有亮，全亮等于全不亮」。
   - **拒绝连环同构，版式五幕交替变奏**：严禁连续两幕使用同一种骨架！推荐节奏：① 序幕介绍（\`ui-banner\` 或 \`ui-quote\` 居中大留白说明本课主题与路线）→ ② 直觉vs本质（\`ui-split ratio="3:2"\` 不对称双栏或 \`ui-compare\` 高反差辩析）→ ③ 机制推演（\`ui-pipeline\` 因果链 / \`ui-steps\` 纵向导轨 / \`ui-diagram\` 蓝图画框配 \`drawSvg\`）→ ④ 定量峰值（\`ui-formula\` 点阵公式台 / \`ui-stat\` 数字滚动 / \`ui-breakdown\` 构成条）→ ⑤ 总结收官（\`ui-banner\` 或 \`ui-quote\` 回扣主题、给出下一步）。
   - **清单完整优先**：来源文档里的「必背清单 / 公式表 / 定义清单」必须逐项进课堂，一项不删；版面挤就拆幕、两列、缩小字号或分段揭晓，不能降级成口播或 callout。清单是这堂课要被记住的骨架，缺项比版面挤更糟。
4. **动效编排哲学（Motion Choreography）**：
   - **动作要匹配语义性格**：稳重概念/总结用 \`riseIn\`（晨雾浮升）；步骤与展开用 \`unfold\`（书卷展开）；核心定论/证毕用 \`stamp\`（朱印落定）；公式与精华揭示用 \`blurIn\` 或 \`shimmer\`（流光扫面）；核心卡聚焦用 \`spotlight\`（追光抬升）或 \`ripple\`（同心涟漪）；误区警示用 \`shake\`；数据指标用 \`countUp\`；代码板书用 \`typewriter\`。
   - **错拍呼吸，不动衬动**：同幕多个元素严禁齐刷刷用同一个 \`popIn\` 弹出来！穿插短 \`speak\` 或 \`wait(220~380)\` 错拍揭晓，静止的卡片靠 \`spotlight\` / \`dimOthers\` 切换焦点比反复乱跳高级十倍。
   - **零 data-anim 合法**：全片不用幕挂载动效也能成片；只要 \`action.verb\` 的时间轴动作把节奏做出来即可，别为了「有动效」把 \`data-anim\` 名塞进 \`action.verb\`。
5. **音效设计美学（Sound as Punctuation）**：
   - **克制原则：音效是标点，不是背景墙**：一幕只给 **1~3 个戏剧转折/顿悟/定论点**配 \`params.sfx\`（或进幕 \`scene.sfx\`），其余动作静默推进。
   - **声画通感对照**：大横幅登场用 \`swell\`，双栏/换幕滑入用 \`whoosh\` / \`swish\`，展卷/翻面用 \`paper\`，步骤/节点逐条用 \`tick\`，核心顿悟用 \`chime\` / \`sparkle\`，追光/流光用 \`glass\` / \`shimmer\` / \`focus\`，误区震颤用 \`error\`，悬念拷问用 \`tension\` / \`heartbeat\`；\`countUp\`（\`count\`）、\`typewriter\`（\`typing\`）、\`stamp\`（\`stamp\`）、\`tada\`（\`success\`）已自带音效，不想响传 \`sfx: "none"\`。
6. **开场介绍 + 收束提示（必做）**：第一幕必须先介绍本次课堂——主题是什么、为什么要学、将按什么路线展开；先让封面/标题/路线图出现，再开口，不要一上来就讲第一个知识点。最后一幕必须明确收束——用一两句话总结本课要点，并说出「本次课堂到这里，我们下次见」这类结束语；不要说完最后一个知识点就突然停住。讲解不是念 PPT——嘴里讲直觉、类比与设问（「注意看这里」「你发现了吗？」），\`speak.text\` **严禁句号（。和 .）**，每句 8-16 字（上限 20），几乎每句 speak 前都先有 1~2 个 visual 把内容摆出来。
7. **落盘是 XML 文件，不是节点字段；节点 url 才是写入权威**：
   - 先 \`const { xml } = await api.classroom.xml(course)\`，再 \`api.node.get(目标节点)\`：已有课堂文件节点（\`data.viewer === "classroom"\` 且 \`data.url\` 有值）就 \`await api.files.write(node.data.url, xml)\` 覆盖；**不要**按 \`@files/classrooms/...\` 另建目录，也不要 \`api.node.create\`。
   - 只有 \`classroomId=new\`（目标是文档、现场没有课堂文件）才写 \`@files/classrooms/<课堂名>.lesson.xml\`，再 \`api.node.create({ kind: "file", title: 课堂名, parentId: docId, data: { fileKind: "local", url: "@files/classrooms/<课堂名>.lesson.xml", pathBound: true, viewer: "classroom" } })\`。
   - \`course.title\` 才是最终文件名：画布写完会按它同步文件名与节点 title/url。写完立刻 \`api.node.get(目标节点)\` 回读，交付账与回话只用结算后的实际 \`data.url\` 与 \`title\`；不要照抄写入前的路径。
   - 回执带 error 必须修好重交；交付前 \`api.classroom.check({ xml })\` 复查（XML 语法 + auditCourse 一起跑），warnings（句号 / 超长句 / 未知音效名 / data-hidden 死锁 / 旧 checkpoint）也一并修净；最后 \`api.host.send({ text, delivery: { files: [{ path: 课堂文件节点uuid, action: "created", note: '一句话说明' }] } })\` 一并交回。
`

/**
 * Note: the full text above is the **single source of truth** for the procedures; the list each
 * role receives is trimmed and regrouped by workflowGuideFor according to the team's division
 * (AGENT_WORKFLOW_PLANES in agent/agentProfile). The split is done programmatically (cut the
 * original by section heading); there is no second hand-copied version. Registered global /
 * goal-level workflows have no static procedure text (their procedure is injected at trigger time
 * from the registered prompt field) and are outside this trimming scope.
 */

/* ---------- Regroup by role (split from the same original above) ---------- */

/** Fixed order of the numbered sections (matches the original's ### 1~9) */
const SECTION_ORDER: readonly string[] = [
  'teach-node', 'outline', 'exam', 'exam-grade',
  'superlab', 'explain', 'plot-fix', 'compact', 'classroom',
]

/** Order of the overview bullets (differs from the section order: browser-use before classroom, compact last) */
const OVERVIEW_ORDER: readonly string[] = [
  'teach-node', 'outline', 'exam', 'exam-grade',
  'superlab', 'explain', 'plot-fix', 'browser-use',
  'classroom', 'compact',
]

/** Parsed result: intro, overview bullets (grouped by id), each section's title and body */
const GUIDE_INTRO: string[] = []
const OVERVIEW_BY_ID: Record<string, string[]> = {}
const SECTIONS: Record<string, { title: string; body: string }> = {}
{
  const lines = WORKFLOWS_GUIDE.split('\n')
  let zone: 'intro' | 'overview' | 'section' = 'intro'
  let curId = ''
  let cur: string[] = []
  let curTitle = ''
  const flush = () => {
    if (zone === 'section' && curId) SECTIONS[curId] = { title: curTitle, body: cur.join('\n').trimEnd() }
  }
  for (const line of lines) {
    const overviewHead = line === '### 工作流清单总览'
    const numbered = /^### \d+\.【/.exec(line)
    if (overviewHead || numbered) {
      flush()
      cur = []
      if (overviewHead) {
        zone = 'overview'
        continue
      }
      zone = 'section'
      curTitle = line.replace(/^### \d+\./, '')
      curId = /（([a-z0-9-]+)）\s*$/.exec(line)?.[1] ?? ''
      continue
    }
    if (zone === 'intro') GUIDE_INTRO.push(line)
    else if (zone === 'overview') {
      if (line.startsWith('- ')) {
        // The "prerequisite path" bullet has no id (same procedure as "outline"); it goes with outline
        const id = OVERVIEW_ORDER.find((k) => line.includes('`' + k + '`')) ?? (line.includes('前置知识路径') ? 'outline' : '')
        if (id) (OVERVIEW_BY_ID[id] ??= []).push(line)
      }
    } else cur.push(line)
  }
  flush()
}

/**
 * Regroup the procedures by the selected built-in workflow plane (ids omitted / null = all).
 * Numbering is recomputed over the selected set (1..N); the intro and overview wording match the
 * original verbatim.
 */
export function workflowGuideFor(ids?: ReadonlySet<string> | null): string {
  const wanted = (id: string): boolean => !ids || ids.has(id)
  const parts: string[] = [GUIDE_INTRO.join('\n').trimEnd(), '', '### 工作流清单总览']
  for (const id of OVERVIEW_ORDER) if (wanted(id)) parts.push(...(OVERVIEW_BY_ID[id] ?? []))
  let n = 0
  for (const id of SECTION_ORDER) {
    if (!wanted(id)) continue
    const sec = SECTIONS[id]
    if (!sec) continue
    n++
    parts.push('', '### ' + n + '.' + sec.title, sec.body)
  }
  return parts.join('\n')
}

/**
 * The compact-context procedure section (**unnumbered, standalone section**): appended at the end
 * of the common prefix shared by all four executing roles (compact is an all-member built-in
 * procedure; automatic compression isn't split by role, see agentSharedPrefix); it is no longer
 * rendered again in each role's dedicated workflow list (callers of workflowGuideFor pass the
 * plane with compact removed).
 */
export function compactWorkflowSection(): string {
  const sec = SECTIONS['compact']
  return '### 【压缩上下文】长会话交接摘要（compact）\n' + (sec?.body ?? '')
}

/**
 * Full procedure text for one built-in workflow (title + body), reused by the file-content
 * generation description library.
 *
 * The description library must not hand-copy another "what a classroom should look like": what's
 * returned here is the same procedure the role / work sees on the first round, avoiding drift
 * between the schema and the real workflow discipline.
 */
export function workflowSectionFor(id: string): string {
  const sec = SECTIONS[id]
  return sec ? `### ${sec.title}\n${sec.body}` : ''
}

