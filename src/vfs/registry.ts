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
    title: 'Personal study note',
    description: 'Private note attached to a specific knowledge point (e.g. mistake book, excerpts, reflections).',
    defaultValue: () => '',
    params: [
      { name: 'path*', description: 'Owning node path', example: 'Calculus/Limit' },
      { name: 'title', description: 'Knowledge point title', example: 'Limit' },
      { name: 'name', description: 'Note name', example: 'Mistake book' },
    ],
  },

  // 2. Node metadata and state file (structured JSON data)
  {
    id: 'node-meta',
    pattern: 'docs/:path*/:title.meta.json',
    category: 'data',
    format: 'json',
    title: 'Knowledge point metadata and learning state',
    description: 'Knowledge point ID, prerequisite dependencies, mastery assessment, and mistake records.',
    typeDefinition: `{
  version: number,
  id: string,
  title: string,
  description: string,
  status: "learning" | "mastered",
  learning?: {
    mastery: number, // mastery score, 0~100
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
    title: 'Teaching document body',
    description: 'The main teaching and explanation document for a knowledge point, including Markdown and formulas.',
    defaultValue: () => '',
    params: [
      { name: 'path*', description: 'Owning goal or parent node path (multi-level allowed)', example: 'Calculus/Limit' },
      { name: 'title', description: 'Knowledge point title', example: 'Squeeze theorem' },
    ],
  },

  // 5. Cross-session long-term memory (structured JSON data)
  {
    id: 'mind-memory',
    pattern: 'mind/:key.json',
    category: 'data',
    format: 'json',
    title: 'Long-term cross-session memory entry',
    description: "Persisted conclusions about the user's long-term habits, conventions, and weak concepts.",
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
    title: 'Learner profile and preferences',
    description: "The learner's nickname, education, major, current skills, and study preferences.",
    typeDefinition: `{
  nickname: string,
  education?: string,
  major?: string,
  experience?: string,
  masteredSkills: string[],
  preferences?: Record<string, unknown>
}`,
    itemShape: 'Each element of masteredSkills is a string',
    defaultValue: () => ({ nickname: '', masteredSkills: [] }),
  },

  // 7. Goal data relay station (structured JSON data)
  {
    id: 'goal-relay',
    pattern: 'docs/:goal/relay.json',
    category: 'data',
    format: 'json',
    title: 'Data relay station (goal-level shared)',
    description: 'Hand-off station for role and each work under one goal: indexed by name, with description, tags, and auto read/write logs; no TTL.',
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
    itemShape: 'Each record in the records dictionary is { name, description, tags, data, createdAt, updatedAt, revision, logs }',
    defaultValue: () => ({ version: 1, records: {} }),
  },

  // 8. Node exam and assessment definition (structured JSON data)
  {
    id: 'node-exam',
    pattern: 'docs/:path*/exams/:examId.json',
    category: 'data',
    format: 'json',
    title: 'Standalone exam paper and attempt records for a knowledge point',
    description: 'Paper definition, question bank, and past attempt batches attached to a knowledge point. Questions are written when composing the paper; grading and mistake explanations are added when reviewing.',
    typeDefinition: `{
  id: string,
  nodeId: string,
  goalId?: string,
  title: string,
  kind: "quiz" | "test" | "exam" | "openbook", // quiz (in-class quiz) | test (unit test) | exam (comprehensive exam) | openbook (open-book)
  level: "easy" | "medium" | "hard" | "extreme",
  minutes: number, // time limit in minutes (0 = unlimited; with questions, suggested >= questions * 2)
  createdAt: number,
  questions: Array<{
    id: string,
    type: "single" | "multiple" | "truefalse" | "fill" | "short",
    stem: string, // Markdown stem, formulas supported
    points: number,
    options?: Array<{ id: string, text: string }>,
    answer?: string[], // reference answer
    rubric?: string,
    image?: string // optional SVG source
  }>,
  attempts: Array<{
    id: string,
    startedAt: number,
    endedAt?: number,
    status: "ongoing" | "submitted" | "graded" | "abandoned",
    answers: Array<{ questionId: string, value: string[], text?: string }>, // user answer (read-only)
    results?: Array<{ questionId: string, correct: boolean | null, score: number, maxScore: number, comment?: string, by: "system" | "agent" }>,
    passed?: boolean,
    summary?: string,
    explanation?: string // detailed mistake analysis (Markdown)
  }>
}`,
    itemShape: 'questions entries are question objects; attempts entries are past attempt records',
    defaultValue: () => ({ id: '', nodeId: '', title: '', kind: 'quiz', level: 'easy', minutes: 15, questions: [], attempts: [] }),
    params: [
      { name: 'path*', description: 'Owning node path (provided in the api.node.list receipt)', example: 'Calculus/Limit' },
      { name: 'examId', description: 'Unique paper identifier (do not include the .json suffix)', example: 'ex_limit_1' },
    ],
  },
  // 8b. Global standalone exam
  {
    id: 'exam-item',
    pattern: 'exams/:examId.json',
    category: 'data',
    format: 'json',
    title: 'Standalone paper definition and question bank',
    description: 'Question list, paper attributes, and scores for a specific paper.',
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
    itemShape: 'questions entries are question objects; attempts entries are past answer records',
    defaultValue: () => ({ id: '', nodeId: '', title: '', kind: 'quiz', level: 'easy', minutes: 15, questions: [], attempts: [] }),
  },
  // 9. Superdoc (interactive HTML page)
  {
    id: 'superdoc-item',
    pattern: 'docs/:path*/superdocs/:name.html',
    category: 'document',
    format: 'html',
    title: 'Interactive HTML document for a node',
    description: 'Standalone interactive page bound to a knowledge point (HTML/SVG/JS), supports var(--color-*) theme variables, <moji-markdown> tags, and api.method.call persisted script calls. After writing, display it in the UI with api.ui.superdoc(path, name). Scripts share the execute channel with the agent (can read/write nodes and files) and carry elevated permissions.',
    defaultValue: () => '<!DOCTYPE html><html><body></body></html>',
    params: [
      { name: 'path*', description: 'Owning node path (provided in the api.node.list receipt)', example: 'Calculus/Limit' },
      { name: 'name', description: 'Superdoc name; use the .sdoc suffix uniformly (lands as <name>.sdoc.html; regular web pages are .html, do not mix the two)', example: 'limit-convergence-lab.sdoc' },
    ],
  },
  // 10. Goal static assets and multimedia resources
  {
    id: 'static-res',
    pattern: 'docs/:goal/static/:filename',
    category: 'document',
    format: 'binary',
    title: 'Goal static media and asset library',
    description: 'Images, audio, PDFs, and other files under the current learning goal, referenced directly in the body with standard Markdown syntax.',
    defaultValue: () => '',
  },
  // 11. Goal-level persisted function source
  {
    id: 'method-code',
    pattern: 'docs/:goal/methods/:name.js',
    category: 'data',
    format: 'text',
    title: 'Goal-level persisted function source',
    description: 'JS function source reused across conversations; the first argument is api, callable from method.call or a superdoc.',
    defaultValue: () => '((api, ...args) => {})',
  },
  // 12. Workflow definitions and procedure templates
  {
    id: 'workflow-def',
    pattern: 'workflows/:name.json',
    category: 'data',
    format: 'json',
    title: 'Workflow procedure config and task instruction',
    description: 'Legacy workflow registry file (read-only compatibility); new workflows are registered per agent and no longer triggered from here.',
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
    title: 'Effective reading facts and progress ledger',
    description: 'Effective reading time, viewport reach ratio (reach ≥ 0.6), and reading session details for each knowledge point and section under the current goal.',
    defaultValue: () => ({ sessions: [], sections: {} }),
  },
  // 14. Body selection annotation list
  {
    id: 'node-annotations',
    pattern: 'docs/:path*/annotations.json',
    category: 'data',
    format: 'json',
    title: 'Selection annotation list for the document body',
    description: 'Term explanations for selections in the knowledge point body (term, occurrence index, Markdown explanation).',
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
  if (!entity) throw new Error(`Unknown entity ID: ${entityId}`)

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
    '## Data Asset Contract and File Storage Spec (Data Manifest)',
    'All business state, diagnostic data, and study documents are persisted as real files. The agent can read/write them directly via `files.*`:',
    '',
  ]

  for (const item of FILE_ENTITIES) {
    lines.push(`### [${item.category === 'document' ? 'Document' : 'Data'}] ${item.title} (${item.id})`)
    lines.push(`- File path pattern: \`${item.pattern}\``)
    lines.push(`- Format type: \`${item.format.toUpperCase()}\``)
    lines.push(`- Purpose: ${item.description}`)

    if (item.category === 'data') {
      lines.push('- Consumption: read the text and run `JSON.parse((await files.read(path)).content)`')
      if (item.typeDefinition) {
        lines.push('- Deserialized data structure:')
        lines.push('```typescript')
        lines.push(item.typeDefinition)
        lines.push('```')
      }
      if (item.itemShape) {
        lines.push(`- List element shape: \`${item.itemShape}\``)
      }
    } else {
      lines.push('- Consumption: read/write directly as Markdown/plain text (`files.read` / `files.write` / `files.edit`)')
    }
    lines.push('')
  }

  return lines.join('\n')
}

