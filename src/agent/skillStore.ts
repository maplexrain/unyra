/**
 * 外部 skill 库：`users/{uid}/agents/{agentId}/skills/<skill 目录>/SKILL.md`。
 *
 * 与提示词文件库同一套机制：磁盘是唯一事实来源，启动时扫一遍进内存，界面订阅，
 * work 装配提示词时**同步读缓存**（不能等 IO——那是每轮都要拼的系统提示词）。
 *
 * 只缓存 **YAML frontmatter**，正文永远不进内存、也不进提示词：模型要用某个 skill
 * 时自己去 `pathlist` 拿 skills 目录、`files.read` 读 SKILL.md 正文，再按需读
 * references、用 `process` 跑 scripts。这样既省 token，又不会把一堆没人用的规程塞进上下文。
 *
 * 两层注入：
 * - role：只拿 `skillIndexBlock` 的轻量索引（id / name / aliases / 短描述），用来判断该不该派给 work；
 * - work：拿 `skillFrontmatterSection` 的完整 frontmatter 与绝对路径，真正读正文并执行。
 */
import { listUserDir, readUserText, userAbsPath } from '../lib/storage'
import { AGENTS_DIR, agentSkillsDirOf, isSafeAgentId } from './agentPaths'

export interface AgentSkillEntry {
  agentId: string
  /** skills/ 下的目录名（就是 skill 的 id） */
  dirName: string
  /** 相对用户根的路径：agents/{id}/skills/{dirName} */
  relDir: string
  /** 绝对路径（给提示词里的「去哪读」用） */
  absDir: string | null
  /** SKILL.md 的 YAML frontmatter 原文（含两侧 ---），没有就是空串 */
  frontmatter: string
  /** frontmatter 里解析出的 name（缺省 = 目录名） */
  name: string
  /** frontmatter 里解析出的 description（可空） */
  description: string
  /** frontmatter 里的 aliases（逗号分隔的短名，给 role 索引做语义匹配） */
  aliases: string[]
}

let skills: AgentSkillEntry[] = []
const listeners = new Set<() => void>()
let hydrateEpoch = 0
/** 上次扫描完成时刻与「正在扫」标记：touch 用的节流（见 touchAgentSkills） */
let lastScanAt = 0
let scanning = false

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribeAgentSkills(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 某位 agent 持有的 skill（同步读缓存；没 hydrate 过就是空数组） */
export function skillsOfAgent(agentId: string): AgentSkillEntry[] {
  return skills.filter((s) => s.agentId === agentId)
}

export function allAgentSkills(): AgentSkillEntry[] {
  return skills
}

/** 取 SKILL.md 的 YAML 头：`---` 开头到下一个 `---`，没有就空串 */
export function extractFrontmatter(markdown: string): string {
  const text = markdown.replace(/\r\n/g, '\n')
  if (!text.startsWith('---')) return ''
  const end = text.indexOf('\n---', 3)
  if (end < 0) return ''
  return text.slice(0, end + 4).trim()
}

/** 从 frontmatter 里取一个顶层标量（支持 `key: value` 与折行的续行） */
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

/** 把 `a, b` / `[a, b]` / 单个别名拆成数组 */
function splitAliases(raw: string): string[] {
  return raw
    .replace(/^\[|\]$/g, '')
    .split(/[,，]/)
    .map((item) => item.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)
}

/** 从 frontmatter 取 aliases：支持 inline（`a, b` / `[a, b]`）与 YAML 块列表 */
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

/** 重新扫描全部 agent 的 skills/；设置页点「刷新」、boot、改文件后都走它 */
export async function refreshAgentSkills(): Promise<void> {
  const epoch = ++hydrateEpoch
  lastScanAt = Date.now()
  const agentEntries = (await listUserDir(AGENTS_DIR)).filter((entry) => entry.dir && isSafeAgentId(entry.name))
  const scanned = await Promise.all(agentEntries.map((entry) => scanAgentSkills(entry.name)))
  if (epoch !== hydrateEpoch) return
  skills = scanned
    .flat()
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'zh-Hans-CN') || a.dirName.localeCompare(b.dirName, 'zh-Hans-CN'))
  lastScanAt = Date.now()
  emit()
}

/**
 * 轻量「顺手对个账」：建 work 提示词时调一下，防止用户刚丢进目录的 skill 一直不被发现。
 *
 * 只做**后台**补扫（10 秒节流、不并发），所以本次拼提示词仍可能用旧缓存——
 * 下一轮就在了。不在这里 await：buildSystem 是同步的，等 IO 等于每轮都多一次磁盘往返。
 */
export function touchAgentSkills(): void {
  if (scanning || Date.now() - lastScanAt < 10_000) return
  scanning = true
  void refreshAgentSkills().finally(() => {
    scanning = false
  })
}

/** 切换用户作用域时载入；uid 为 null 则清空 */
export async function hydrateAgentSkills(uid: string | null): Promise<void> {
  hydrateEpoch++
  skills = []
  emit()
  if (!uid) return
  await refreshAgentSkills()
}

const SKILL_RULES = [
  '### 可用技能（YAML frontmatter 已由系统注入，正文没有注入）',
  '下面每条的 `frontmatter` 就是它 SKILL.md 的 YAML 头，够你判断「这活该不该用它」。',
  '要用某个技能时：先 `api.pathlist()` 看 `skills` 目录的绝对路径 → `api.files.read` 读 `<skills>/<dir>/SKILL.md` 正文 → 按正文指引用 `api.files.read` 读 references/、用 `api.process.run` 跑 scripts/ 里的脚本。',
  '不要假设正文内容，也不要凭 frontmatter 猜用法；读完正文再动手。',
].join('\n')

/**
 * 拼进 work 系统提示词的那一段（**只含 frontmatter**）。
 *
 * 返回空串 = 这位 agent 没有 skill（调用方直接拼空即可）。
 * 目录写绝对路径：模型拿去就能直接 files.read，不用再拼一次。
 */
export function skillFrontmatterSection(agentId: string): string {
  const list = skillsOfAgent(agentId)
  if (!list.length) return ''
  const blocks = list.map((skill) => {
    const front = skill.frontmatter || '（这个技能没有 YAML frontmatter：' + skill.relDir + '/SKILL.md）'
    return [
      '<skill dir="' + (skill.absDir ?? skill.relDir) + '">',
      front,
      '</skill>',
    ].join('\n')
  })
  return [SKILL_RULES, ...blocks].join('\n\n')
}

/**
 * role 层只读技能索引：只给 id / name / aliases / 短 description。
 *
 * 为什么不复用 skillFrontmatterSection：
 * - role 的职责是判断「这单活该不该派、派给谁」，不需要完整 frontmatter、绝对路径与正文；
 * - 绝对路径 + 完整 example 会把 role 的 system 撑大，也会诱导 role 自己去读正文、执行技能；
 * - 真正的消费在 work：work 仍拿完整 frontmatter，并按 `<skill_rules>` 读 SKILL.md。
 *
 * 这段是纯函数，便于单测；运行时由 agentPrompt 的 role system 每轮现拼。
 */
export function skillIndexBlock(list: AgentSkillEntry[]): string {
  if (!list.length) return ''
  const lines = list.map((skill) => {
    const desc = (skill.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 180)
    const aliases = skill.aliases?.length ? '｜别名：' + skill.aliases.join(' / ') : ''
    return '- `' + skill.dirName + '`｜' + skill.name + aliases + (desc ? '｜' + desc : '')
  })
  return [
    '<role_skill_index>',
    '**可用技能索引（只读，仅用于判断与派发）**',
    ...lines,
    '',
    '规则：',
    '- 这些 Skill 对 role 是**只读**的：默认能力面没有 files / pathlist，不要尝试读正文、写入、修改、重命名或删除；需要正文就交给 work。',
    '- role **不执行 Skill**，也不要把 Skill 正文当 role 提示词；你只根据上面的索引判断是否需要这项能力。',
    '- 需要时把 `skill=<id>` 与任务一起交给 work；只点能力名，不要展开技能正文、references、步骤或参数。work 会读取自己的 Skill 索引、SKILL.md 正文、references/ 与 scripts/ 并真正执行。派单时写清 id，不要让 work 猜。',
    '</role_skill_index>',
  ].join('\n')
}

/** 某位 agent 的 role 层轻量技能索引；没有技能返回空串 */
export function skillIndexSection(agentId: string): string {
  return skillIndexBlock(skillsOfAgent(agentId))
}
