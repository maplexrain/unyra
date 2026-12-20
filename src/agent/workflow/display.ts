/**
 * Display-only localization for built-in workflows.
 *
 * Built-in definitions in the registry are the single source of truth handed to agents
 * (English names/descriptions/params/todoList). The settings UI uses this layer to show
 * localized names, descriptions, and parameter descriptions without changing what the
 * role or work agents receive.
 */
import { t } from '../../i18n'
import type { WorkflowDefinition } from './types'

interface BuiltinWorkflowCopy {
  name: string
  description: string
  params?: Record<string, string>
}

const ZH_COPY: Record<string, BuiltinWorkflowCopy> = {
  'learning-path': {
    name: '学习路线规划',
    description:
      '仅当用户明确提出某个具体知识点 / 主题，并表达“想系统学、系统性学习、从头学、规划学习路线、带我入门”等长期学习意图时使用；闲聊、单题问答、临时解释或只要一段资料时不要触发。只生成一篇学习路线教学文档：章节以 `unyra:learn` 链接声明，不预建章节子文档；学习者点击链接时，已有同名节点就跳转，没有才创建并生成。',
    params: {
      topic: '学习目标：用户提出的具体知识点或主题（不要写成泛泛的“学习”）',
      language: '讲解语言；默认跟随用户画像；可省略',
      goal: '学习目标 / 用途（如应试、工作、兴趣入门）；可省略',
      dailyMinutes: '每天可投入的分钟数；可省略',
    },
  },
  'teach-doc': {
    name: '生成教学文档',
    description:
      '为一个具体知识点写或重写一篇教学文档（讲义），不生成学习路线、不建章节树；用户说“开讲、写讲义、生成教学文档、系统讲讲这个知识点”时使用。若用户要的是长期学习路线，改用 learning-path。',
    params: {
      topic: '教学主题：具体知识点或章节名（不要写成泛泛的“学习”）',
      docId:
        '目标文档节点 id；null / 省略 = 没有现成节点，work 先按标题/当前目标查重，有同名讲义就复用，没有才新建。不要把“null”当成文档 id。',
      parentId:
        '新建时挂到哪个父节点 id；null / 省略 = 不指定父级，创建为目标顶层节点。新目标没有自动根，不要把“挂根”当默认。',
      title: '新建或查重时使用的标题；null / 省略 = 用 topic。想写进某一章时同时给 parentId + title。',
      language: '讲解语言；可省略',
      goal: '学完要达到的效果；可省略',
      depth: '讲解深度；可省略',
    },
  },
  'import-materials': {
    name: '导入学习资料',
    description:
      '仅在用户明确给出资料来源（本地文件夹路径、文件路径或多行文件清单），并要求“导入资料 / 建资料库 / 把资料放进拓扑”时使用；普通阅读、总结、问答或只想打开一个文件时不要触发。做法是：先把来源原样复制进当前目标的 files 文件区（`@files/imports/...`），再按目录结构建“资料库”根文档 + 目录子文档 + 每个文件的引用节点。',
    params: {
      source: '资料来源：本地文件夹的绝对路径，或一个/多个文件的绝对路径（多个用换行分隔）',
      title: '资料库名称；可省略',
      language: '文档与节点标题使用的语言；可省略',
      keepStructure: '是否保留来源目录层级：yes 按目录分组；no 全部平铺到一个资料库文档下；可省略',
    },
  },
  'images-to-pdf': {
    name: '图片转 PDF',
    description:
      '仅在用户提供的学习资料是同一篇文章的散页图片 / 扫描件 / 截图，或明确要求把零散图片整理成一份可阅读资料时使用。做法是：按阅读顺序把图片合成一份文章级 PDF，再只建一个 PDF 文件节点；不要逐张图片建节点。单张图片、无关图片合集或只需要看某张图时不要触发。',
    params: {
      images: '同一篇文章的图片路径清单：绝对路径或 @files 路径，多个用换行分隔；数组顺序就是 PDF 页序',
      title: '文章标题，同时作为 PDF 标题与文件节点标题；可省略',
      parentId: 'PDF 文件节点要挂到的父节点 uuid；可省略，省略时建独立文件节点',
      language: '文件节点标题与交付说明使用的语言；可省略',
    },
  },
  research: {
    name: '联网调研',
    description: '围绕一个主题查证来源并产出可引用的结论。',
    params: { topic: '调研主题' },
  },
  'fix-render': {
    name: '修复内容渲染',
    description: '定位指定文档的解析 / 渲染失败并修到可正常显示。',
    params: { docId: '需要修复的文档节点 id' },
  },
  dispatch: {
    name: '任务分派',
    description: '把一个目标拆成可执行步骤并派给合适的 role / work。',
    params: { goal: '要完成的目标描述' },
  },
  'exam-paper': {
    name: '生成试卷',
    description:
      '按一份教学文档出卷：先读文档与题型契约，再检索权威题型，最后一次性落卷并自检。文档空着时优先出导学卷；补讲、写文档不是出卷轮的事。',
    params: {
      docId: '出卷依据的文档节点 id',
      count: '总题量；未给 objectiveCount / subjectiveCount 时用它。可省略',
      objectiveCount: '客观题数量（single / multiple / truefalse 合计）；给了就按它，不用 count 猜；可省略',
      subjectiveCount: '主观题数量（fill / short 合计）；给了就按它，不用 count 猜；可省略',
      examKind: '试卷类型：quiz 随堂小测 / test 小考 / exam 大考；可省略',
      level: '难度：easy / medium / hard / extreme；可省略',
      focus: '重点覆盖的知识点或章节；可省略',
      language: '题目语言；可省略',
      minutes: '时限；可省略，auto 表示按题量与难度估算（quiz 恒为 0）',
      examId: '已有空白试卷节点 id；没有现成节点时省略',
    },
  },
  'exam-grade': {
    name: '阅卷',
    description:
      '对一次已提交的作答判分并写错题讲解。判分始终认指令给定的 attemptId，绝不漂回最新一次作答；只改评价层，不碰用户作答事实。',
    params: {
      attemptId: '要判分的作答记录 id；必须精确传入',
      standard: '判分尺度；可省略',
      language: '评语与讲解语言；可省略',
    },
  },
  classroom: {
    name: '生成课堂',
    description:
      '把一篇教学文档设计成 16:9 视频化课堂：先读文档与课堂契约，再按一幕一焦点的导演脚本落盘，最后用 classroom.check 收口。课堂是连续类视频播放，没有检查点或需要点击才能继续的互动。用户要“生成课堂 / 课堂视频 / 把这节做成能播放的课”时使用。',
    params: {
      docId: '课堂依据的教学文档节点 id，不是课堂壳；只拿到课堂文件节点时，沿 parentId 向上找最近的 doc',
      classroomId: '已有课堂文件节点 id（kind:"file" + viewer:"classroom"）；没有现成课堂时省略',
      goal: '课堂要解决的学习难点；可省略',
      sceneCount: '画面数；可省略',
      language: '字幕与讲解语言；可省略',
    },
  },
  superdoc: {
    name: '生成超级文档',
    description:
      '把知识点、实验或可视化想法做成一份自包含、可交互的 HTML 超级文档；用户要“超级实验室 / 可操作演示 / 互动模拟 / 生成超级文档”时使用。不是普通讲义，产物必须能点、能改、能看反馈。',
    params: {
      topic: '超级文档要演示 / 验证的主题',
      docId: '挂载目标节点 id；没有挂载目标时省略',
      superdocId: '已有超级文档文件节点 id；没有现成壳时省略',
      goal: '用户玩完要观察到 / 学会什么；可省略',
      language: '界面文案语言；可省略',
    },
  },
  'file-content': {
    name: '生成文件内容',
    description:
      '按已登记的文件内容生成说明为空文件节点生成内容：读说明规范、写回同一个文件、校验后再交付。文件节点点击内容生成派发时使用。',
    params: {
      spec: '内容生成规范 id（来自 api.fileSpec.list()，如 superdoc、classroom、exam）',
      node: '目标文件节点 id；生成内容写回该节点指向的同一个文件',
      url: '节点当前文件 url；执行前先 node.get 读取最新 url，避免标题重命名导致路径漂移',
      doc: '最近的上游教学文档节点 id，作为内容来源上下文；没有来源文档时填 none',
    },
  },
}

/** Return a copy safe to render in the UI; unknown/custom workflows pass through untouched. */
export function localizeWorkflowForDisplay(wf: WorkflowDefinition): WorkflowDefinition {
  const copy = ZH_COPY[wf.id]
  if (!copy) return wf
  return {
    ...wf,
    name: t(copy.name),
    description: t(copy.description),
    params: wf.params.map((param) => {
      const description = copy.params?.[param.name]
      return description ? { ...param, description: t(description) } : param
    }),
  }
}