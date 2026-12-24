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
  '仅当用户明确提出具体知识点或主题，并表达“想系统学、规划学习路线”等长期学习意图时使用；闲聊、单题问答不要触发。只产出一篇带 `unyra:learn` 链接的学习路线文档，绝不预建章节子文档。':
    "Use only when the user names a concrete knowledge point/topic with long-term intent ('want to study systematically, plan a learning path'); not for chitchat or single-question Q&A. Produce one learning-path doc with unyra:learn links; never pre-create chapter subdocs.",
  '为一个具体知识点写或重写一篇教学讲义；不生成学习路线或章节树。':
    'Write or rewrite one teaching handout for a concrete knowledge point; never build a learning path or chapter tree.',
  '仅在用户明确给出资料来源（本地文件夹路径、文件路径或多行文件清单），并要求“导入资料 / 建资料库 / 把资料放进拓扑”时使用；普通阅读、总结、问答或只想打开一个文件时不要触发。做法是：先把来源原样复制进当前目标的 files 文件区（`@files/imports/...`），再按目录结构建“资料库”根文档 + 目录子文档 + 每个文件的引用节点。':
    'Use only when the user explicitly provides a material source (local folder path, file path, or multi-line file list) and asks to "import materials / build a library / put materials into the topology"; do not trigger for ordinary reading, summarizing, Q&A, or just opening one file. Approach: copy sources verbatim into the current goal\'s files area (`@files/imports/...`), then build a "library" root doc + directory subdocs + one reference node per file according to the directory structure.',
  '仅在用户提供的学习资料是同一篇文章的散页图片 / 扫描件 / 截图，或明确要求把零散图片整理成一份可阅读资料时使用。做法是：按阅读顺序把图片合成一份文章级 PDF，再只建一个 PDF 文件节点；不要逐张图片建节点。单张图片、无关图片合集或只需要看某张图时不要触发。':
    'Use only when the study material provided by the user consists of scattered page images / scans / screenshots of the same article, or the user explicitly asks to organize loose images into one readable document. Approach: combine images in reading order into one article-level PDF, then create only one PDF file node — never one node per image. Do not trigger for a single image, an unrelated image collection, or when the user just wants to view one image.',
  '围绕一个主题查证来源并产出可引用的结论。': 'Investigate sources around a topic and produce citable conclusions.',
  '定位指定文档的解析 / 渲染失败并修到可正常显示。':
    'Locate parse / render failures in the specified document and fix them until it displays normally.',
  '把一个目标拆成可执行步骤并派给合适的 role / work。':
    'Break a goal into executable steps and assign them to suitable roles / works.',
  '按一份教学文档出卷：先读文档与题型契约，再检索权威题型，最后一次性落卷并自检。文档空着时优先出导学卷。':
    'Create an exam from a teaching document: read the document and question contract, verify authoritative question types, write the whole paper in one pass and self-check. Prefer a diagnostic paper when the document is empty.',
  '对一次已提交的作答判分并写错题讲解。判分始终认指令给定的 attemptId，绝不漂回最新一次作答；只改评价层，不碰用户作答事实。':
    'Grade one submitted attempt and write explanations for wrong answers; always use the given attemptId and never drifts to the latest attempt; modify only the evaluation layer, never user answer facts.',
  '把一篇教学文档设计成 16:9 视频化课堂：先读文档与契约，再按一幕一焦点写导演脚本，最后用 classroom.check 收口。无检查点或点击继续的互动。':
    'Turn a teaching doc into a 16:9 video-style classroom: read doc and contract, write a director script with one focus per scene, close with classroom.check. No checkpoints or click-to-continue.',
  '把知识点、实验或可视化想法做成一份自包含、可交互的 HTML 超级文档；用户要“超级实验室 / 可操作演示 / 互动模拟 / 生成超级文档”时使用。不是普通讲义，产物必须能点、能改、能看反馈。':
    'Turn a knowledge point, experiment, or visualization idea into a self-contained interactive HTML super document; use when the user asks for "a super lab / operable demo / interactive simulation / generate a super document". Not an ordinary handout — the artifact must be clickable, editable, and show feedback.',
  '按已登记的文件内容生成说明为空文件节点生成内容：读说明规范、写回同一个文件、校验后再交付。文件节点点击内容生成派发时使用。':
    'Generate content for an empty file node from its registered content-generation spec: follow the content-generation skill, generate and write back to the same file, validate, then deliver. Use when a file node content-generation action is dispatched.',

  // ---------- Parameter descriptions ----------
  '用户提出的具体知识点或主题':
    'concrete knowledge point or topic raised by the user',
  '讲解语言；默认跟随用户画像；可省略': 'Explanation language; defaults to profile language',
  '讲解语言；可省略': 'Explanation language',
  '学习目标 / 用途（如应试、工作、兴趣入门）；可省略':
    'Learning goal / purpose (e.g. exams, work, hobby); optional',
  '每天可投入的分钟数；可省略': 'Minutes available per day; optional',
  '教学主题：具体知识点或章节名':
    'Concrete knowledge point or chapter name',
  '目标文档节点 id；省略 = 复用同名讲义或新建':
    'Target doc id; omitted = reuse same-named handout or create',
  '新建时挂到的父节点 id；省略 = 顶层节点':
    'Parent id when creating; omitted = top-level',
  '新建或查重时使用的标题；省略 = topic':
    'Title for creating or duplicate check; omitted = topic',
  '学完要达到的效果；可省略': 'Outcome after finishing',
  '讲解深度；可省略': 'Explanation depth',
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
  '总题量；未给 objectiveCount / subjectiveCount 时使用':
    'Total question count when objectiveCount/subjectiveCount are absent',
  '客观题数量（single / multiple / truefalse）；可省略':
    'Objective question count (single/multiple/truefalse); optional',
  '主观题数量（fill / short）；可省略':
    'Subjective question count (fill/short); optional',
  '试卷类型：quiz / test / exam / openbook；可省略':
    'Exam type: quiz / test / exam / openbook; optional',
  '难度：easy / medium / hard / extreme；可省略': 'Difficulty: easy / medium / hard / extreme; optional',
  '重点覆盖的知识点或章节；可省略': 'Knowledge points or chapters to focus on; optional',
  '题目语言；可省略': 'Question language; optional',
  '时限；可省略，auto 按题量与难度估算（quiz 恒为 0）':
    'Time limit; optional; auto estimates from question count and difficulty (quiz / openbook default 0)',
  '已有空白试卷节点 id；没有时省略': 'Existing blank exam node id; omit when none exists',
  '要判分的作答记录 id；必须精确传入': 'Attempt record id to grade; must be passed exactly',
  '判分尺度；可省略': 'Grading standard; optional',
  '评语与讲解语言；可省略': 'Language for comments and explanations; optional',
  '教学文档节点 id（只拿到课堂壳时沿 parentId 向上找）':
    'Source teaching doc id (walk parentId upward if given the shell)',
  '已有课堂文件节点 id；没有时省略': 'Existing classroom file node id; omit when none',
  '课堂要解决的学习难点；可省略': 'Learning difficulty to solve; optional',
  '画面数；可省略': 'Scene count; optional',
  '字幕与讲解语言；可省略': 'Subtitle/narration language; optional',
  '超级文档要演示 / 验证的主题': 'Topic the super document should demonstrate / verify',
  '挂载目标节点 id；没有挂载目标时省略': 'Host target node id; omit when there is no host target',
  '已有超级文档文件节点 id；没有现成壳时省略':
    'Existing super document file node id; omit when no shell exists',
  '用户玩完要观察到 / 学会什么；可省略': 'What the user should observe / learn after playing; optional',
  '界面文案语言；可省略': 'UI copy language; optional',
  '内容生成规范 id（superdoc、classroom、exam、openbook）':
    'Content-generation spec id (superdoc, classroom, exam, openbook)',
  '目标文件节点 id；生成内容写回该节点指向的同一个文件':
    'Target file node id; generated content is written back to the same file this node points to',
  '节点当前文件 url；执行前先 node.get 读取最新 url，避免标题重命名导致路径漂移':
    'Current file url of the node; always read node.get first for the live url in case the title renamed it',
  '最近的上游教学文档节点 id，作为内容来源上下文；没有来源文档时填 none':
    'Nearest upstream teaching document node id for source context; "none" when there is no source document',
}

export default dict