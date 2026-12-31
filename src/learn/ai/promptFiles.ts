/**
 * Prompt file runtime: assembles the system prompt from 'built-in read-only sections + external
 * files', in the order set on the settings page.
 *
 * Shared files (`prompts/`) remain an opt-in candidate pool: they enter a layer only if listed
 * in that layer's order for the agent. For an external agent, prompt files under its own
 * `agents/{id}/prompts/` are part of the agent itself and auto-apply in file order; the user
 * only adjusts their order / disables them in agent.json.
 *
 * Current settings and the external file pool are re-read on every call, with no module-level
 * cache: reordering, enabling/disabling, or editing an xml on the local files page takes effect
 * on the next turn.
 */
import type { AgentProfileId, AgentPrompt } from '../../agent/agentProfile'
import { isBuiltinAgentId } from '../../agent/agentSchema'
import type { PromptFileSettings, PromptFileLayer } from '../../agent/promptFiles'
import { getExternalPromptFiles, type PromptFileScope } from '../../agent/promptFileStore'
import { getAgentPromptSections } from './promptSections'
import type { PromptAssemblyOptions } from './promptFrames'
import {
  WORK_SYSTEM_SECTION_ORDER,
  WORK_SYSTEM_SECTION_TITLES,
  workSystemSections,
} from './workSystem'

export interface PromptFileItem {
  id: string
  name: string
  layer: PromptFileLayer
  builtin: boolean
  /** File name of the external file under prompts/ (including .xml; legacy .md accepted) */
  fileName?: string
  /** Relative path of the external file (including .xml; used when the local files tab opens it) */
  relPath?: string
  /** Ownership of the external file: shared / specific to one agent */
  scope?: PromptFileScope
  /** Agent id for an agent-specific file */
  agentId?: string
  /** Current order, starting at 1 */
  order: number
  enabled: boolean
  /** Base section: always pinned to the top, cannot be disabled */
  pinned?: boolean
  /** Dedicated prompt attached to the Agent entity (not a file) */
  inline?: boolean
  content: string
}

interface FilePart {
  id: string
  name: string
  content: string
  fileName?: string
  relPath?: string
  scope?: PromptFileScope
  agentId?: string
  pinned?: boolean
  inline?: boolean
}

/** Stable settings-file ids: keep the historic `work-base` / `work-capabilities` ids for compatibility */
const WORK_SECTION_FILE_IDS: Record<string, string> = {
  base: 'work-base',
  learningBase: 'work-learning-base',
  capabilities: 'work-capabilities',
}

function builtinParts(agent: AgentProfileId, layer: PromptFileLayer, opts?: PromptAssemblyOptions): FilePart[] {
  if (layer === 'role') {
    return getAgentPromptSections(agent, opts).map((section) => ({
      id: section.id,
      name: section.title,
      content: section.content,
      ...(section.pinned ? { pinned: true } : {}),
    }))
  }
  const sections = workSystemSections(agent, opts)
  return WORK_SYSTEM_SECTION_ORDER.map((id) => ({
    id: WORK_SECTION_FILE_IDS[id] ?? `work-${id}`,
    name: WORK_SYSTEM_SECTION_TITLES[id],
    content: sections[id],
    ...(id === 'base' || id === 'learningBase' ? { pinned: true } : {}),
  })).filter((part) => part.content.trim())
}

/**
 * Candidate external files visible to the current agent: shared + that agent's own. Whether they
 * are actually injected is decided by each layer's order; see listPromptFiles.
 */
function externalParts(agent: AgentProfileId): FilePart[] {
  return getExternalPromptFiles(agent).map((file) => ({
    id: file.id,
    name: file.name,
    content: file.content,
    fileName: file.fileName,
    relPath: file.relPath,
    scope: file.scope,
    ...(file.agentId ? { agentId: file.agentId } : {}),
  }))
}

function disabledIds(
  agent: AgentProfileId,
  layer: PromptFileLayer,
  settings: PromptFileSettings,
): Set<string> {
  const list = settings.disabled?.[agent]?.[layer]
  return new Set(Array.isArray(list) ? list : [])
}

/** Entity-specific prompt: filtered by layer, always appended after files (does not occupy the file order table) */
function inlineParts(layer: PromptFileLayer, prompts: AgentPrompt[]): FilePart[] {
  return prompts
    .filter((prompt) => (prompt.layer ?? 'role') === layer && prompt.content.trim())
    .map((prompt) => ({
      id: `inline:${prompt.id}`,
      name: prompt.name.trim() || 'Exclusive prompts',
      content: prompt.content,
      inline: true,
    }))
}

/**
 * All files for the current agent in one layer (including disabled ones), ordered by injection
 * order.
 *
 * Built-in sections are always in this layer; an external file counts as 'added' only when it
 * explicitly appears in the order. A new built-in section absent from the order table is auto-
 * appended at the end; external files are not auto-applied — that is the difference between
 * opt-in and the old 'once a file exists it is all applied' behavior.
 */
export function listPromptFiles(
  agent: AgentProfileId,
  layer: PromptFileLayer,
  settings: PromptFileSettings,
  inlinePrompts: AgentPrompt[] = [],
  /**
   * Owning Agent for a built-in section. Defaults to the agent itself: built-in roles get the full
   * role/work face, external agents get the generic execution base only; external files and
   * order are always computed by the agent's own id.
   */
  builtinAgent: AgentProfileId = agent,
  /**
   * Conditional-block options (compact turn / file-content task / skills mounted). Omitted means
   * the complete static copy: settings previews and tests see every block; the runtime passes the
   * real turn facts so irrelevant blocks are skipped.
   */
  opts?: PromptAssemblyOptions,
): PromptFileItem[] {
  const builtin = builtinParts(builtinAgent, layer, opts)
  const external = externalParts(agent)
  const all = [...builtin, ...external]
  const byId = new Map(all.map((part) => [part.id, part]))
  const configured = settings.order?.[agent]?.[layer]
  const ordered: FilePart[] = []
  // Base sections are always on top: built-in pinned sections first, then the user order, then the remaining built-in sections
  for (const part of builtin) {
    if (part.pinned && byId.has(part.id)) {
      ordered.push(part)
      byId.delete(part.id)
    }
  }
  if (Array.isArray(configured)) {
    for (const id of configured) {
      const part = byId.get(id)
      if (part) {
        ordered.push(part)
        byId.delete(id)
      }
    }
  }
  // Built-in sections must be present; ones not listed in order are filled in by default order.
  for (const part of builtin) {
    if (byId.has(part.id)) {
      ordered.push(part)
      byId.delete(part.id)
    }
  }
  // An external agent's own prompt files are part of its directory contract: auto-apply any file
  // under agents/{id}/prompts/ that is not listed in order yet (the user orders/disables them).
  if (!isBuiltinAgentId(agent)) {
    for (const part of external) {
      if (part.agentId === agent && byId.has(part.id)) {
        ordered.push(part)
        byId.delete(part.id)
      }
    }
  }
  // Entity-specific prompts are not files: they do not take part in order / disabled, and are appended straight to the end of this layer.
  ordered.push(...inlineParts(layer, inlinePrompts))
  const disabled = disabledIds(agent, layer, settings)
  return ordered.map((part, idx) => ({
    id: part.id,
    name: part.name,
    layer,
    builtin: builtin.some((b) => b.id === part.id),
    ...(part.fileName ? { fileName: part.fileName } : {}),
    ...(part.relPath ? { relPath: part.relPath } : {}),
    ...(part.scope ? { scope: part.scope } : {}),
    ...(part.agentId ? { agentId: part.agentId } : {}),
    ...(part.pinned ? { pinned: true } : {}),
    ...(part.inline ? { inline: true } : {}),
    order: idx + 1,
    enabled: part.pinned || part.inline ? true : !disabled.has(part.id),
    content: part.content,
  }))
}

/** Assemble the system prompt from the current file order and enable/disable state; skip empty-content files. */
export function buildPromptFileSystem(
  agent: AgentProfileId,
  layer: PromptFileLayer,
  settings: PromptFileSettings,
  inlinePrompts: AgentPrompt[] = [],
  builtinAgent: AgentProfileId = agent,
  opts?: PromptAssemblyOptions,
): string {
  return listPromptFiles(agent, layer, settings, inlinePrompts, builtinAgent, opts)
    .filter((file) => file.enabled && file.content.trim())
    .map((file) => file.content.trim())
    .join('\n\n')
}
