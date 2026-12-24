/**
 * Reads the content-generation format contracts from the built-in `@unyra` virtual directory.
 *
 * Source of truth:
 * `builtin/unyra/agents/designer/skills/content-generation/references/<spec>.md` (readable by
 * agents at `@unyra/agents/<id>/skills/content-generation/references/<spec>.md`). Each
 * reference has YAML frontmatter (id / label / extensions / summary / agent) and four body sections:
 * Schema, Guide, Example, Validator. `{{workflow:<id>}}` placeholders in Guide expand to the
 * matching built-in workflow skill section at load time.
 */
import { parse as parseYaml } from 'yaml'
import type { AgentProfileId } from '../../agent/agentProfile'
import { builtinFileContent } from '../../agent/builtinVfs'
import { workflowSectionFor } from '../ai/workflowsGuide'

export const BUILTIN_CONTENT_SPEC_IDS = ['superdoc', 'classroom', 'exam', 'openbook'] as const
export type FileContentSpecId = (typeof BUILTIN_CONTENT_SPEC_IDS)[number]

/** Built-in content-generation reference content, resolved once at module load */
export interface BuiltinContentSpecData {
  id: FileContentSpecId
  label: string
  extensions: string[]
  summary: string
  agent?: AgentProfileId
  schema: string
  guide: string
  example: string
  validator: string
}

interface RawSpecSections {
  schema: string
  guide: string
  example: string
  validator: string
}

function parseSpecMarkdown(markdown: string, fallbackId: FileContentSpecId): { yaml: Record<string, unknown>; sections: RawSpecSections } {
  const text = markdown.replace(/\r\n/g, '\n')
  if (!text.startsWith('---')) throw new Error(`built-in content spec ${fallbackId} has no frontmatter`)
  const end = text.indexOf('\n---', 3)
  if (end < 0) throw new Error(`built-in content spec ${fallbackId} frontmatter is not closed`)
  const rawYaml = text.slice(3, end)
  const parsed = parseYaml(rawYaml)
  const yaml = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  const body = text.slice(end + 4)
  const buckets: Record<string, string[]> = { Schema: [], Guide: [], Example: [], Validator: [] }
  let zone: string | null = null
  for (const line of body.split('\n')) {
    const heading = /^##\s+(Schema|Guide|Example|Validator)\s*$/.exec(line)
    if (heading) {
      zone = heading[1]
      continue
    }
    if (zone) buckets[zone].push(line)
  }
  const sections: RawSpecSections = {
    schema: buckets.Schema.join('\n').trim(),
    guide: buckets.Guide.join('\n').trim(),
    example: buckets.Example.join('\n').trim(),
    validator: buckets.Validator.join('\n').trim(),
  }
  for (const key of ['schema', 'guide', 'example', 'validator'] as const) {
    if (!sections[key]) throw new Error(`built-in content spec ${fallbackId} is missing section: ${key}`)
  }
  return { yaml, sections }
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)
  if (typeof value === 'string') return value.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
  return []
}

function expandWorkflowPlaceholders(text: string): string {
  return text.replace(/\{\{workflow:([a-z0-9-]+)\}\}/g, (_match, id: string) => workflowSectionFor(id))
}

function loadBuiltinSpec(id: FileContentSpecId): BuiltinContentSpecData {
  const markdown = builtinFileContent(`agents/designer/skills/content-generation/references/${id}.md`)
  if (!markdown) throw new Error(`built-in content spec not found in @unyra: ${id}`)
  const { yaml, sections } = parseSpecMarkdown(markdown, id)
  const agent = stringOf(yaml.agent)
  return {
    id,
    label: stringOf(yaml.label) || id,
    extensions: stringList(yaml.extensions),
    summary: stringOf(yaml.summary),
    agent: agent ? (agent as AgentProfileId) : undefined,
    schema: sections.schema,
    guide: expandWorkflowPlaceholders(sections.guide),
    example: sections.example,
    validator: sections.validator,
  }
}

const CACHE: Partial<Record<FileContentSpecId, BuiltinContentSpecData>> = {}

export function builtinContentSpec(id: FileContentSpecId): BuiltinContentSpecData {
  CACHE[id] ??= loadBuiltinSpec(id)
  return CACHE[id]!
}