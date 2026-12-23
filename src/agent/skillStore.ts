/**
 * External skill library: `users/{uid}/agents/{agentId}/skills/<skill
 * directory>/SKILL.md`.
 *
 * Same mechanism as the prompt file library: disk is the single source of truth, scanned
 * once into memory on boot, the UI subscribes, and work reads the cache **synchronously**
 * when assembling prompts (cannot wait on IO — that is a system prompt composed every
 * round).
 *
 * Only the **YAML frontmatter** is cached; the body never enters memory or the prompt: when
 * the model needs a skill it itself fetches the skills directory from `pathlist`,
 * `files.read`s the SKILL.md body, then reads references as needed and runs scripts via
 * `process`. This saves tokens and avoids stuffing a pile of unused procedures into
 * context.
 *
 * Two-layer injection:
 * - role: only the light `skillIndexBlock` index (id / name / aliases / short description),
 *   used to decide whether to dispatch to work;
 * - work: the full `skillFrontmatterSection` frontmatter and absolute path, actually reads
 *   the body and executes.
 */
import { listUserDir, readUserText, userAbsPath } from '../lib/storage'
import { AGENTS_DIR, agentSkillsDirOf, isSafeAgentId } from './agentPaths'
import { builtinSkillsForAgent, type BuiltinSkillDefinition } from './builtinSkills'

export interface AgentSkillEntry {
  agentId: string
  /** Directory name under skills/ (which is the skill's id) */
  dirName: string
  /** Path relative to the user root (external) or the @unyra virtual path (built-in) */
  relDir: string
  /** Absolute path (for "where to read" in the prompt); built-in skills use the virtual @unyra path */
  absDir: string | null
  /** Raw YAML frontmatter of SKILL.md (including the --- on both sides); empty string when absent */
  frontmatter: string
  /** name parsed from frontmatter (default = directory name) */
  name: string
  /** description parsed from frontmatter (may be empty) */
  description: string
  /** aliases from frontmatter (comma-separated short names, for semantic matching by the role index) */
  aliases: string[]
  /** True for skills packaged in the read-only @unyra virtual directory */
  builtin?: boolean
}

function builtinEntry(agentId: string, def: BuiltinSkillDefinition): AgentSkillEntry {
  return {
    agentId,
    dirName: def.dirName,
    relDir: def.absDir,
    absDir: def.absDir,
    frontmatter: def.frontmatter,
    name: def.name,
    description: def.description,
    aliases: def.aliases,
    builtin: true,
  }
}

let skills: AgentSkillEntry[] = []
const listeners = new Set<() => void>()
/** Per-agent snapshot cache so useSyncExternalStore gets a stable array until the next rescan */
const agentSkillSnapshots = new Map<string, AgentSkillEntry[]>()
let hydrateEpoch = 0
/** Last scan completion time and an "scanning" mark: throttle used by touch (see touchAgentSkills) */
let lastScanAt = 0
let scanning = false

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribeAgentSkills(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Skills held by one agent: external scanned skills first, then applicable built-in @unyra skills */
export function skillsOfAgent(agentId: string): AgentSkillEntry[] {
  const cached = agentSkillSnapshots.get(agentId)
  if (cached) return cached
  const external = skills.filter((s) => s.agentId === agentId)
  const builtin = builtinSkillsForAgent(agentId).map((def) => builtinEntry(agentId, def))
  const list = [...external, ...builtin]
  agentSkillSnapshots.set(agentId, list)
  return list
}

/** External skills scanned from the user's agent directories (UI settings tab) */
export function allAgentSkills(): AgentSkillEntry[] {
  return skills
}

/** Take the YAML header of SKILL.md: from the leading `---` to the next `---`; empty string when absent */
export function extractFrontmatter(markdown: string): string {
  const text = markdown.replace(/\r\n/g, '\n')
  if (!text.startsWith('---')) return ''
  const end = text.indexOf('\n---', 3)
  if (end < 0) return ''
  return text.slice(0, end + 4).trim()
}

/** Take one top-level scalar from frontmatter (supports `key: value` and folded continuation lines) */
function scalarOf(frontmatter: string, key: string): string {
  const lines = frontmatter.split('\n')
  const index = lines.findIndex((line) => new RegExp('^' + key + ':\\s*').test(line))
  if (index < 0) return ''
  const first = lines[index].replace(new RegExp('^' + key + ':\\s*'), '')
  const parts = [first.replace(/^["']|["']$/g, '')]
  for (let i = index + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^\S/.test(line) || line.trim() === '---' || line.trim() === '') break
    parts.push(line.trim())
  }
  return parts.join(' ').trim()
}

/** Split `a, b` / `[a, b]` / a single alias into an array */
function splitAliases(raw: string): string[] {
  return raw
    .replace(/^\[|\]$/g, '')
    .split(/[,，]/)
    .map((item) => item.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)
}

/** Take aliases from frontmatter: supports inline (`a, b` / `[a, b]`) and YAML block lists */
function aliasesOf(frontmatter: string): string[] {
  const lines = frontmatter.split('\n')
  const index = lines.findIndex((line) => /^aliases:\s*/.test(line))
  if (index < 0) return []
  const first = lines[index].replace(/^aliases:\s*/, '').trim()
  if (first) return splitAliases(first)
  const out: string[] = []
  for (let i = index + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.trim()) continue
    if (/^\S/.test(line)) break
    const item = line.match(/^\s*-\s*(.+)$/)
    if (!item) break
    out.push(...splitAliases(item[1]))
  }
  return out
}

async function scanAgentSkills(agentId: string): Promise<AgentSkillEntry[]> {
  const dir = agentSkillsDirOf(agentId)
  const entries = await listUserDir(dir)
  const dirs = entries.filter((entry) => entry.dir && !entry.name.startsWith('.')).map((entry) => entry.name)
  return Promise.all(
    dirs.map(async (dirName) => {
      const skillMd = (await readUserText(`${dir}/${dirName}/SKILL.md`)) ?? ''
      const frontmatter = extractFrontmatter(skillMd)
      return {
        agentId,
        dirName,
        relDir: `${dir}/${dirName}`,
        absDir: userAbsPath(`${dir}/${dirName}`),
        frontmatter,
        name: scalarOf(frontmatter, 'name') || dirName,
        description: scalarOf(frontmatter, 'description'),
        aliases: aliasesOf(frontmatter),
      }
    }),
  )
}

/** Rescan all agents' skills/; called when the settings page hits "refresh", on boot, and after file changes */
export async function refreshAgentSkills(): Promise<void> {
  const epoch = ++hydrateEpoch
  lastScanAt = Date.now()
  const agentEntries = (await listUserDir(AGENTS_DIR)).filter((entry) => entry.dir && isSafeAgentId(entry.name))
  const scanned = await Promise.all(agentEntries.map((entry) => scanAgentSkills(entry.name)))
  if (epoch !== hydrateEpoch) return
  skills = scanned
    .flat()
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'zh-Hans-CN') || a.dirName.localeCompare(b.dirName, 'zh-Hans-CN'))
  agentSkillSnapshots.clear()
  lastScanAt = Date.now()
  emit()
}

/**
 * Lightweight "quick reconciliation": called when building the work prompt, so a skill the
 * user just dropped into the directory is not left undiscovered.
 *
 * Only a **background** supplemental scan (10-second throttle, no concurrency), so this
 * round's prompt may still use the old cache — it is there next round. No await here:
 * buildSystem is synchronous, and waiting on IO means one extra disk round-trip every
 * round.
 */
export function touchAgentSkills(): void {
  if (scanning || Date.now() - lastScanAt < 10_000) return
  scanning = true
  void refreshAgentSkills().finally(() => {
    scanning = false
  })
}

/** Load when switching user scope; clears when uid is null */
export async function hydrateAgentSkills(uid: string | null): Promise<void> {
  hydrateEpoch++
  skills = []
  agentSkillSnapshots.clear()
  emit()
  if (!uid) return
  await refreshAgentSkills()
}

const SKILL_RULES = [
  '### Available skills (minimal YAML frontmatter already injected; body not injected)',
  'The `frontmatter` under each entry is the YAML header of its SKILL.md (only name / description / aliases), enough to decide whether to use it for this job.',
  'Built-in skills live in the read-only virtual directory `@unyra`: global skills at `@unyra/skills/<dir>`, agent skills at `@unyra/agents/<agent-id>/skills/<dir>`. External skills live under the current agent\'s `skills` directory from `api.pathlist()`. Each `<skill dir="...">` entry already carries the exact path to read.',
  'To use a skill: `api.files.read` the `<dir>/SKILL.md` body (procedure and references, read on demand) → follow it with `api.files.read` for references/ and `api.process.run` for scripts/. Built-in skills are read-only; never try to write, edit, move, or delete them.',
  'Do not assume the body content or guess usage from frontmatter; read the body before acting.',
].join('\n')

/**
 * The segment composed into the work system prompt (**frontmatter only**).
 *
 * Empty string returned = this agent has no skill (the caller just composes an empty
 * entry).
 * The directory writes an absolute path: the model can files.read it directly, no second
 * composition needed.
 */
export function skillFrontmatterSection(agentId: string): string {
  const list = skillsOfAgent(agentId)
  if (!list.length) return ''
  const blocks = list.map((skill) => {
    const front = skill.frontmatter || '(This skill has no YAML frontmatter: ' + skill.relDir + '/SKILL.md)'
    return [
      '<skill dir="' + (skill.absDir ?? skill.relDir) + '"' + (skill.builtin ? ' builtin="true"' : '') + '>',
      front,
      '</skill>',
    ].join('\n')
  })
  return [SKILL_RULES, ...blocks].join('\n\n')
}

/**
 * Role-layer read-only skill index: only id / name / aliases / short description.
 *
 * Why not reuse skillFrontmatterSection:
 * - The role's job is to decide "should this job be dispatched, and to whom"; it does
 *   not need the full frontmatter, absolute path, and body;
 * - Absolute path + full example would bloat the role's system and also tempt the role to
 *   read the body and execute the skill itself;
 * - The real consumer is work: work still takes the full frontmatter and reads SKILL.md
 *   per `<skill_rules>`.
 *
 * This segment is a pure function for easy unit tests; at runtime the role system in
 * agentPrompt composes it fresh each round.
 */
export function skillIndexBlock(list: AgentSkillEntry[]): string {
  if (!list.length) return ''
  const lines = list.map((skill) => {
    const desc = (skill.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 180)
    const aliases = skill.aliases?.length ? ' | aliases: ' + skill.aliases.join(' / ') : ''
    return '- `' + skill.dirName + '` | ' + skill.name + aliases + (desc ? ' | ' + desc : '')
  })
  return [
    '<role_skill_index>',
    'Available skill index (read-only, for judging and dispatching only)',
    ...lines,
    '',
    'Rules:',
    '- These Skills are read-only for role: the default capability surface has no files / pathlist. Do not try to read bodies, write, modify, rename, or delete; hand body reading to work.',
    '- role does not execute Skills, and must not treat Skill bodies as role prompts; use only the index above to decide whether the capability is needed.',
    '- When needed, pass `skill=<id>` with the task to work; mention only the capability name — do not expand the skill body, references, steps, or parameters. work reads its own Skill index, SKILL.md bodies, references/, and scripts/ and executes them. State the id clearly when dispatching so work does not guess.',
    '</role_skill_index>',
  ].join('\n')
}

/** One agent's role-layer light skill index; empty string when there are no skills */
export function skillIndexSection(agentId: string): string {
  return skillIndexBlock(skillsOfAgent(agentId))
}
