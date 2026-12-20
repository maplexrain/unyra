/**
 * English dictionary slice for built-in workflow display metadata.
 * Prompt bodies (todoList) and agent-facing definitions stay in English in the registry;
 * these entries localize only the names, descriptions, and parameter descriptions shown in the UI.
 */
const dict: Record<string, string> = {
  // ---------- Workflow names ----------
  '学习路线规划': 'Learning path planning',
  '生成教学文档': 'Generate teaching document',
  '导入学习资料': 'Import study materials',
  '图片转 PDF': 'Images to PDF',
  '联网调研': 'Web research',
  '修复内容渲染': 'Fix content rendering',
  '任务分派': 'Task dispatch',
  '生成试卷': 'Generate exam paper',
  '阅卷': 'Grade exam',
  '生成课堂': 'Generate classroom',
  '生成超级文档': 'Generate super document',
  '生成文件内容': 'Generate file content',

  // ---------- Workflow descriptions ----------
  '仅当用户明确提出某个具体知识点 / 主题，并表达“想系统学、系统性学习、从头学、规划学习路线、带我入门”等长期学习意图时使用；闲聊、单题问答、临时解释或只要一段资料时不要触发。只生成一篇学习路线教学文档：章节以 `unyra:learn` 链接声明，不预建章节子文档；学习者点击链接时，已有同名节点就跳转，没有才创建并生成。':
    'Use only when the user names a concrete knowledge point / topic and expresses a long-term learning intent such as "want to study systematically, plan a learning path, learn from scratch, guide me in"; do not trigger for chitchat, single-question Q&A, temporary explanations, or just wanting a piece of material. Produce only one learning-path teaching document: chapters are declared with `unyra:learn` links; do not pre-create chapter subdocuments — when the learner clicks a link, jump to an existing same-named node, or create and generate it only if none exists.',
  '为一个具体知识点写或重写一篇教学文档（讲义），不生成学习路线、不建章节树；用户说“开讲、写讲义、生成教学文档、系统讲讲这个知识点”时使用。若用户要的是长期学习路线，改用 learning-path。':
    'Write or rewrite one teaching document (handout) for a concrete knowledge point; do not generate a learning path or build a chapter tree; use when the user says "teach it, write a handout, generate a teaching document, explain this knowledge point systematically". If the user wants a long-term learning path, use learning-path instead.',
  '仅在用户明确给出资料来源（本地文件夹路径、文件路径或多行文件清单），并要求“导入资料 / 建资料库 / 把资料放进拓扑”时使用；普通阅读、总结、问答或只想打开一个文件时不要触发。做法是：先把来源原样复制进当前目标的 files 文件区（`@files/imports/...`），再按目录结构建“资料库”根文档 + 目录子文档 + 每个文件的引用节点。':
    'Use only when the user explicitly provides a material source (local folder path, file path, or multi-line file list) and asks to "import materials / build a library / put materials into the topology"; do not trigger for ordinary reading, summarizing, Q&A, or just opening one file. Approach: copy sources verbatim into the current goal\'s files area (`@files/imports/...`), then build a "library" root doc + directory subdocs + one reference node per file according to the directory structure.',
  '仅在用户提供的学习资料是同一篇文章的散页图片 / 扫描件 / 截图，或明确要求把零散图片整理成一份可阅读资料时使用。做法是：按阅读顺序把图片合成一份文章级 PDF，再只建一个 PDF 文件节点；不要逐张图片建节点。单张图片、无关图片合集或只需要看某张图时不要触发。':
    'Use only when the study material provided by the user consists of scattered page images / scans / screenshots of the same article, or the user explicitly asks to organize loose images into one readable document. Approach: combine images in reading order into one article-level PDF, then create only one PDF file node — never one node per image. Do not trigger for a single image, an unrelated image collection, or when the user just wants to view one image.',
  '围绕一个主题查证来源并产出可引用的结论。': 'Investigate sources around a topic and produce citable conclusions.',
  '定位指定文档的解析 / 渲染失败并修到可正常显示。':
    'Locate parse / render failures in the specified document and fix them until it displays normally.',
  '把一个目标拆成可执行步骤并派给合适的 role / work。':
    'Break a goal into executable steps and assign them to suitable roles / works.',
  '按一份教学文档出卷：先读文档与题型契约，再检索权威题型，最后一次性落卷并自检。文档空着时优先出导学卷；补讲、写文档不是出卷轮的事。':
    'Create an exam from a teaching document: first read the document and question-type contract, then look up authoritative question types, then write the whole paper in one pass and self-check. If the document is empty, prefer a diagnostic paper; re-teaching or writing documents is not this exam round\'s job.',
  '对一次已提交的作答判分并写错题讲解。判分始终认指令给定的 attemptId，绝不漂回最新一次作答；只改评价层，不碰用户作答事实。':
    'Grade one submitted attempt and write explanations for wrong answers. Grading always uses the attemptId given by the instruction and never drifts to the latest attempt; modify only the evaluation layer, never the user\'s answer facts.',
  '把一篇教学文档设计成 16:9 视频化课堂：先读文档与课堂契约，再按一幕一焦点的导演脚本落盘，最后用 classroom.check 收口。课堂是连续类视频播放，没有检查点或需要点击才能继续的互动。用户要“生成课堂 / 课堂视频 / 把这节做成能播放的课”时使用。':
    'Design a teaching document into a 16:9 video-style classroom: first read the document and classroom contract, then write a director script with one focus per scene, and finally close with classroom.check. A classroom plays as continuous video, with no checkpoints or interactions requiring clicks to continue. Use when the user asks to "generate a classroom / classroom video / make this lesson playable".',
  '把知识点、实验或可视化想法做成一份自包含、可交互的 HTML 超级文档；用户要“超级实验室 / 可操作演示 / 互动模拟 / 生成超级文档”时使用。不是普通讲义，产物必须能点、能改、能看反馈。':
    'Turn a knowledge point, experiment, or visualization idea into a self-contained interactive HTML super document; use when the user asks for "a super lab / operable demo / interactive simulation / generate a super document". Not an ordinary handout — the artifact must be clickable, editable, and show feedback.',
  '按已登记的文件内容生成说明为空文件节点生成内容：读说明规范、写回同一个文件、校验后再交付。文件节点点击内容生成派发时使用。':
    'Generate content for an empty file node from its registered content-generation spec: read the spec guide, generate and write back to the same file, validate, then deliver. Use when a file node content-generation action is dispatched.',

  // ---------- Parameter descriptions ----------
  '学习目标：用户提出的具体知识点或主题（不要写成泛泛的“学习”）':
    'Learning target: the concrete knowledge point or topic raised by the user (not a vague "study")',
  '讲解语言；默认跟随用户画像；可省略': 'Explanation language; defaults to the language in the user profile',
  '讲解语言；可省略': 'Explanation language; optional',
  '学习目标 / 用途（如应试、工作、兴趣入门）；可省略':
    'Learning goal / purpose (e.g. exams, work, hobby); optional',
  '每天可投入的分钟数；可省略': 'Minutes available per day; optional',
  '教学主题：具体知识点或章节名（不要写成泛泛的“学习”）':
    'Teaching topic: a concrete knowledge point or chapter name (not a vague "study")',
  '目标文档节点 id；null / 省略 = 没有现成节点，work 先按标题/当前目标查重，有同名讲义就复用，没有才新建。不要把“null”当成文档 id。':
    'Target document node id; null / omitted = no existing node, so the work first checks by title/current goal for duplicates, reusing a same-named handout if present, otherwise creates a new one. Do not treat "null" as a document id.',
  '新建时挂到哪个父节点 id；null / 省略 = 不指定父级，创建为目标顶层节点。新目标没有自动根，不要把“挂根”当默认。':
    'Parent node id to attach to when creating; null / omitted = no parent specified, create as a top-level node of the goal. A new goal has no automatic root — do not assume "attach to root".',
  '新建或查重时使用的标题；null / 省略 = 用 topic。想写进某一章时同时给 parentId + title。':
    'Title used when creating or checking duplicates; null / omitted = use topic. To write into a specific chapter, pass parentId + title together.',
  '学完要达到的效果；可省略': 'Outcome after finishing; optional',
  '讲解深度；可省略': 'Explanation depth; optional',
  '资料来源：本地文件夹的绝对路径，或一个/多个文件的绝对路径（多个用换行分隔）':
    'Material source: absolute path of a local folder, or absolute path(s) of one/multiple files (separate multiple with newlines)',
  '资料库名称；可省略': 'Library name; optional',
  '文档与节点标题使用的语言；可省略': 'Language for document and node titles; optional',
  '是否保留来源目录层级：yes 按目录分组；no 全部平铺到一个资料库文档下；可省略':
    'Whether to keep source directory hierarchy: yes groups by directory; no flattens everything under one library document; optional',
  '同一篇文章的图片路径清单：绝对路径或 @files 路径，多个用换行分隔；数组顺序就是 PDF 页序':
    'List of image paths for the same article: absolute paths or @files paths, separate multiple with newlines; array order is PDF page order',
  '文章标题，同时作为 PDF 标题与文件节点标题；可省略':
    'Article title, used as PDF title and file node title; optional',
  'PDF 文件节点要挂到的父节点 uuid；可省略，省略时建独立文件节点':
    'Parent node uuid for the PDF file node; optional — omit to create a standalone file node',
  '文件节点标题与交付说明使用的语言；可省略': 'Language for file node title and delivery notes; optional',
  '调研主题': 'Research topic',
  '需要修复的文档节点 id': 'Document node id to fix',
  '要完成的目标描述': 'Description of the goal to accomplish',
  '出卷依据的文档节点 id': 'Document node id serving as the exam basis',
  '总题量；未给 objectiveCount / subjectiveCount 时用它。可省略':
    'Total question count; used when objectiveCount / subjectiveCount are not given. Optional',
  '客观题数量（single / multiple / truefalse 合计）；给了就按它，不用 count 猜；可省略':
    'Number of objective questions (single / multiple / truefalse combined); if given, follow it and do not guess from count; optional',
  '主观题数量（fill / short 合计）；给了就按它，不用 count 猜；可省略':
    'Number of subjective questions (fill / short combined); if given, follow it and do not guess from count; optional',
  '试卷类型：quiz 随堂小测 / test 小考 / exam 大考；可省略':
    'Exam type: quiz (in-class quiz) / test (short test) / exam (major exam); optional',
  '难度：easy / medium / hard / extreme；可省略': 'Difficulty: easy / medium / hard / extreme; optional',
  '重点覆盖的知识点或章节；可省略': 'Knowledge points or chapters to focus on; optional',
  '题目语言；可省略': 'Question language; optional',
  '时限；可省略，auto 表示按题量与难度估算（quiz 恒为 0）':
    'Time limit; optional; auto estimates from question count and difficulty (quiz is always 0)',
  '已有空白试卷节点 id；没有现成节点时省略': 'Existing blank exam node id; omit when no node exists',
  '要判分的作答记录 id；必须精确传入': 'Attempt record id to grade; must be passed exactly',
  '判分尺度；可省略': 'Grading standard; optional',
  '评语与讲解语言；可省略': 'Language for comments and explanations; optional',
  '课堂依据的教学文档节点 id，不是课堂壳；只拿到课堂文件节点时，沿 parentId 向上找最近的 doc':
    'Teaching document node id serving as classroom basis, not the classroom shell; if only a classroom file node is available, walk parentId upward to the nearest doc',
  '已有课堂文件节点 id（kind:"file" + viewer:"classroom"）；没有现成课堂时省略':
    'Existing classroom file node id (kind:"file" + viewer:"classroom"); omit when no classroom exists',
  '课堂要解决的学习难点；可省略': 'Learning difficulty the classroom should solve; optional',
  '画面数；可省略': 'Number of scenes; optional',
  '字幕与讲解语言；可省略': 'Language for subtitles and narration; optional',
  '超级文档要演示 / 验证的主题': 'Topic the super document should demonstrate / verify',
  '挂载目标节点 id；没有挂载目标时省略': 'Host target node id; omit when there is no host target',
  '已有超级文档文件节点 id；没有现成壳时省略':
    'Existing super document file node id; omit when no shell exists',
  '用户玩完要观察到 / 学会什么；可省略': 'What the user should observe / learn after playing; optional',
  '界面文案语言；可省略': 'UI copy language; optional',
  '内容生成规范 id（来自 api.fileSpec.list()，如 superdoc、classroom、exam）':
    'Content-generation spec id from api.fileSpec.list() (e.g. superdoc, classroom, exam)',
  '目标文件节点 id；生成内容写回该节点指向的同一个文件':
    'Target file node id; generated content is written back to the same file this node points to',
  '节点当前文件 url；执行前先 node.get 读取最新 url，避免标题重命名导致路径漂移':
    'Current file url of the node; always read node.get first for the live url in case the title renamed it',
  '最近的上游教学文档节点 id，作为内容来源上下文；没有来源文档时填 none':
    'Nearest upstream teaching document node id for source context; "none" when there is no source document',
}

export default dict