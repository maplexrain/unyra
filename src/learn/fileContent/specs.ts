/**
 * 文件内容生成说明库（agent 的知识库）。
 *
 * 画布上的文件节点只引用真实文件；「内容生成」按钮不自己拼内容，而是把任务派给
 * agent。agent 先来这里查目标类型的结构与写法，再写回**同一个文件**。
 *
 * 分层口径：
 * - `listFileContentSpecs()` 只回清单（id / 名称 / 扩展名 / 一句话），role 层可读；
 * - `getFileContentSpec(id)` 回完整 schema / 写法 / 示例，只有 work 层能拿。
 *
 * 这里的内容是给模型照着写的「格式契约」，不是运行时解析器；写完后统一走
 * `fileContent/validators.ts` 的 `fileSpec.validate`，底层复用 `exam/xml.ts`、
 * `classroom/xml.ts`、`superdocFile.ts` 和现有查看器口径。
 */

import type { FileData } from '../v4/model'
import type { NodeRecord } from '../v4/types'
import type { AgentProfileId } from '../../agent/agentProfile'
import { workflowSectionFor } from '../ai/workflowsGuide'

export type FileContentSpecId =
  | 'markdown'
  | 'txt'
  | 'tex'
  | 'word'
  | 'html'
  | 'superdoc'
  | 'classroom'
  | 'exam'

export interface FileContentSpecSummary {
  id: FileContentSpecId
  label: string
  extensions: string[]
  summary: string
  /** 建议承接的 role；role 层清单也能看到，避免群聊里派错人 */
  agent?: AgentProfileId
}

export interface FileContentSpec extends FileContentSpecSummary {
  /** 文件的结构骨架（XML / HTML / Markdown 的标签与字段约定） */
  schema: string
  /** 这一类文件自己的写法与边界；通用的取说明 / 写回 / 自检流程在 work 执行基座里 */
  guide: string
  /** 一段可直接照抄的最小样例 */
  example: string
  /** 写完后 fileSpec.validate 会检查什么（API 调用口径由执行基座统一给） */
  validator: string
}

/** 内容校验器的一句话清单：只描述检查项，避免在每次 get 里重复整段流程 */
const VALIDATOR_HINTS: Record<FileContentSpecId, string> = {
  markdown: '正文非空；代码围栏成对',
  txt: '正文非空；不应出现 HTML 标签',
  tex: 'document 环境完整；begin / end 成对',
  word: '目标 DOCX 存在且文件大小 > 0',
  html: '完整 html / head / body；非空 title；正文可见字符 > 0；不得带 superdoc 标记',
  superdoc: '完整 html / head / body；unyra-viewer=superdoc 标记；非空 title；正文可见字符 > 0',
  classroom:
    'XML 可解析；auditCourse 无 errors；scene 数 > 0；句号 / 超长句 / 未知音效 / data-hidden 死锁 / 废弃 checkpoint 以 warnings 列出',
  exam: 'XML 可解析；题目数 > 0；选项 / 答案合法',
}

type SpecDraft = Omit<FileContentSpec, 'agent' | 'validator'>

const SPECS: Record<FileContentSpecId, SpecDraft> = {
  markdown: {
    id: 'markdown',
    label: 'Markdown',
    extensions: ['.md', '.markdown'],
    summary: '普通 Markdown 正文：标题、段落、列表、代码块、公式与图片引用。',
    schema: `不是固定 schema，按 Markdown 写：
- ATX 标题：# / ## / ###（一篇只用一个 #）
- 段落之间空一行；列表用 - / 1.
- 代码围栏 \\\`\\\`\\\`语言
- 行内公式 $...$，块公式 $$...$$
- 图片写相对 @files 的路径或标准 Markdown 图片语法
- 不要写 YAML front matter，除非用户明确要求`,
    guide: `- 正文要能独立阅读：先给结论/定义，再给推导、例子、易错点。
- 公式用 LaTeX；中文与公式之间留空格。
- 结构与正文由你按主题组织，不要求套固定模板。`,
    example: `# 极限的定义

当 $x$ 无限接近 $a$ 时，$f(x)$ 无限接近 $L$，记作……

## 例子

- $\\lim_{x\\to 0}\\frac{\\sin x}{x}=1$
`,
  },

  txt: {
    id: 'txt',
    label: '纯文本',
    extensions: ['.txt'],
    summary: '无格式纯文本：适合草稿、摘录、命令行输出与逐行笔记。',
    schema: `纯文本，不解析 Markdown：
- 一行一条内容，用空行分段
- 不使用 # / ** / 反引号等标记
- 需要编号时直接写 1. 2. 3.`,
    guide: `- 保持用户已有的换行风格。
- 不要塞入 HTML 或 Markdown 标记。`,
    example: `极限的定义
当 x 无限接近 a 时，f(x) 无限接近 L。

例子
lim(x->0) sin(x)/x = 1
`,
  },

  tex: {
    id: 'tex',
    label: 'TeX',
    extensions: ['.tex'],
    summary: 'LaTeX 源码：完整文档或片段，公式排版为主。',
    schema: `完整文档骨架：
\\documentclass{article}
\\usepackage{ctex}
\\usepackage{amsmath,amssymb}
\\begin{document}
...
\\end{document}

- 中文用 ctex；不要引入不存在的宏包
- 公式环境：equation / align / cases
- 自定义命令先 \\newcommand 再使用`,
    guide: `- 保证能编译：环境成对、括号成对、宏包只使用常见宏包。
- 不要把 Markdown 语法混进 TeX。`,
    example: `\\documentclass{article}
\\usepackage{ctex}
\\usepackage{amsmath}
\\begin{document}
\\section{极限}
当 $x\\to 0$ 时，$\\frac{\\sin x}{x}\\to 1$。
\\end{document}
`,
  },

  word: {
    id: 'word',
    label: 'Word',
    extensions: ['.docx'],
    summary: 'DOCX 二进制文档：正文由段落 / 标题 / 列表组成，不能直接按文本写。',
    schema: `DOCX 是 ZIP 容器（word/document.xml 等），不是纯文本。
内容层等价于：
- 标题层级 H1 / H2 / H3
- 段落
- 有序 / 无序列表
- 表格（可选）
- 图片（可选，需嵌入 media）`,
    guide: `- 不要用 api.files.write 直接往 .docx 写字符串——那会生成一个打不开的假 DOCX。
- 先把内容写成 Markdown 草稿，再用本机 pandoc 转 DOCX：
  api.process.run({ cmd: 'pandoc', args: ['草稿.md', '-o', '目标.docx'] })
- 本机没有 pandoc 时，明确说明「Word 自动排版需要 pandoc」，并把 Markdown 草稿写到同目录，不要伪造二进制。`,
    example: `const md = '# 标题\\n\\n正文……\\n'
await api.files.write('@files/草稿.md', md)
const r = await api.process.run({ cmd: 'pandoc', args: ['<绝对路径>/草稿.md', '-o', '<绝对路径>/目标.docx'] })
return r
`,
  },

  html: {
    id: 'html',
    label: 'HTML',
    extensions: ['.html', '.htm'],
    summary: '普通网页文件：完整 HTML 文档，不走超级文档查看器。',
    schema: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>标题</title>
</head>
<body>
  ...
</body>
</html>`,
    guide: `- 不要加 <meta name="unyra-viewer" content="superdoc">，那是超级文档的标记。
- 脚本与样式内联即可；不要引用本机绝对路径资源。
- 普通网页不要求主题变量，但正文必须可读。`,
    example: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>笔记</title></head>
<body><h1>极限</h1><p>当 x 趋近 0 时……</p></body></html>
`,
  },

  superdoc: {
    id: 'superdoc',
    label: '超级文档',
    extensions: ['.html'],
    summary: '可交互 HTML 文档：完整 HTML + unyra-viewer 标记，可含样式、脚本与交互。',
    schema: `必须是完整 HTML 文档，并在 <head> 里声明：
<meta name="unyra-viewer" content="superdoc">

其余结构自由，但必须满足超级实验室的落地契约：
- <style> 内联样式；html / body / 主容器背景使用 var(--color-bg) / var(--color-sunken) / var(--color-surface)，禁止写死 #fff / white / 浅灰
- <script> 内联脚本；不要依赖外部 CDN、file:// 或本机绝对路径，离线也要能看
- 交互元素用普通 DOM + addEventListener，复杂计算函数先 api.method.create 再 api.method.call
- 画面按 16:9 或自适应容器设计，避免固定 1920px；中文正文
- 公式用静态 HTML / 预渲染文本，不依赖外网 KaTeX`,
    guide: [
      workflowSectionFor('superlab'),
      '- 超级文档是单文件交互实验：样式、脚本、数据全部内联，离线打开也要能玩。',
      '- 公式与图示优先用静态 HTML / 内联 SVG，不依赖外部 CDN。',
    ].join('\n\n'),
    example: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="unyra-viewer" content="superdoc">
<title>极限实验</title>
<style>
  html,body{margin:0;background:var(--color-bg);color:var(--color-text);font-family:system-ui}
  main{min-height:100vh;display:grid;place-items:center;padding:24px}
  .stage{width:min(92vw,960px);aspect-ratio:16/9;border-radius:20px;background:var(--color-surface);padding:32px}
</style>
</head>
<body>
<main class="stage">
  <h1>拖一拖，看极限</h1>
  <input id="x" type="range" min="0.01" max="2" step="0.01" value="1">
  <output id="y"></output>
</main>
<script>
  const x=document.querySelector('#x'), y=document.querySelector('#y')
  const draw=()=>{ y.textContent = Math.sin(x.value)/x.value }
  x.addEventListener('input', draw); draw()
</script>
</body>
</html>
`,
  },

  classroom: {
    id: 'classroom',
    label: '课堂',
    extensions: ['.lesson.xml'],
    summary: '课堂课件 XML：lesson → scene → board + actions，按时间轴连续播放。',
    schema: `文件外形是 .lesson.xml，但完整契约必须现查 api.classroom.schema()：
<lesson version="1" id="course_xxx" title="课堂标题">
  <scene id="s1" title="开场" sfx="whoosh">
    <board><![CDATA[<div id="stage">舞台 HTML</div>]]></board>
    <actions>
      <visual verb="appear" target="stage"/>
      <wait duration="600"/>
      <speak>讲解词</speak>
    </actions>
  </scene>
</lesson>

硬约束（与课堂工作流同一口径）：
- 动作列表标签是 actions，不是 beats；动作只允许 speak / visual / wait，旧 checkpoint 已废弃
- 先画后声：先用 visual 显现、展开或高亮这一句要讲的内容，再用 wait / blocking 等画面落定，最后才排 speak；严禁先 speak 再弹出正在讲的内容
- visual 的 verb 必须来自 api.classroom.verbs()；受控元素每个都要有唯一 id；初始隐藏用 data-hidden，并用唤醒动词现身
- 舞台写在 board 的 CDATA 里；HTML 不要包含 </board> 字样
- 1920×1080 逻辑画布，底部 120px 字幕安全区（padding 56px 80px 120px），基础字号 28px
- 禁止硬编码死白 / 死黑文字颜色，使用课堂纸墨 stage 令牌，浅纸与深墨主题都要可读
- 数学公式只进 ui-formula 的 latex 属性（值里不要写 $ / $$ 定界符）；board 的其余文本不要写裸公式，口播把公式读成中文
- speak.text 是字幕与朗读的唯一源，不另写 subtitle；严禁句号（。和 .），每句 8-16 字（上限 20）`,
    guide: [
      workflowSectionFor('classroom'),
      '- 课堂是二次创作：先读来源教学文档（指令里的 `doc=`，或沿 parentId 找到的最近 doc 且 data.teaching 非空），按它的知识骨架排幕；找不到正文就 ask 主题与范围，不要凭空另立一门课。',
      '- 文件名由 XML 的 course.title 决定。已有课堂文件节点时写节点当前 data.url，不按 @files/classrooms/... 另建；新建课堂才走规范路径。写后画布可能按 course.title 改名并同步节点 url/title，交付前必须 node.get 回读，用结算后的实际 url 与标题。',
      '- 来源文档的必背清单 / 公式表 / 定义清单必须逐项进课堂，一项不删；版面挤就拆幕、两列、缩小字号或分段揭晓，不能降级成口播或 callout。',
      '- 零 data-anim 完全合法：只用 action.verb 的时间轴动作也能成片；不要为了「有动效」把 data-anim 名塞进 action.verb。',
      '- 用 api.classroom.xml(course) 序列化，再写回同一个 .lesson.xml；不要手拼不稳定的小写标签。',
      '- 画面先画后声；字幕句不写句号，每句 8-16 字（上限 20）。',
    ].join('\n\n'),
    example: `<lesson version="1" id="course_demo" title="极限的定义">
  <scene id="s1" title="开场">
    <board><![CDATA[
      <div id="stage">
        <div id="cover" data-hidden>无限接近，是什么意思？</div>
      </div>
    ]]></board>
    <actions>
      <visual verb="appear" target="cover"/>
      <wait duration="600"/>
      <speak>先看一个反直觉的例子</speak>
    </actions>
  </scene>
  <scene id="s2" title="收束">
    <board><![CDATA[
      <div id="stage"><div id="end" data-hidden>极限描述的是趋势，不是终点</div></div>
    ]]></board>
    <actions>
      <visual verb="appear" target="end"/>
      <wait duration="500"/>
      <speak>本次课堂到这里，我们下次见</speak>
    </actions>
  </scene>
</lesson>
`,
  },

  exam: {
    id: 'exam',
    label: '试卷',
    extensions: ['.exam.xml'],
    summary: '试卷 XML：exam → question → stem / option / answer / rubric。',
    schema: `<exam version="1" kind="test" level="medium" minutes="60" title="卷面标题（可选，建议写）">
  <question id="q1" type="single" points="5">
    <stem><![CDATA[题干，可含 $LaTeX$]]></stem>
    <option id="A"><![CDATA[选项 A]]></option>
    <option id="B"><![CDATA[选项 B]]></option>
    <answer>A</answer>
    <rubric><![CDATA[评分点 / 解析]]></rubric>
  </question>
</exam>

约定：
- 根标签 exam（也接受 unyra-exam / paper）
- 根属性：kind = quiz|test|exam；level = easy|medium|hard|extreme；minutes 为整数；
  title 是卷面标题（可选；写了之后画布会把「未命名试卷」按它改名）
- 题目可以放在根下，也可以包在 questions / sections / part 里；解析器会剥掉包装层
- question 的 type 只认单字面量：single | multiple | truefalse | fill | short
  （中文别名「单选 / 多选 / 判断 / 填空 / 简答」也能解析；不要写 listening / reading / choice / 主观题 这类解析器不认的值）。
  缺省按 single 处理；points 可选；题干在 stem（别名 title/text）
- 选项写 option，可直接放 question 下或包在 options 里；id 缺省按 A/B/C… 补
- 答案写一个或多个 answer；判断题写 true / false
- 解析写 rubric（别名 explanation / analysis）
- 配图写 <image><![CDATA[<svg …>…</svg>]]></image>
- 题干 / 选项 / 解析里的 Markdown、LaTeX、SVG 一律放 CDATA，避免转义`,
    guide: [
      workflowSectionFor('exam'),
      '- 不要把 attempts（作答记录）写进 XML——它只存在节点 data.exam.attempts。',
      '- 选择题 options 至少 2 项且 id 唯一；单选的 answer 只能一个；每题给 rubric。',
    ].join('\n\n'),
    example: `<exam version="1" kind="quiz" level="medium" minutes="10" title="重要极限小测">
  <question id="q1" type="single" points="1">
    <stem><![CDATA[$\\lim_{x\\to 0}\\frac{\\sin x}{x}$ 等于？]]></stem>
    <option id="A"><![CDATA[0]]></option>
    <option id="B"><![CDATA[1]]></option>
    <option id="C"><![CDATA[不存在]]></option>
    <answer>B</answer>
    <rubric><![CDATA[重要极限，直接代入得 1。]]></rubric>
  </question>
</exam>
`,
  },
}

export const FILE_CONTENT_SPEC_IDS = Object.keys(SPECS) as FileContentSpecId[]

/**
 * 内容生成该交给哪位 role（由它再派 work）。课堂 / 超级文档归设计龟，
 * 试卷归做题龟，其余文本类归导师龟；群聊通道用这张表点名，不靠当前页签猜。
 */
const SPEC_AGENT: Record<FileContentSpecId, AgentProfileId> = {
  markdown: 'tutor',
  txt: 'tutor',
  tex: 'tutor',
  word: 'tutor',
  html: 'tutor',
  superdoc: 'designer',
  classroom: 'designer',
  exam: 'examiner',
}

export function fileContentAgentOf(id: FileContentSpecId): AgentProfileId {
  return SPEC_AGENT[id]
}

export function listFileContentSpecs(): FileContentSpecSummary[] {
  return FILE_CONTENT_SPEC_IDS.map((id) => {
    const { schema: _schema, guide: _guide, example: _example, ...summary } = SPECS[id]
    return { ...summary, agent: SPEC_AGENT[id] }
  })
}

export function getFileContentSpec(id: string): FileContentSpec | null {
  const key = id.trim().toLowerCase() as FileContentSpecId
  const spec = SPECS[key]
  return spec ? { ...spec, agent: SPEC_AGENT[key], validator: VALIDATOR_HINTS[key] } : null
}

/**
 * 内容生成指令：一条短命令，只带定位参数。
 * 「先查说明 → 读来源文档 → 写回同一个文件 → 调校验器 → 更新摘要 / 标题 → 回读节点」
 * 的处理步骤在 work 执行基座里，不随每条群聊消息重复；类型细节由 api.fileSpec.get(spec) 现查。
 * `doc=` 是来源教学文档（最近的真文档祖先），课堂 / 超级文档据此二次创作，不靠 work 猜。
 */
export function fileContentTaskText(
  specId: FileContentSpecId,
  nodeId: string,
  url: string,
  sourceDocId?: string,
): string {
  const doc = sourceDocId?.trim()
  return `【内容生成】spec=${specId} node=${nodeId} url=${url}${doc ? ` doc=${doc}` : ''}`
}

function normalizedExtOf(raw: string): string {
  const path = raw.split('?')[0].split('#')[0].replace(/\\/g, '/')
  const base = path.split('/').pop() ?? path
  const m = base.match(/(\.(?:lesson|exam)\.xml|\.[^.]+)$/i)
  return m ? m[1].toLowerCase() : ''
}

/** 文件节点 → 内容生成说明 id（看 viewer 优先，其次看扩展名） */
export function fileContentSpecIdOfNode(node: NodeRecord<'file'>): FileContentSpecId | null {
  const data = node.data
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'exam') return 'exam'
  if (data.viewer === 'superdoc') return 'superdoc'
  if (data.viewer === 'classroom') return 'classroom'
  const ext = normalizedExtOf(data.url)
  if (ext === '.exam.xml') return 'exam'
  if (ext === '.lesson.xml') return 'classroom'
  if (ext === '.md' || ext === '.markdown') return 'markdown'
  if (ext === '.txt') return 'txt'
  if (ext === '.tex') return 'tex'
  if (ext === '.docx') return 'word'
  if (ext === '.html' || ext === '.htm') return 'html'
  return null
}

export function fileContentSpecIdOfData(data: FileData, title = ''): FileContentSpecId | null {
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'exam') return 'exam'
  if (data.viewer === 'superdoc') return 'superdoc'
  if (data.viewer === 'classroom') return 'classroom'
  const ext = normalizedExtOf(data.url || title)
  if (ext === '.exam.xml') return 'exam'
  if (ext === '.lesson.xml') return 'classroom'
  if (ext === '.md' || ext === '.markdown') return 'markdown'
  if (ext === '.txt') return 'txt'
  if (ext === '.tex') return 'tex'
  if (ext === '.docx') return 'word'
  if (ext === '.html' || ext === '.htm') return 'html'
  return null
}

/**
 * 「只有骨架没有内容」判定。不可判定的文件一律按非空处理，避免给已有内容
 * 的文件挂一个会覆盖它的生成按钮。
 */
export function isFileContentEmpty(node: NodeRecord<'file'>): boolean {
  const data = node.data
  const kind = fileContentSpecIdOfNode(node)
  if (kind === 'exam') {
    return (data.exam?.questions.length ?? data.viewerMeta?.questions ?? 0) === 0
  }
  if (kind === 'superdoc') return data.viewerMeta?.chars === 0
  if (kind === 'classroom') return data.viewerMeta?.scenes === 0
  return data.contentEmpty === true
}
