/**
 * Declarative file entity registry.
 *
 * Centralizes the physical path patterns, file categories, serialization formats and type
 * structures for every business data file, so ad-hoc path-matching code does not get patched
 * into each business module.
 */
import type { FileEntityDef, EntityMatch } from './types'

export const FILE_ENTITIES: FileEntityDef[] = [
  // 1. Personal note doc (plain Markdown; listed first so it is not swallowed by the generic doc match)
  {
    id: 'node-note',
    pattern: 'docs/:path*/:title.notes/:name.md',
    category: 'document',
    format: 'markdown',
    title: '学习者个人笔记',
    description: '针对特定知识点记录的专属笔记（如错题本、摘录、反思等）。',
    defaultValue: () => '',
    params: [
      { name: 'path*', description: '所属节点路径', example: '高等数学/极限' },
      { name: 'title', description: '知识点标题', example: '极限' },
      { name: 'name', description: '笔记名称', example: '错题本' },
    ],
  },

  // 2. Node metadata and state file (structured JSON data)
  {
    id: 'node-meta',
    pattern: 'docs/:path*/:title.meta.json',
    category: 'data',
    format: 'json',
    title: '知识点元数据与学习状态',
    description: '包含知识点 ID、层级依赖、掌握度评估与错题记录。',
    typeDefinition: `{
  version: number,
  id: string,
  title: string,
  description: string,
  status: "learning" | "mastered",
  learning?: {
    mastery: number, // 0~100 掌握度得分
    selfRating: "mastered" | "familiar" | "unknown" | "unsure",
    mistakes: Array<{ pattern: string, count: number, cause?: string }>
  },
  dependencies: Array<{ to: string, createdAt: number }>
}`,
    defaultValue: () => ({
      version: 1,
      id: '',
      title: '',
      description: '',
      status: 'learning',
      dependencies: [],
    }),
  },

  // 3. Teaching document body (plain Markdown doc)
  {
    id: 'node-doc',
    pattern: 'docs/:path*/:title.md',
    category: 'document',
    format: 'markdown',
    title: '知识点教学文档正文',
    description: '知识点的主体教学与讲解文档，包含 Markdown 格式与公式排版。',
    defaultValue: () => '',
    params: [
      { name: 'path*', description: '所属目标或上级节点路径（可多层）', example: '高等数学/极限' },
      { name: 'title', description: '知识点标题', example: '夹逼定理' },
    ],
  },

  // 5. Cross-session long-term memory (structured JSON data)
  {
    id: 'mind-memory',
    pattern: 'mind/:key.json',
    category: 'data',
    format: 'json',
    title: '长期跨轮记忆条目',
    description: '保存用户的长期习惯、约定、薄弱概念等结论性知识。',
    typeDefinition: `{
  key: string,
  text: string,
  updatedAt: number,
  category?: string
}`,
    defaultValue: () => ({ key: '', text: '', updatedAt: Date.now() }),
  },

  // 6. Learner profile (structured JSON data)
  {
    id: 'user-profile',
    pattern: 'user/profile.json',
    category: 'data',
    format: 'json',
    title: '学习者画像与偏好档案',
    description: '记录学习者的昵称、教育背景、专业、当前技能以及学习偏好。',
    typeDefinition: `{
  nickname: string,
  education?: string,
  major?: string,
  experience?: string,
  masteredSkills: string[],
  preferences?: Record<string, unknown>
}`,
    itemShape: 'masteredSkills 元素为 string',
    defaultValue: () => ({ nickname: '', masteredSkills: [] }),
  },

  // 7. Goal data relay station (structured JSON data)
  {
    id: 'goal-relay',
    pattern: 'docs/:goal/relay.json',
    category: 'data',
    format: 'json',
    title: '数据中转站（目标级共享）',
    description: '同一目标下角色与各个 work 交接数据的中转台：按 name 索引，带描述、标签与自动读写日志；没有存活时间。',
    typeDefinition: `{
  version: number,
  records: Record<string, {
    name: string,
    description: string,
    tags: string[],
    data: unknown,
    createdAt: number,
    updatedAt: number,
    revision: number,
    logs: Array<{
      id: string,
      at: number,
      op: 'create' | 'read' | 'update',
      actor: { kind: 'role' | 'work' | 'host' | 'user', id: string, name?: string },
      fields: Array<'data' | 'description' | 'tags'>,
      snapshot?: { fields: string[], values: Record<string, unknown>, chars: number, truncated?: boolean },
      count?: number
    }>
  }>
}`,
    itemShape: 'records 字典中每项为 { name, description, tags, data, createdAt, updatedAt, revision, logs }',
    defaultValue: () => ({ version: 1, records: {} }),
  },

  // 8. Node exam and assessment definition (structured JSON data)
  {
    id: 'node-exam',
    pattern: 'docs/:path*/exams/:examId.json',
    category: 'data',
    format: 'json',
    title: '知识点独立试卷与考核记录',
    description: '挂在特定知识点下的试卷定义、题库与历次答题批次记录。出卷写题目，阅卷写评分与错题讲解。',
    typeDefinition: `{
  id: string,
  nodeId: string,
  goalId?: string,
  title: string,
  kind: "quiz" | "test" | "exam" | "openbook", // quiz(随堂测) | test(单元测) | exam(综合考) | openbook(开卷考试)
  level: "easy" | "medium" | "hard" | "extreme",
  minutes: number, // 考试限时分钟数（0 为不限时；有题目时建议 >= 题目数 * 2）
  createdAt: number,
  questions: Array<{
    id: string,
    type: "single" | "multiple" | "truefalse" | "fill" | "short",
    stem: string, // Markdown 题干，支持公式
    points: number,
    options?: Array<{ id: string, text: string }>,
    answer?: string[], // 参考答案
    rubric?: string,
    image?: string // 可选 SVG 源码
  }>,
  attempts: Array<{
    id: string,
    startedAt: number,
    endedAt?: number,
    status: "ongoing" | "submitted" | "graded" | "abandoned",
    answers: Array<{ questionId: string, value: string[], text?: string }>, // 用户答案（只读）
    results?: Array<{ questionId: string, correct: boolean | null, score: number, maxScore: number, comment?: string, by: "system" | "agent" }>,
    passed?: boolean,
    summary?: string,
    explanation?: string // 深度错题剖析（Markdown）
  }>
}`,
    itemShape: 'questions 列表为试题对象；attempts 列表为历次考试记录',
    defaultValue: () => ({ id: '', nodeId: '', title: '', kind: 'quiz', level: 'easy', minutes: 15, questions: [], attempts: [] }),
    params: [
      { name: 'path*', description: '所属节点路径，节点路径（api.node.list 回执里有）', example: '高等数学/极限' },
      { name: 'examId', description: '试卷唯一标识（不要带 .json 后缀）', example: 'ex_limit_1' },
    ],
  },
  // 8b. Global standalone exam
  {
    id: 'exam-item',
    pattern: 'exams/:examId.json',
    category: 'data',
    format: 'json',
    title: '独立试卷定义与考查题库',
    description: '包含特定考卷的题目列表、试卷属性与分值。',
    typeDefinition: `{
  id: string,
  nodeId: string,
  title: string,
  kind: "quiz" | "test" | "exam" | "openbook",
  level: "easy" | "medium" | "hard" | "extreme",
  minutes: number,
  questions: Array<{ id: string, type: string, stem: string, points: number, answer?: string[] }>,
  attempts: Array<{ id: string, status: string, answers: any[], results?: any[] }>
}`,
    itemShape: 'questions 列表为试题对象；attempts 列表为历次作答记录',
    defaultValue: () => ({ id: '', nodeId: '', title: '', kind: 'quiz', level: 'easy', minutes: 15, questions: [], attempts: [] }),
  },
  // 9. Superdoc (interactive HTML page)
  {
    id: 'superdoc-item',
    pattern: 'docs/:path*/superdocs/:name.html',
    category: 'document',
    format: 'html',
    title: '节点超级可交互 HTML 文档',
    description: '绑定知识点的可交互独立页面（HTML/SVG/JS），支持 var(--color-*) 主题变量、<moji-markdown> 标签及 api.method.call 持久化脚本调用。写入后用 api.ui.superdoc(path, name) 在界面展示。脚本与 agent 共用 execute 通道（能读写节点 / 文件），权限较高。',
    defaultValue: () => '<!DOCTYPE html><html><body></body></html>',
    params: [
      { name: 'path*', description: '所属节点路径，节点路径（api.node.list 回执里有）', example: '高等数学/极限' },
      { name: 'name', description: '超级文档名称，后缀统一写 .sdoc（落成 <name>.sdoc.html；普通网页是 .html，两者不要混用）', example: '极限收敛实验.sdoc' },
    ],
  },
  // 10. Goal static assets and multimedia resources
  {
    id: 'static-res',
    pattern: 'docs/:goal/static/:filename',
    category: 'document',
    format: 'binary',
    title: '目标静态媒体与素材库',
    description: '当前学习目标下的图片、音频、PDF 等文件，正文以标准 Markdown 语法直接引用。',
    defaultValue: () => '',
  },
  // 11. Goal-level persisted function source
  {
    id: 'method-code',
    pattern: 'docs/:goal/methods/:name.js',
    category: 'data',
    format: 'text',
    title: '目标级持久化函数源码',
    description: '跨对话复用的 JS 函数源码，第一个参数为 api，可由 method.call 或超级文档调用。',
    defaultValue: () => '((api, ...args) => {})',
  },
  // 12. Workflow definitions and procedure templates
  {
    id: 'workflow-def',
    pattern: 'workflows/:name.json',
    category: 'data',
    format: 'json',
    title: '工作流规程配置与任务指令',
    description: '旧版工作流登记文件（只读兼容）；新工作流按 agent 注册，不再从这里触发。',
    typeDefinition: `{
  id: string,
  name: string,
  instruction: string,
  description?: string,
  prompt?: string,
  tier?: "builtin" | "global" | "goal"
}`,
    defaultValue: () => ({ id: '', name: '', instruction: '' }),
  },
  // 13. Effective reading facts and progress ledger
  {
    id: 'reading-stats',
    pattern: 'docs/:goal/stats/reading.json',
    category: 'data',
    format: 'json',
    title: '有效阅读事实与进展账本',
    description: '记录当前目标下各知识点与小节的有效阅读时长、视口到达比例（reach ≥ 0.6）与阅读会话明细。',
    defaultValue: () => ({ sessions: [], sections: {} }),
  },
  // 14. Body selection annotation list
  {
    id: 'node-annotations',
    pattern: 'docs/:path*/annotations.json',
    category: 'data',
    format: 'json',
    title: '知识点正文划词注解清单',
    description: '记录在知识点文档正文上划词的术语解释（词条、出现序号、Markdown 说明）。',
    typeDefinition: `Array<{
  term: string,
  occurrence?: number,
  body: string
}>`,
    itemShape: '{ term: string, occurrence?: number, body: string }',
    defaultValue: () => [],
  },
]

/**
 * Compile a pattern into a regex and a list of parameter names
 */
function compilePattern(pattern: string): { regex: RegExp; paramNames: string[] } {
  const paramNames: string[] = []
  const clean = normalizeRelativePath(pattern)
  const escaped = clean
    .split('/')
    .map((segment) => {
      let segRegex = ''
      let lastIndex = 0
      const paramRegex = /:([a-zA-Z0-9_]+)(\*)?/g
      let m: RegExpExecArray | null
      while ((m = paramRegex.exec(segment)) !== null) {
        const literal = segment.slice(lastIndex, m.index)
        segRegex += literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const paramName = m[1]
        const isWildcard = m[2] === '*'
        paramNames.push(paramName)
        segRegex += isWildcard ? '(.+)' : '([^/]+)'
        lastIndex = paramRegex.lastIndex
      }
      const tail = segment.slice(lastIndex)
      segRegex += tail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return segRegex
    })
    .join('/')

  return {
    regex: new RegExp(`^${escaped}$`),
    paramNames,
  }
}

/**
 * Cache compiled regexes
 */
const compiledCache = new Map<string, { regex: RegExp; paramNames: string[] }>()

function getCompiled(pattern: string) {
  let cached = compiledCache.get(pattern)
  if (!cached) {
    cached = compilePattern(pattern)
    compiledCache.set(pattern, cached)
  }
  return cached
}

/**
 * Normalize any path to a slash-joined relative path with no leading/trailing slashes
 */
export function normalizeRelativePath(rawPath: string): string {
  let p = (rawPath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/+/g, '/')
    .trim()
  const m = p.match(/^users\/[^/]+\/(.+)$/)
  if (m) p = m[1]
  return p
}

/**
 * Try to match a path against an entity definition
 */
export function matchEntity<T = unknown>(rawPath: string): EntityMatch<T> | null {
  const norm = normalizeRelativePath(rawPath)
  for (const entity of FILE_ENTITIES) {
    const { regex, paramNames } = getCompiled(entity.pattern)
    const match = norm.match(regex)
    if (match) {
      const params: Record<string, string> = {}
      for (let i = 0; i < paramNames.length; i++) {
        params[paramNames[i]] = match[i + 1] ?? ''
      }
      return {
        entity: entity as unknown as FileEntityDef<T>,
        params,
        normalizedPath: norm,
      }
    }
  }
  return null
}

/**
 * Reverse-build a path from an entity ID and parameters
 */
export function resolveEntityPath(entityId: string, params: Record<string, string>): string {
  const entity = FILE_ENTITIES.find((e) => e.id === entityId)
  if (!entity) throw new Error(`未知的实体 ID: ${entityId}`)

  let resolved = entity.pattern
  for (const [k, v] of Object.entries(params)) {
    resolved = resolved.replace(`:${k}*`, v).replace(`:${k}`, v)
  }
  return normalizeRelativePath(resolved)
}

/**
 * Auto-derive the Data Manifest prompt handed to the agent (data asset and file contract spec)
 */
export function generateDataManifestPrompt(): string {
  const lines: string[] = [
    '## 数据资产契约与文件存储规范（Data Manifest）',
    '所有业务状态、诊断数据与学习文档均以真实文件存储。Agent 可直接使用 `files.*` 读写消费：',
    '',
  ]

  for (const item of FILE_ENTITIES) {
    lines.push(`### [${item.category === 'document' ? '文档文件' : '数据文件'}] ${item.title} (${item.id})`)
    lines.push(`- 文件路径模式: \`${item.pattern}\``)
    lines.push(`- 格式类型: \`${item.format.toUpperCase()}\``)
    lines.push(`- 用途说明: ${item.description}`)

    if (item.category === 'data') {
      lines.push('- 消费方式: 文本读取后执行 `JSON.parse((await files.read(path)).content)`')
      if (item.typeDefinition) {
        lines.push('- 反序列化数据结构:')
        lines.push('```typescript')
        lines.push(item.typeDefinition)
        lines.push('```')
      }
      if (item.itemShape) {
        lines.push(`- 列表元素形状: \`${item.itemShape}\``)
      }
    } else {
      lines.push('- 消费方式: 直接作为 Markdown/纯文本读写（`files.read` / `files.write` / `files.edit`）')
    }
    lines.push('')
  }

  return lines.join('\n')
}

