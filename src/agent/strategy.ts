/**
 * Agent 策略：每个智能体自己的一套「角色层 / 工作层」策略类。
 *
 * 与旧的写作策略（全局导师人格 + 文档格式）的区别：
 * - **按 Agent 存**：策略挂在 AgentProfile.strategies 上，不跟随全局设置；
 * - **分层**：role 层决定「这位 Agent 怎么沟通、怎么调度」，work 层决定
 *   「它派出去的工作怎么执行」；两层各自选各自的策略。
 * - **策略类 + 具体策略**：一个策略类是一组可切换的选项（例如「导师人格」
 *   下面有标准 / 简洁 / ADHD），运行时注入该类当前选中的那一条。
 *
 * 注入方式沿用旧写作策略的纪律：
 * - role 层进入系统提示词（初始化时即生效）；对话中途切换时，在当轮用户消息前
 *   追加一条隐藏 assistant 消息，只影响之后的历史，不改写已有上下文。
 * - work 层在 work 创建时的系统提示词里注入；每次新建 work 都取当前选中的策略。
 * 去重判据认 Conversation.strategyDigests（只存摘要，不靠文案）。
 */

import type { ConversationMessage } from './types'
import { t } from '../i18n'
import { DOC_FORMATS, type DocFormat } from './docFormat'
import { PERSONAS, type Persona } from './persona'

export type AgentStrategyLayer = 'role' | 'work'

export interface AgentStrategyOption {
  id: string
  label: string
  /** 空间紧张处显示的短名；缺省回落 label */
  short?: string
  description?: string
  /** 进入上下文的那一段完整策略 */
  instruction: string
}

/** 一类策略：同一件事的不同做法，运行时只选其中一条 */
export interface AgentStrategyClass {
  id: string
  label: string
  description?: string
  options: AgentStrategyOption[]
  /** 当前选中的 option id；归一化时保证它一定存在 */
  selected: string
}

export interface AgentStrategySet {
  role: AgentStrategyClass[]
  work: AgentStrategyClass[]
}

const MAX_LABEL = 40
const MAX_DESC = 160
const MAX_INSTRUCTION = 12_000

const clean = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

const safeId = (value: unknown): string => {
  const id = typeof value === 'string' ? value.trim() : ''
  if (!id || id.length > 80 || /[\\/\s]/.test(id)) return ''
  return id
}

/** 老版内置人格 / 文档格式 → 导师龟的两类默认策略 */
export function defaultTutorStrategies(): AgentStrategySet {
  return {
    role: [
      {
        id: 'persona',
        label: '导师人格',
        description: '导师在对话里的性格、语气与教学方式',
        options: PERSONAS.map((p) => ({
          id: p.id,
          label: p.label,
          short: p.short,
          description: p.role,
          instruction: p.instruction,
        })),
        selected: 'standard',
      },
    ],
    work: [
      {
        id: 'doc-format',
        label: '文档格式',
        description: '导师派出的 work 写教学文档时的排版方式',
        options: DOC_FORMATS.map((f) => ({
          id: f.id,
          label: f.label,
          short: f.short,
          description: f.desc,
          instruction: f.instruction,
        })),
        selected: 'hybrid',
      },
    ],
  }
}

/** 旧设置里的自定义人格 / 格式也要迁进导师龟的策略类，不能静默丢掉 */
export function migrateTutorStrategies(src: {
  persona?: unknown
  customPersonas?: Persona[]
  docFormat?: unknown
  customDocFormats?: DocFormat[]
}): AgentStrategySet {
  const base = defaultTutorStrategies()
  const customPersonas = Array.isArray(src.customPersonas) ? src.customPersonas : []
  const customFormats = Array.isArray(src.customDocFormats) ? src.customDocFormats : []
  const role = base.role[0]
  const work = base.work[0]
  for (const p of customPersonas) {
    if (!p || typeof p.id !== 'string' || !p.id.trim() || role.options.some((o) => o.id === p.id)) continue
    role.options.push({
      id: p.id,
      label: p.label,
      short: p.short,
      description: p.role || p.tagline,
      instruction: p.instruction,
    })
  }
  for (const f of customFormats) {
    if (!f || typeof f.id !== 'string' || !f.id.trim() || work.options.some((o) => o.id === f.id)) continue
    work.options.push({
      id: f.id,
      label: f.label,
      short: f.short,
      description: f.desc,
      instruction: f.instruction,
    })
  }
  role.selected = role.options.some((o) => o.id === src.persona) ? String(src.persona) : role.selected
  work.selected = work.options.some((o) => o.id === src.docFormat) ? String(src.docFormat) : work.selected
  return { role: [role], work: [work] }
}

function normalizeLayer(raw: unknown): AgentStrategyClass[] {
  if (!Array.isArray(raw)) return []
  const classes: AgentStrategyClass[] = []
  const seenClasses = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<AgentStrategyClass>
    const id = safeId(rec.id)
    if (!id || seenClasses.has(id)) continue
    const label = clean(rec.label, MAX_LABEL)
    if (!label) continue
    const description = clean(rec.description, MAX_DESC)
    const options: AgentStrategyOption[] = []
    const seenOptions = new Set<string>()
    if (Array.isArray(rec.options)) {
      for (const option of rec.options) {
        if (!option || typeof option !== 'object') continue
        const opt = option as Partial<AgentStrategyOption>
        const optionId = safeId(opt.id)
        const optionLabel = clean(opt.label, MAX_LABEL)
        const instruction = clean(opt.instruction, MAX_INSTRUCTION)
        if (!optionId || !optionLabel || !instruction || seenOptions.has(optionId)) continue
        seenOptions.add(optionId)
        options.push({
          id: optionId,
          label: optionLabel,
          ...(clean(opt.short, MAX_LABEL) ? { short: clean(opt.short, MAX_LABEL) } : {}),
          ...(clean(opt.description, MAX_DESC) ? { description: clean(opt.description, MAX_DESC) } : {}),
          instruction,
        })
      }
    }
    if (!options.length) continue
    seenClasses.add(id)
    const selected = options.some((o) => o.id === rec.selected) ? String(rec.selected) : options[0].id
    classes.push({
      id,
      label,
      ...(description ? { description } : {}),
      options,
      selected,
    })
  }
  return classes
}

/** 归一化；没有 strategies 字段时返回 undefined（让导师龟的迁移逻辑接手） */
export function normalizeAgentStrategies(raw: unknown): AgentStrategySet | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const rec = raw as Partial<AgentStrategySet>
  return { role: normalizeLayer(rec.role), work: normalizeLayer(rec.work) }
}

export function strategyClassesOf(
  profile: { strategies?: AgentStrategySet } | undefined,
  layer: AgentStrategyLayer,
): AgentStrategyClass[] {
  return profile?.strategies?.[layer] ?? []
}

/** 当前选中的那条策略（数据不完整时回落第一项） */
export function selectedStrategyOf<
  T extends { strategies?: AgentStrategySet } | undefined,
>(profile: T, layer: AgentStrategyLayer, classId: string): AgentStrategyOption | undefined {
  const cls = strategyClassesOf(profile, layer).find((c) => c.id === classId)
  if (!cls) return undefined
  return cls.options.find((o) => o.id === cls.selected) ?? cls.options[0]
}

/** 一层策略注入文本：每条前面带「策略类 · 策略」标题，保持自足 */
export function strategyPromptOf(
  profile: { strategies?: AgentStrategySet } | undefined,
  layer: AgentStrategyLayer,
): string {
  const parts: string[] = []
  for (const cls of strategyClassesOf(profile, layer)) {
    const opt = cls.options.find((o) => o.id === cls.selected) ?? cls.options[0]
    if (!opt?.instruction.trim()) continue
    parts.push([
      `【${cls.label} · ${opt.label}】`,
      opt.instruction.trim(),
    ].join('\n'))
  }
  return parts.join('\n\n')
}

/** 摘要只用于「切换过没有」的判断，不参与上下文内容 */
export function strategyDigestOf(
  profile: { strategies?: AgentStrategySet } | undefined,
  layer: AgentStrategyLayer,
): string {
  return strategyClassesOf(profile, layer)
    .map((cls) => `${cls.id}=${cls.selected}`)
    .join('|')
}

/** 追加切换策略的隐藏消息（role 层在发送时调用；work 初始化不走这里） */
export function agentStrategyMessage(
  profile: { strategies?: AgentStrategySet },
  layer: AgentStrategyLayer,
  at: number,
  uuid: string,
): ConversationMessage | null {
  const digest = strategyDigestOf(profile, layer)
  const text = strategyPromptOf(profile, layer)
  if (!digest || !text) return null
  return {
    id: uuid,
    role: 'assistant',
    parts: [{ type: 'text', text }],
    ts: at,
    hidden: true,
    mark: t(layer === 'role' ? 'Role 层策略' : 'Work 层策略'),
    agentStrategy: `${layer}:${digest}`,
    inject: 'prompt',
  }
}

/** 一条活消息里有没有这次选中的策略（retired 的会被折进摘要，不算） */
export function needsAgentStrategyAnnounce(
  messages: ConversationMessage[],
  profile: { strategies?: AgentStrategySet },
  layer: AgentStrategyLayer,
): boolean {
  const digest = strategyDigestOf(profile, layer)
  if (!digest) return false
  return !messages.some((m) => !m.retired && m.agentStrategy === `${layer}:${digest}`)
}
