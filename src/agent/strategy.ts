/**
 * Agent strategy: each agent's own set of "role layer / work layer" strategy classes.
 *
 * Difference from the old writing strategy (global tutor persona + document format):
 * - **Stored per Agent**: the strategy hangs on AgentProfile.strategies, not global settings;
 * - **Layered**: the role layer decides "how this Agent communicates and schedules", the work
 *   layer decides "how the work it dispatches is executed"; each layer picks its own strategy.
 * - **Strategy class + concrete strategy**: a strategy class is a switchable group of options
 *   (e.g. under "tutor persona" there are standard / concise / ADHD); the runtime injects the
 *   currently selected entry of that class.
 *
 * Injection follows the old writing strategy's discipline:
 * - The role layer enters the system prompt (effective at initialization); when switching
 *   midway through a conversation, a hidden assistant message is prepended before this round's
 *   user message, affecting only later history, not rewriting existing context.
 * - The work layer is injected in the system prompt at work creation; each new work takes the
 *   currently selected strategy.
 * The dedup criterion keys off Conversation.strategyDigests (summary stored only, not copy).
 */

import type { ConversationMessage } from './types'
import { t } from '../i18n'
import { DOC_FORMATS, type DocFormat } from './docFormat'
import { PERSONAS, type Persona } from './persona'

export type AgentStrategyLayer = 'role' | 'work'

export interface AgentStrategyOption {
  id: string
  label: string
  /** Short name shown where space is tight; falls back to label by default */
  short?: string
  description?: string
  /** The full strategy segment entering context */
  instruction: string
}

/** One strategy class: different approaches to the same thing; the runtime selects only one */
export interface AgentStrategyClass {
  id: string
  label: string
  description?: string
  options: AgentStrategyOption[]
  /** Currently selected option id; normalization guarantees it exists */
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

/** Legacy built-in persona / document format → the tutor's two default strategy classes */
export function defaultTutorStrategies(): AgentStrategySet {
  return {
    role: [
      {
        id: 'persona',
        label: 'Tutor persona',
        description: 'The tutor\'s personality, tone, and teaching style in conversation',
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
        label: 'Document format',
        description: 'How teaching documents are laid out in work delegated by the tutor',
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

/** Custom persona / format from old settings must also migrate into the tutor's strategy classes; do not silently drop them */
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

/** Normalize; returns undefined when there is no strategies field (let the tutor's migration logic take over) */
export function normalizeAgentStrategies(raw: unknown): AgentStrategySet | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const rec = raw as Partial<AgentStrategySet>
  return { role: normalizeLayer(rec.role), work: normalizeLayer(rec.work) }
}

const CJK_TEXT = /[\u3400-\u9fff]/

type BuiltinOption = Pick<AgentStrategyOption, 'label' | 'short' | 'description' | 'instruction'>

function refreshBuiltinClass(
  cls: AgentStrategyClass,
  builtins: Map<string, BuiltinOption>,
): AgentStrategyClass {
  const options = cls.options.map((opt) => {
    const source = builtins.get(opt.id)
    // Built-in instructions are English; replace only legacy persisted Chinese prompt text.
    if (!source || !CJK_TEXT.test(opt.instruction)) return opt
    return {
      ...opt,
      label: source.label,
      ...(source.short ? { short: source.short } : {}),
      ...(source.description ? { description: source.description } : {}),
      instruction: source.instruction,
    }
  })
  return { ...cls, options }
}

/**
 * Built-in strategy prompts are unified in English, while their display metadata stays
 * localized through i18n. Profiles persisted before the English migration may still carry
 * Chinese instruction bodies; refresh those built-in entries while leaving custom classes and
 * custom options alone.
 */
export function refreshBuiltinStrategies(set: AgentStrategySet): AgentStrategySet {
  const personas = new Map<string, BuiltinOption>(
    PERSONAS.map((p) => [p.id, { label: p.label, short: p.short, description: p.role, instruction: p.instruction }]),
  )
  const formats = new Map<string, BuiltinOption>(
    DOC_FORMATS.map((f) => [f.id, { label: f.label, short: f.short, description: f.desc, instruction: f.instruction }]),
  )
  return {
    ...set,
    role: set.role.map((cls) => (cls.id === 'persona' ? refreshBuiltinClass(cls, personas) : cls)),
    work: set.work.map((cls) => (cls.id === 'doc-format' ? refreshBuiltinClass(cls, formats) : cls)),
  }
}

export function strategyClassesOf(
  profile: { strategies?: AgentStrategySet } | undefined,
  layer: AgentStrategyLayer,
): AgentStrategyClass[] {
  return profile?.strategies?.[layer] ?? []
}

/** The currently selected strategy entry (falls back to the first item when data is incomplete) */
export function selectedStrategyOf<
  T extends { strategies?: AgentStrategySet } | undefined,
>(profile: T, layer: AgentStrategyLayer, classId: string): AgentStrategyOption | undefined {
  const cls = strategyClassesOf(profile, layer).find((c) => c.id === classId)
  if (!cls) return undefined
  return cls.options.find((o) => o.id === cls.selected) ?? cls.options[0]
}

/** One layer's strategy injection text: each entry carries a "strategy class · strategy" heading up front, kept self-contained */
export function strategyPromptOf(
  profile: { strategies?: AgentStrategySet } | undefined,
  layer: AgentStrategyLayer,
): string {
  const parts: string[] = []
  for (const cls of strategyClassesOf(profile, layer)) {
    const opt = cls.options.find((o) => o.id === cls.selected) ?? cls.options[0]
    if (!opt?.instruction.trim()) continue
    parts.push([
      `[${cls.id} · ${opt.id}]`,
      opt.instruction.trim(),
    ].join('\n'))
  }
  return parts.join('\n\n')
}

/** The summary is used only for "whether it was switched", not for context content */
export function strategyDigestOf(
  profile: { strategies?: AgentStrategySet } | undefined,
  layer: AgentStrategyLayer,
): string {
  return strategyClassesOf(profile, layer)
    .map((cls) => `${cls.id}=${cls.selected}`)
    .join('|')
}

/* ---------- agent self-service strategy ---------- */

/** Synthetic bubble module id: an agent changing its own strategy uses the same visible form as app settings. */
export const AGENT_STRATEGY_SETTING_ID = 'agent.strategy'

/** Selection shape accepted from the sandbox: { role: { classId: optionId }, work: { ... } }. */
export type AgentStrategySelection = Partial<Record<AgentStrategyLayer, Record<string, string>>>

export interface AgentStrategyOptionView {
  id: string
  label: string
  short?: string
  description?: string
  selected: boolean
}

export interface AgentStrategyClassView {
  id: string
  label: string
  description?: string
  selected: string
  options: AgentStrategyOptionView[]
}

/** Serializable view for `api.agent.strategies()` and the setting bubble form. */
export interface AgentStrategyView {
  role: AgentStrategyClassView[]
  work: AgentStrategyClassView[]
}

export interface AgentStrategyChange {
  layer: AgentStrategyLayer
  classId: string
  optionId: string
}

function strategyClassViewOf(classes: AgentStrategyClass[]): AgentStrategyClassView[] {
  return classes.map((cls) => {
    const selected = cls.options.some((option) => option.id === cls.selected)
      ? cls.selected
      : (cls.options[0]?.id ?? '')
    return {
      id: cls.id,
      label: cls.label,
      ...(cls.description ? { description: cls.description } : {}),
      selected,
      options: cls.options.map((option) => ({
        id: option.id,
        label: option.label,
        ...(option.short ? { short: option.short } : {}),
        ...(option.description ? { description: option.description } : {}),
        selected: option.id === selected,
      })),
    }
  })
}

export function agentStrategyViewOf(
  profile: { strategies?: AgentStrategySet } | undefined,
): AgentStrategyView {
  return {
    role: strategyClassViewOf(strategyClassesOf(profile, 'role')),
    work: strategyClassViewOf(strategyClassesOf(profile, 'work')),
  }
}

function copyStrategySet(set: AgentStrategySet): AgentStrategySet {
  return {
    role: set.role.map((cls) => ({ ...cls, options: cls.options.map((option) => ({ ...option })) })),
    work: set.work.map((cls) => ({ ...cls, options: cls.options.map((option) => ({ ...option })) })),
  }
}

/**
 * Validate and apply a layer → class → option selection onto a copy of this agent's strategies.
 * Unknown layers / classes / options and no-op selections fail without touching anything.
 */
export function applyAgentStrategySelection(
  profile: { strategies?: AgentStrategySet } | undefined,
  raw: unknown,
):
  | { ok: true; strategies: AgentStrategySet; selection: AgentStrategySelection; changed: AgentStrategyChange[] }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'strategy selection must be an object like { role: { classId: optionId } }' }
  }
  const base = profile?.strategies ?? { role: [], work: [] }
  const next = copyStrategySet(base)
  const selection: AgentStrategySelection = {}
  const changed: AgentStrategyChange[] = []
  for (const [layer, value] of Object.entries(raw as Record<string, unknown>)) {
    if (layer !== 'role' && layer !== 'work') {
      return { ok: false, error: `unknown strategy layer "${layer}"; use "role" or "work"` }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: `strategy selection for "${layer}" must be an object of classId → optionId` }
    }
    const entries = Object.entries(value as Record<string, unknown>)
    if (!entries.length) continue
    const target = selection[layer] ?? {}
    selection[layer] = target
    for (const [classId, rawOptionId] of entries) {
      if (typeof rawOptionId !== 'string' || !rawOptionId.trim()) {
        return { ok: false, error: `strategy "${layer}.${classId}" needs a non-empty option id` }
      }
      const optionId = rawOptionId.trim()
      const cls = next[layer].find((item) => item.id === classId)
      if (!cls) {
        const allowed = next[layer].map((item) => item.id).join(', ') || '(none)'
        return { ok: false, error: `no strategy class "${classId}" in the ${layer} layer; available: ${allowed}` }
      }
      const option = cls.options.find((item) => item.id === optionId)
      if (!option) {
        const allowed = cls.options.map((item) => item.id).join(', ') || '(none)'
        return { ok: false, error: `no strategy option "${optionId}" in ${layer}.${classId}; available: ${allowed}` }
      }
      target[classId] = optionId
      if (cls.selected !== optionId) {
        cls.selected = optionId
        changed.push({ layer, classId, optionId })
      }
    }
  }
  if (!changed.length) return { ok: false, error: 'the selection does not change any strategy' }
  return { ok: true, strategies: next, selection, changed }
}

/** Append the hidden message for switching strategy (the role layer calls this on send; work initialization does not go through here) */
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
    mark: t(layer === 'role' ? 'Role-layer strategies' : 'Work-layer strategies'),
    agentStrategy: `${layer}:${digest}`,
    inject: 'prompt',
  }
}

/** Whether a live message carries this selected strategy (retired ones are folded into the summary and do not count) */
export function needsAgentStrategyAnnounce(
  messages: ConversationMessage[],
  profile: { strategies?: AgentStrategySet },
  layer: AgentStrategyLayer,
): boolean {
  const digest = strategyDigestOf(profile, layer)
  if (!digest) return false
  return !messages.some((m) => !m.retired && m.agentStrategy === `${layer}:${digest}`)
}
