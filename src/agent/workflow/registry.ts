/**
 * Workflow registry: **owned by the Agent entity, registered into the content dispatcher
 * after load**.
 *
 * - Built-in workflows are determined by the base role and are read-only;
 * - User-added / modified workflows land directly in `AgentProfile.workflowDefs`, following
 *   the entity;
 * - There is no global definition table and no `workflowRefs` claim relationship;
 *   `workflowDispatcherIndex` registers each entity's held definitions into a "workflow id →
 *   owning Agent" lookup table.
 *
 * `BUILTIN_WORKFLOWS` is only each built-in role's default procedure plane, not a global
 * registry.
 */
import { AGENT_ROLE_IDS, baseVoiceOfAgent, isBuiltinAgentId, type AgentProfile, type AgentProfileId } from '../agentProfile'
import {
  normalizeWorkflowDefinition,
  normalizeWorkflowDefinitions,
  type WorkflowDefinition,
} from './types'

const TUTOR_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'learning-path',
    name: '学习路线规划',
    description:
      '仅当用户明确提出某个具体知识点 / 主题，并表达“想系统学、系统性学习、从头学、规划学习路线、带我入门”等长期学习意图时使用；闲聊、单题问答、临时解释或只要一段资料时不要触发。只生成一篇学习路线教学文档：章节以 `unyra:learn` 链接声明，不预建章节子文档；学习者点击链接时，已有同名节点就跳转，没有才创建并生成。',
    params: [
      {
        name: 'topic',
        description: '学习目标：用户提出的具体知识点或主题（不要写成泛泛的“学习”）',
      },
      {
        name: 'language',
        description: '讲解语言；可省略',
        default: '中文（zh-CN）',
      },
      {
        name: 'goal',
        description: '学习目标 / 用途（如应试、工作、兴趣入门）；可省略',
        default: '建立可执行的学习路线',
      },
      {
        name: 'dailyMinutes',
        description: '每天可投入的分钟数；可省略',
        default: 30,
      },
    ],
    todoList: [
      '一次装载：同轮并发 task.list / node.list / node.help("doc") / userInfo.get；**本批不要放 design**，组件查询见下一步；全部 await，读回 doc 的 createFields/updateFields，拓扑与字段规范写入 api.tmp，后续只读 tmp，禁止重复装载',
      '可选组件装载 + 摸底与调研：先看 api.design 是否存在：存在就单独 await design.component.list() 取本次要用的组件签名（不凑数全取），不存在就跳过、不重试；再按 {{language}}、目标「{{goal}}」、每日 {{dailyMinutes}} 分钟核对画像；用 web.search({ query, count: 5 }) 只取摘要（默认 contentMode:"snippet"），选定 1~3 篇再用 fetch 读 content，调研摘要落 api.tmp；最后只对真正缺失且影响结果的项发一次 ask，已有默认值不要重问',
      '一次落路线：先 node.list 找当前目标已承载路线的 doc（根节点或主题同名文档）：有就 node.update 同一篇，没有才 node.create 一篇 doc（title、tags 1~3 个、data.description、data.teaching）；正文按学习顺序写 3~8 个章节入口 [章节名](unyra:learn "为什么排在这里")；只建这一篇，禁止为章节 node.create、禁止建空占位；create 返回的 id/kind 就是断言依据',
      '轻量校验与修正：node.list 一次查同名冲突，并用 hasTeaching / teachingLength 确认路线正文非空；需要看正文原文再 node.get 一次（合计 2 次读）。核对每个章节都是 unyra:learn 入口、没有预建章节子文档或空占位、没有同名重复；只修必要字段，不重复回读同一节点',
      '收口与交付：交付「学习路线教学文档*1」；task.list 确认全部 todo 已 flag 后 task.submit，再用 host.send 交路线文档 id 与参考来源；明确告诉 role 章节要等学习者点击 learn 入口后才生成，不要在本轮预建或批量写章节正文',
    ],
  },
  {
    id: 'teach-doc',
    name: '生成教学文档',
    description:
      '为一个具体知识点写或重写一篇教学文档（讲义），不生成学习路线、不建章节树；用户说“开讲、写讲义、生成教学文档、系统讲讲这个知识点”时使用。若用户要的是长期学习路线，改用 learning-path。',
    params: [
      {
        name: 'topic',
        description: '教学主题：具体知识点或章节名（不要写成泛泛的“学习”）',
      },
      {
        name: 'docId',
        description:
          '目标文档节点 id；null / 省略 = 没有现成节点，work 先按标题/当前目标查重，有同名讲义就复用，没有才新建。不要把“null”当成文档 id。',
        optional: true,
      },
      {
        name: 'parentId',
        description:
          '新建时挂到哪个父节点 id；null / 省略 = 不指定父级，创建为目标顶层节点。新目标没有自动根，不要把“挂根”当默认。',
        optional: true,
      },
      {
        name: 'title',
        description: '新建或查重时使用的标题；null / 省略 = 用 topic。想写进某一章时同时给 parentId + title。',
        optional: true,
      },
      {
        name: 'language',
        description: '讲解语言；可省略',
        default: '中文（zh-CN）',
      },
      {
        name: 'goal',
        description: '学完要达到的效果；可省略',
        default: '能独立理解并运用这个知识点',
      },
      {
        name: 'depth',
        description: '讲解深度；可省略',
        default: '入门到能上手（先直觉与例子，再定义与推导）',
      },
    ],
    todoList: [
      '一次装载：同轮并发 task.list / node.list / node.help("doc") / userInfo.get；**本批不要放 design**，组件查询见下一步；全部 await，读回 doc 的 createFields/updateFields，结论写 api.tmp，禁止重复装载',
      '可选组件装载 + 定位与调研：先看 api.design 是否存在：存在就单独 await design.component.list() 取本次要用的组件，不存在就跳过、不重试；再按 docId={{docId}}（null=未指定，先查重），parentId={{parentId}}（null=不指定父级，目标没有自动根），title={{title}}（null=用 {{topic}}）定位：**docId 是 null / 空 / new 时不能直接新建**，先查重，用 node.list 找当前目标下标题与「{{title}}（未指定则 {{topic}}）」同名的教学文档，有就 node.get 一次复用并更新，没有才准备新建；给了 parentId 就核对父节点存在且不是别的目标；用 web.search({ query, count: 5 }) 只取摘要，选定 1~3 篇再用 fetch 读 content；按 {{language}}、目标「{{goal}}」、深度「{{depth}}」确定详略',
      '一次写透：新建走 node.create doc（title 优先 {{title}}，null 用 {{topic}}；parentId={{parentId}}，不是 null 才带上；null 就不带 parentId，建为目标顶层节点，**不要为了“挂根”另建根文档**；data.description 150~300 字、data.teaching 正文），已有节点直接 node.update 同一篇；正文按“直觉/例子引入 → 定义与推导 → 例题 → 常见误区 → 小结”展开，**不建章节节点**；标题避开空格与特殊字符，返回的 id/kind 就是断言',
      '轻量校验：只读一次成稿；doc 正文在 data.teaching，核对是否覆盖主题、有例子与来源、没有空段或占位符；只补必要缺口，不重复回读同一节点',
      '收口与交付：task.list 确认全部 todo 已 flag 后 task.submit，再用 host.send 交文档 id、标题与参考来源；明确说明这是单篇教学文档，没有展开章节结构，需要路线再单独规划',
    ],
  },
  {
    id: 'import-materials',
    name: '导入学习资料',
    description:
      '仅在用户明确给出资料来源（本地文件夹路径、文件路径或多行文件清单），并要求“导入资料 / 建资料库 / 把资料放进拓扑”时使用；普通阅读、总结、问答或只想打开一个文件时不要触发。做法是：先把来源原样复制进当前目标的 workspaces，再按目录结构建“资料库”根文档 + 目录子文档 + 每个文件的引用节点。',
    params: [
      {
        name: 'source',
        description: '资料来源：本地文件夹的绝对路径，或一个/多个文件的绝对路径（多个用换行分隔）',
      },
      {
        name: 'title',
        description: '资料库名称；可省略',
        default: '学习资料库',
      },
      {
        name: 'language',
        description: '文档与节点标题使用的语言；可省略',
        default: '中文（zh-CN）',
      },
      {
        name: 'keepStructure',
        description: '是否保留来源目录层级：yes 按目录分组；no 全部平铺到一个资料库文档下；可省略',
        default: 'yes',
      },
    ],
    todoList: [
      '一次装载与来源核对：同轮并发 task.list / node.list / node.help("doc") / node.help("file") / userInfo.get，全部 await。把 {{source}} 按换行拆成路径清单（也接受分号分隔），逐个 files.stat 判断是文件还是目录；只允许“一个目录”或“一个/多个文件”，不要传混合清单。目录用 files.list + files.stat 递归走完整个目录，把相对路径、是否目录、字节数、顶层分组与文件总数写进 api.tmp；文件清单则记下每个文件的绝对路径、文件名与字节数。只记目录结构，不读文件正文，不把内容塞进上下文。来源读不到只发一次 ask 要正确路径，不要猜。',
      '原样复制进 workspaces：目标根用 `@workspaces/imports/<安全短名>-<8位随机>`（标题去空格与非法字符，保证目录不存在；已存在就换后缀）。目录来源用一次 files.copy(来源, 目标根, { overwrite: false }) 递归复制（复制前不要预先建目标根，避免多套一层目录）；文件来源先 files.mkdir 目标根，再把每个文件复制成 `目标根/<原文件名>`，重名时用 `目标根/<序号>-<原文件名>` 区分。复制后用 files.stat 逐个确认顶层存在，并把“来源相对路径 → @workspaces/... 引用”的对照表写进 api.tmp。二进制、PDF、图片也走 files.copy，禁止逐个读文本再写回。',
      '建根文档与目录子文档：node.create doc 建「{{title}}」根文档（data.description 150~300 字，写清来源、目录数、文件数与用法；data.teaching 写一页资料库总览，包含目录树与“从哪个文件开始看”的建议）；再为每个顶层目录建一个 doc 子文档（parentId=根文档 id，title=目录名，data.description 写该目录是什么，data.teaching 写该目录的文件清单与阅读顺序）；根目录直接有文件或来源是多文件清单时补一个「根目录资料」子文档，keepStructure=no 时只建一个「资料库文件」子文档。所有章节都是 doc 子文档，直接挂在根文档或上级目录下；创建回执的 id/kind 就是断言，禁止建完再回读。',
      '建目录文档与文件引用节点：按 api.tmp 的目录结构，已建好的顶层目录子文档直接复用；嵌套子目录再建 doc（title=目录名，parentId=最近的上级目录文档 id，data.description 写该目录是什么，data.teaching 写该目录的文件清单与阅读顺序）。**图片先归并再建节点**：同一篇文章的连续图片 / 扫描页（如同一前缀 page-01、page-02，或同一目录下同一份讲义的散图）先用 `api.files.imagesToPdf({ images: 有序路径数组, output: "@workspaces/imports/.../<文章名>.pdf", title })` 合成一份文章级 PDF，再只为这个 PDF 建一个 file 节点；单张独立图片也合成单页 PDF，不建纯图片节点；原图保留在 workspaces 源目录，**禁止逐张图片建 file 节点**；一个目录含多篇文章就按文章各合成一份。然后为非图片文件逐个建 file 节点（title=文件名，parentId=所属目录文档 id，data.fileKind="local"，data.url=`@workspaces/imports/.../<相对路径>`）。keepStructure={{keepStructure}}；若为 no，所有 file 节点直接挂在「资料库文件」子文档下。文件节点只引用复制后的路径，不引用来源原路径。',
      '对账与收口：用一次 node.list 读取全部节点，统计根文档下的目录子文档数（含嵌套）与 file 节点数，file 节点总数必须与 api.tmp 的“逻辑资料数”一致（图片按文章组算一份 PDF，不按原图片张数）；再抽查 3~5 个 file 节点的 data.url 用 files.stat 确认可读。缺文件只补建缺的那几个，不重复建整棵树；不手写画布坐标，拓扑自动铺排。task.list 确认全部 todo 已 flag 后 task.submit，再用 host.send 交根文档 id、目录子文档 id、复制后的 workspaces 位置、目录数、逻辑资料数与来源路径；明确说明资料是“复制”不是移动，原目录未改动。',
    ],
  },
  {
    id: 'images-to-pdf',
    name: '图片转 PDF',
    description:
      '仅在用户提供的学习资料是**同一篇文章的散页图片 / 扫描件 / 截图**，或明确要求把零散图片整理成一份可阅读资料时使用。做法是：按阅读顺序把图片合成一份文章级 PDF，再只建一个 PDF 文件节点；不要逐张图片建节点。单张图片、无关图片合集或只需要看某张图时不要触发。',
    params: [
      {
        name: 'images',
        description: '同一篇文章的图片路径清单：绝对路径或 @files/@workspace 路径，多个用换行分隔；数组顺序就是 PDF 页序',
      },
      {
        name: 'title',
        description: '文章标题，同时作为 PDF 标题与文件节点标题；可省略',
        default: '图片资料',
      },
      {
        name: 'parentId',
        description: 'PDF 文件节点要挂到的父节点 uuid；可省略，省略时建独立文件节点',
        default: '（独立文件节点）',
      },
      {
        name: 'language',
        description: '文件节点标题与交付说明使用的语言；可省略',
        default: '中文（zh-CN）',
      },
    ],
    todoList: [
      '装载与分组：先 task.list / node.help("file") / userInfo.get；把 {{images}} 按换行拆开，逐个 files.stat 确认是图片文件，目录先 files.list。按文章分组：同一前缀的连续页、同一目录的同一份讲义归为一组；**一组只生成一个 PDF**。若用户给的图片明显属于多篇文章，按文章拆成多个 PDF；分不清就先 ask 一次，不要硬拼。把有序图片清单与输出路径写进 api.tmp。',
      '合成 PDF：用 `api.files.imagesToPdf({ images: 有序路径数组, output: "@files/<安全标题>.pdf", title: "{{title}}" })`；页序严格按 api.tmp，不要按目录遍历顺序重排。只支持 PNG/JPEG，遇到 WebP/GIF 先转格式。合成后用 files.stat 确认 PDF 字节数 > 0，pageCount 必须等于图片数；不要把每张图的 base64 或正文塞进上下文。',
      '只建一个文件节点：`api.node.create({ kind: "file", title: "{{title}}.pdf", tags: ["资料","PDF"], data: { fileKind: "local", url: "@files/<安全标题>.pdf" } })`，parentId 只有在拿到真实父节点 uuid 时才追加。**禁止**为原图逐张建 file 节点；没有合适父级时让 PDF 文件节点独立存在。已有同名节点先 node.search 复用/更新，不要重复建。',
      '收口与交付：node.list 抽查本轮只新增了 PDF 文件节点，没有新增图片节点；task.list 确认全部 todo 已 flag 后 task.submit，再用 host.send 交 PDF 路径、页数、文件节点 id 与“原图仅作源文件、未进拓扑”的说明。若发现用户之前已建过图片节点，只说明可清理，不擅自删除。',
    ],
  },
  {
    id: 'research',
    name: '联网调研',
    description: '围绕一个主题查证来源并产出可引用的结论。',
    params: [{ name: 'topic', description: '调研主题' }],
    todoList: [
      '拆解调研主题：{{topic}}',
      '检索并筛选权威来源',
      '逐篇读取原文、核对关键事实',
      '汇总结论、分歧与可引用来源',
    ],
  },
  {
    id: 'fix-render',
    name: '修复内容渲染',
    description: '定位指定文档的解析 / 渲染失败并修到可正常显示。',
    params: [{ name: 'docId', description: '需要修复的文档节点 id' }],
    todoList: [
      '读取文档 {{docId}} 并复现渲染失败',
      '定位失败内容的最小片段与语法原因',
      '修复 {{docId}} 的正文并重新渲染',
      '回归检查其它图表与公式没有被改坏',
    ],
  },
]

const DISPATCHER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'dispatch',
    name: '任务分派',
    description: '把一个目标拆成可执行步骤并派给合适的 role / work。',
    params: [{ name: 'goal', description: '要完成的目标描述' }],
    todoList: [
      '拆解目标：{{goal}}',
      '确认需要哪些 role / work 承接',
      '逐项派活并记录承接者',
      '汇总各承接者回传并核对交付',
    ],
  },
]

const EXAMINER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'exam-paper',
    name: '生成试卷',
    description:
      '按一份教学文档出卷：先读文档与题型契约，再检索权威题型，最后一次性落卷并自检。文档空着时优先出导学卷；补讲、写文档不是出卷轮的事。',
    params: [
      { name: 'docId', description: '出卷依据的文档节点 id' },
      {
        name: 'count',
        description: '总题量；未给 objectiveCount / subjectiveCount 时用它。可省略',
        default: 10,
      },
      {
        name: 'objectiveCount',
        description: '客观题数量（single / multiple / truefalse 合计）；给了就按它，不用 count 猜；可省略',
        optional: true,
        default: null,
      },
      {
        name: 'subjectiveCount',
        description: '主观题数量（fill / short 合计）；给了就按它，不用 count 猜；可省略',
        optional: true,
        default: null,
      },
      {
        name: 'examKind',
        description: '试卷类型：quiz 随堂小测 / test 小考 / exam 大考；可省略',
        default: 'test',
      },
      {
        name: 'level',
        description: '难度：easy / medium / hard / extreme；可省略',
        default: 'medium',
      },
      {
        name: 'focus',
        description: '重点覆盖的知识点或章节；可省略',
        default: '覆盖文档核心知识点与易错点',
      },
      {
        name: 'language',
        description: '题目语言；可省略',
        default: '中文（zh-CN）',
      },
      {
        name: 'minutes',
        description: '时限；可省略，auto 表示按题量与难度估算（quiz 恒为 0）',
        default: 'auto',
      },
      {
        name: 'examId',
        description: '已有空白试卷节点 id；没有现成节点时省略',
        default: 'new（没有空白试卷壳时新建并挂到 docId 下）',
      },
    ],
    todoList: [
      '一次装载：同轮并发 task.list / node.list / node.get({{docId}}) / node.help("exam") / userInfo.get；全部 await，读文档 data.teaching 的分段结构与 children，读回 exam 的 createFields/updateFields 与题目 JSON 契约；只把可考知识点、题型契约写入 api.tmp，禁止重复读文档',
      '命题方案与查证：按「{{focus}}」、客观题 {{objectiveCount}} 道 + 主观题 {{subjectiveCount}} 道（都为 null 时才用 {{count}} 题）、{{examKind}}、{{level}}、{{language}} 定题型/分值/覆盖；文档空着时优先出导学卷，只有无法判断范围才发一次 ask；用 web.search({ need_content: true }) 查权威真题与规范题型，fetch 只抓 1~2 份选定 URL 并读 content，题目与答案先写进 api.tmp',
      '一次落卷：同一段代码按**实际题数**（objectiveCount + subjectiveCount，未给才用 count）算好 minutes（auto 按题量与难度估，quiz 恒 0，非 quiz 不低于实际题数×2），examId 为 new 时 node.create exam（title、parentId={{docId}}、data.examKind/level/minutes/questions），已有壳直接 node.update；创建返回的 id/kind 即断言，禁止 create 后再 update 两步走',
      '本地自检：不靠回读节点；核对题型数量与 objectiveCount / subjectiveCount 一致（未给时总数为 {{count}}）、每题有题干/答案/解析/分值、无重复题、重点覆盖「{{focus}}」、数学公式用 LaTeX、需图形题给完整 SVG；只修失败项，最多一次修正后收口',
      '收口与交付：task.list 确认全部 todo 已 flag 后 task.submit，再用 host.send 交试卷 id、卷名、题型、题量、难度与时限；提醒学习者开始作答，不在对话里抄整份题目',
    ],
  },
  {
    id: 'exam-grade',
    name: '阅卷',
    description:
      '对一次已提交的作答判分并写错题讲解。判分始终认指令给定的 attemptId，绝不漂回最新一次作答；只改评价层，不碰用户作答事实。',
    params: [
      { name: 'attemptId', description: '要判分的作答记录 id；必须精确传入' },
      {
        name: 'standard',
        description: '判分尺度；可省略',
        default: '按点给分：关键步骤对就得分，不因努力放水，也不为显严格挑刺',
      },
      {
        name: 'language',
        description: '评语与讲解语言；可省略',
        default: '中文（zh-CN）',
      },
    ],
    todoList: [
      '一次装载：同轮并发 task.list / exam.__help() / exam.read({ attemptId: {{attemptId}}, limit: 30 }) / node.list；全部 await，读清题目、用户作答、attempt 状态与历次记录；若回执带 questionPage.nextOffset，必须用同一个 attemptId 继续 exam.read 读完所有页再判分；把 answers / inputs / dwell / blurs 当只读事实，严禁改写任何字符',
      '手写答卷转正与裁切：只有 attempt 带手写图时才做——先 rotateSheet 转正，再 previewCrop 红框预检（不漏题干、不截公式、不带邻题），确认后 cropAnswer 贴题；没有手写图就跳过，禁止机械判分',
      '判分落账：逐题按「{{standard}}」给 correct/score/maxScore/comment/userAnswer，一条 exam.grade({ attemptId: {{attemptId}}, passed, summary, results }) 落账；每项 comment 写清得分或失分依据，by 用 agent，不要手写数据文件',
      '错题讲解：exam.explain({ attemptId: {{attemptId}}, content }) 写 Markdown 讲解，按题号讲“错在哪一步 → 正确思路 → 下次怎么避免”，语言用 {{language}}；只解释，不替用户改答案',
      '收口与交付：task.list 确认全部 todo 已 flag 后 task.submit，再用 host.send 交总分、通过与否、最需巩固的 2~3 个知识点与讲解落点；明确说明判分对象是 {{attemptId}}',
    ],
  },
]

const DESIGNER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'classroom',
    name: '生成课堂',
    description:
      '把一篇教学文档设计成 16:9 视频化课堂：先读文档与课堂契约，再按一幕一焦点的导演脚本落盘，最后用 classroom.check 收口。课堂是连续类视频播放，没有检查点或需要点击才能继续的互动。用户要“生成课堂 / 课堂视频 / 把这节做成能播放的课”时使用。',
    params: [
      { name: 'docId', description: '课堂依据的教学文档节点 id，不是课堂壳；只拿到课堂文件节点时，沿 parentId 向上找最近的 doc' },
      {
        name: 'classroomId',
        description: '已有课堂文件节点 id（kind:"file" + viewer:"classroom"）；没有现成课堂时省略',
        default: 'new（没有现成课堂文件节点时新建并挂到源文档下）',
      },
      {
        name: 'goal',
        description: '课堂要解决的学习难点；可省略',
        default: '让学习者完整看懂一个知识点',
      },
      {
        name: 'sceneCount',
        description: '画面数；可省略',
        default: 6,
      },
      {
        name: 'language',
        description: '字幕与讲解语言；可省略',
        default: '中文（zh-CN）',
      },
    ],
    todoList: [
      '装载：同轮并发 task.list / node.get({{docId}}) / node.help("file") / userInfo.get；classroom.schema() 单独取一次（大对象）；classroom.components({ query }) 只选 3~5 个，选中后再 { tag } 取 example，不拉全量；verbs / animations / sounds 各取一次；docId 必须是 kind:"doc" 且 data.teaching 非空的真文档——若它等于课堂壳/文件节点，先顺 parentId 向上找最近 doc 再读；classroomId 不是 new 时 node.get 它拿 data.url，再 files.read 读现有 XML；契约与文档摘要写 api.tmp；不重复装载',
      '导演脚本：按「{{goal}}」、{{sceneCount}} 幕、{{language}} 设计 5~7 幕——第一幕必须先介绍本次课堂的主题、目的与路线，最后一幕必须总结并明确说「本次课堂到这里」，不能直接开讲或突然结束；每幕只留 1 个焦点、留白≥30%、相邻幕版式不重复；每幕 1~3 个主组件，每句 speak 前先用 visual 显现/展开/高亮它要讲的内容（必要时 blocking:true 或 wait 300~600ms 等画面落定），严禁先说话再弹出内容；speak 短句无句号，visual 动作只从 verbs 选，data-anim 只用于换幕入场，音效全片 3~8 个即可；课堂连续播放，禁止 checkpoint、答题、点击继续或任何会卡进度的互动；来源文档的必背清单 / 公式表 / 定义清单逐项进课堂，不删项、不降级，挤就拆幕或两列；零 data-anim 合法，不要为了「有动效」把 data-anim 名当 action.verb；脚本先写 api.tmp，不落盘',
      '一次落盘：同一段代码构建完整 course → `const { xml } = await api.classroom.xml(course)`；先 node.get 目标：已有课堂文件节点就 `files.write(它的 data.url, xml)`，不按模板另建目录；classroomId 为 new 才 `files.write("@files/classrooms/<课堂名>.lesson.xml", xml)` 并 `node.create({ kind: "file", title, parentId: "{{docId}}", data: { fileKind: "local", url: "@files/classrooms/<课堂名>.lesson.xml", pathBound: true, viewer: "classroom" } })`；文件名最终由 XML 的 course.title 决定，画布会改名并同步节点 url/title——写入回执顶层的 url 就是改名后的权威路径（sync.renamed 标明这次改没改名），校验与交付都用它，不要再用写入时的 path；随后立即 `classroom.check({ xml })`；禁止 node.create("classroom")',
      '按体检回执修：只针对 check 的 errors / warnings 修 XML 里必要字段（动词白名单、元素 id、data-hidden 死锁、字幕句号、超长句、未知音效名、无动效画面），最多一次 files.write + 一次 check；不要整份重写，也不要回读整篇文档',
      '收口与交付：task.list 确认全部 todo 已 flag 后 task.submit，再用 host.send 交课堂文件节点 id、标题、幕数、回读后的 XML 实际路径、开场/收束说法与来源；说明这是连续播放的视频化课堂，不判分、没有点击继续，可导出 MP4',
    ],
  },
  {
    id: 'superdoc',
    name: '生成超级文档',
    description:
      '把知识点、实验或可视化想法做成一份自包含、可交互的 HTML 超级文档；用户要“超级实验室 / 可操作演示 / 互动模拟 / 生成超级文档”时使用。不是普通讲义，产物必须能点、能改、能看反馈。',
    params: [
      {
        name: 'topic',
        description: '超级文档要演示 / 验证的主题',
      },
      {
        name: 'docId',
        description: '挂载目标节点 id；没有挂载目标时省略',
        default: 'new（没有挂载目标时单独建，仍要能打开）',
      },
      {
        name: 'superdocId',
        description: '已有超级文档文件节点 id；没有现成壳时省略',
        default: 'new（没有现成超级文档文件节点时新建）',
      },
      {
        name: 'goal',
        description: '用户玩完要观察到 / 学会什么；可省略',
        default: '让学习者亲手操作并观察规律',
      },
      {
        name: 'language',
        description: '界面文案语言；可省略',
        default: '中文（zh-CN）',
      },
    ],
    todoList: [
      '一次装载：同轮并发 task.list / node.list / node.help("file") / method.list() / userInfo.get；**本批不要放 design**，组件查询见下一步；docId 不是 new 时再 node.get({{docId}}) 读一次上下文；superdocId 不是 new 时 node.get 它拿 url，再 files.read 读现有 HTML；全部 await，读清文件节点 viewer=superdoc 的字段、主题变量、字符上限与已有函数，只记录本次要用的部分，结论写 api.tmp',
      '可选组件装载 + 交互设计与查证：先看 api.design 是否存在：存在就单独 await design.component.list() 取本次要用的组件，不存在就跳过、不重试；再围绕「{{topic}}」定“用户按什么、改什么、看到什么反馈、验证什么规律”；需要真实数据或科学规律时先用 web.search({ need_content: true }) 查证，fetch 1~2 篇并读 content；界面按操作顺序排，状态变化要可见，不堆装饰；脚本与数据先写 api.tmp',
      '一次落盘：先 method.create 保存复杂计算函数，再拼完整自包含 HTML（≤120000 字符，禁止引用外部 http/https 资源，html/body/主容器用 var(--color-bg)/var(--color-sunken)/var(--color-surface) 跟随主题，`<head>` 必须带 `<meta name="unyra-viewer" content="superdoc">`）；superdocId 为 new 时先 files.write("@files/superdocs/<主题>.html", html)，再 node.create({ kind: "file", title, parentId: "{{docId}}", data: { fileKind: "local", url: "@files/superdocs/<主题>.html", pathBound: true, viewer: "superdoc" } })；已有文件节点直接 files.write 它的 url；禁止 node.create("superdoc")',
      '本地自检：不靠 node.get 回读；核对 html 非空、长度≤120000、无外链、viewer meta 存在、主题变量齐全、按钮只调 api.method.call / api.node 且函数已存在、初始状态可交互；只修失败项，最多一次修正后收口',
      '收口与交付：task.list 确认全部 todo 已 flag 后 task.submit，再用 host.send 交超级文档文件节点 id、标题、HTML 路径、怎么玩（2~3 步）与参考来源；说明它是可交互 HTML 文件，不是静态讲义',
    ],
  },
]

const BUILTIN_WORKFLOWS: Partial<Record<AgentProfileId, WorkflowDefinition[]>> = {
  tutor: TUTOR_WORKFLOWS,
  dispatcher: DISPATCHER_WORKFLOWS,
  examiner: EXAMINER_WORKFLOWS,
  designer: DESIGNER_WORKFLOWS,
}

/* ---------- workflows owned by the Agent entity ---------- */

/** The registry depends only on the profile table, avoiding pulling the whole AgentSettings in and forming a cycle */
export interface WorkflowSettingsLike {
  profiles?: Record<string, AgentProfile | undefined>
}

/**
 * One Agent's built-in workflow plane: determined by its base role (external agents reuse the
 * same one). Built-in definitions are read-only, no longer enter a global table, and need no
 * claiming.
 */
export function builtinWorkflowsOfVoice(voice: AgentProfileId): WorkflowDefinition[] {
  return (BUILTIN_WORKFLOWS[voice] ?? [])
    .map((w) => normalizeWorkflowDefinition(w))
    .filter((w): w is WorkflowDefinition => !!w)
}

/** All workflows currently held by (and indexable by the dispatcher for) one Agent: built-in + entity-owned */
export function workflowsOfAgent(settings: WorkflowSettingsLike, agentId: string): WorkflowDefinition[] {
  const profile = settings.profiles?.[agentId]
  const voice = baseVoiceOfAgent(agentId, profile)
  // External Agents start blank on creation: they do not inherit the base role's built-in workflows such as tutor, keeping only what they create themselves
  const builtin = !isBuiltinAgentId(agentId) ? [] : builtinWorkflowsOfVoice(voice)
  const own = normalizeWorkflowDefinitions(profile?.workflowDefs)
  const byId = new Map(builtin.map((w) => [w.id, w]))
  for (const def of own) byId.set(def.id, def)
  return [...byId.values()]
}

export function findWorkflowOfAgent(
  settings: WorkflowSettingsLike,
  agentId: string,
  id: string,
): WorkflowDefinition | null {
  const wanted = id.trim()
  if (!wanted) return null
  return workflowsOfAgent(settings, agentId).find((w) => w.id === wanted) ?? null
}

/** Entity-owned workflows (excluding the built-in plane), for the settings page to edit / delete */
export function ownWorkflowsOfAgent(settings: WorkflowSettingsLike, agentId: string): WorkflowDefinition[] {
  return normalizeWorkflowDefinitions(settings.profiles?.[agentId]?.workflowDefs)
}

/** Agent ids participating in the index: built-in roles first, external entities after by profile key */
export function registeredAgentIds(settings: WorkflowSettingsLike): string[] {
  const out: string[] = [...AGENT_ROLE_IDS]
  for (const id of Object.keys(settings.profiles ?? {})) {
    if (!out.includes(id)) out.push(id)
  }
  return out
}

export interface WorkflowIndexEntry {
  definition: WorkflowDefinition
  /** The Agent entity holding this workflow */
  agentId: string
}

/**
 * Content dispatcher's workflow index: workflows hang on Agent entities; after settings load,
 * they are registered per entity, building an "workflow → holder" lookup table by id. There
 * is no claiming and no global ownership: one id is held by the Agent registered first
 * (built-in role order comes first); later registrations do not overwrite already indexed
 * entries.
 */
const dispatcherIndexes = new WeakMap<object, Map<string, WorkflowIndexEntry>>()

export function workflowDispatcherIndex(settings: WorkflowSettingsLike): Map<string, WorkflowIndexEntry> {
  const cached = dispatcherIndexes.get(settings as object)
  if (cached) return cached
  const index = new Map<string, WorkflowIndexEntry>()
  for (const agentId of registeredAgentIds(settings)) {
    for (const definition of workflowsOfAgent(settings, agentId)) {
      if (!index.has(definition.id)) index.set(definition.id, { definition, agentId })
    }
  }
  dispatcherIndexes.set(settings as object, index)
  return index
}

/** External trigger finds the handling Agent by index; returns null when unregistered */
export function agentOwningWorkflow(settings: WorkflowSettingsLike, workflowId: string): string | null {
  const wanted = workflowId.trim()
  if (!wanted) return null
  return workflowDispatcherIndex(settings).get(wanted)?.agentId ?? null
}
