/**
 * 节点路径的别名口径（唯一一份）。
 *
 * 2026-12 起，节点上声明的相对路径一律用 `@alias/…`，不再直接写 `files/…`、
 * `workspace/…` 或电脑绝对路径（网页节点的 URL 不在此列）。这样同一张拓扑图
 * 在更换数据根 / 换机器 / 交给别的 agent 时不会因为盘符变化而失效。
 *
 * 内置别名：
 * - `@files/…`     当前目标的文件区（所有文件节点的公共副本目录）
 * - `@workspace/…` 当前节点自己的工作区（`goals/{goal}/workspaces/{nodeId}/`）
 * - `@goal/…`      当前目标根目录（项目节点指向目标内其他目录时用）
 * - `@workspaces/…` 当前目标全部节点工作区的父目录（兜底，少用）
 *
 * 老数据的 `files/…` / `workspace/…` 仍然能解析；读出来展示时由本模块归一成
 * `@files/…` / `@workspace/…`，新写入只落别名形。
 */

import { goalDir, goalFilesDir, nodeWorkspaceDir, WORKSPACES_DIR } from './v4/paths'

export const PATH_ALIASES = ['files', 'workspace', 'goal', 'workspaces'] as const
export type PathAlias = (typeof PATH_ALIASES)[number]

export interface AliasScope {
  goalId: string | null | undefined
  /** 当前节点 / 声明这条路径的节点：`@workspace` 用它定根 */
  nodeId?: string | null
}

export type PathRef =
  | { kind: 'absolute'; path: string }
  | { kind: 'userRel'; path: string }

const ABS_PATH = /^[a-zA-Z]:[\\/]|^\\\\|^\//

/** Windows 盘符、UNC 与 POSIX 根：这些不是相对声明 */
export function isAbsolutePath(raw: string): boolean {
  return ABS_PATH.test(raw.trim().replace(/\\/g, '/'))
}

function normalizeSlashes(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\/+/, '')
}

/** 解析 `@alias/…`；不是别名返回 null。别名大小写不敏感，输出统一小写。 */
export function parseAlias(raw: string): { alias: PathAlias; rest: string } | null {
  const p = normalizeSlashes(raw)
  if (!p.startsWith('@')) return null
  const m = p.match(/^@([a-zA-Z][\w-]*)(?:\/(.*))?$/)
  if (!m) return null
  const alias = m[1].toLowerCase()
  if (!(PATH_ALIASES as readonly string[]).includes(alias)) return null
  const rest = (m[2] ?? '').replace(/^\/+/, '').replace(/\/+$/, '')
  return { alias: alias as PathAlias, rest }
}

/** 把 `@alias/…` 归一成小写；未知别名原样保留（交给上层报错）。 */
export function canonicalAliasPath(raw: string): string {
  const parsed = parseAlias(raw)
  if (!parsed) return normalizeSlashes(raw)
  return `@${parsed.alias}${parsed.rest ? '/' + parsed.rest : ''}`
}

/**
 * 文件节点 `data.url` 的展示 / 写入形：
 * - 绝对路径保持（旧文件节点兼容）；
 * - `files/x`、裸文件名 → `@files/x`；
 * - `workspace/x` → `@workspace/x`；
 * - 已是别名只做小写归一。
 */
export function canonicalFileUrl(raw: string): string {
  const p = normalizeSlashes(raw)
  if (!p) return ''
  if (isAbsolutePath(p)) return p
  if (parseAlias(p)) return canonicalAliasPath(p)
  if (/^files\//i.test(p)) return '@files/' + p.replace(/^files\//i, '')
  if (/^workspace\//i.test(p)) return '@workspace/' + p.replace(/^workspace\//i, '')
  // 旧口径允许只写文件名（落点就是目标 files）
  if (!p.includes('/')) return '@files/' + p
  return p
}

/**
 * 项目节点 `data.path` 的展示 / 写入形：
 * - 绝对路径保持；
 * - 旧 `files/` / `workspace/` 归一成别名；
 * - 已是别名归一；
 * - 其余裸相对路径保留原样（旧项目仍指向旧的 docs 布局，不能贸然改根）。
 */
export function canonicalProjectPath(raw: string): string {
  const p = normalizeSlashes(raw)
  if (!p) return ''
  if (isAbsolutePath(p)) return p
  if (parseAlias(p)) return canonicalAliasPath(p)
  if (/^files\//i.test(p)) return '@files/' + p.replace(/^files\//i, '')
  if (/^workspace\//i.test(p)) return '@workspace/' + p.replace(/^workspace\//i, '')
  return p
}

/** 别名 → 「相对当前用户」的路径；不是别名或上下文缺失时返回 null。 */
export function resolveAliasUserRel(raw: string, scope: AliasScope): string | null {
  const parsed = parseAlias(raw)
  if (!parsed) return null
  const goalId = scope.goalId
  if (!goalId) return null
  const { alias, rest } = parsed
  if (alias === 'files') return rest ? `${goalFilesDir(goalId)}/${rest}` : goalFilesDir(goalId)
  if (alias === 'goal') return rest ? `${goalDir(goalId)}/${rest}` : goalDir(goalId)
  if (alias === 'workspaces') {
    const base = `${goalDir(goalId)}/${WORKSPACES_DIR}`
    return rest ? `${base}/${rest}` : base
  }
  // workspace：必须锚在某个节点；没有 nodeId 时不猜
  return scope.nodeId ? `${nodeWorkspaceDir(goalId, scope.nodeId)}${rest ? '/' + rest : ''}` : null
}

/**
 * 一条文件 URL → 磁盘定位。别名解析成 userRel，其它相对写法走旧口径：
 * 绝对路径直接给；旧 `files/x` 由 `canonicalFileUrl` 转别名；其它相对路径
 * 视为相对当前用户（与旧 `files.read` 口径一致）。
 */
export function resolveFileUrlRef(raw: string, scope: AliasScope): PathRef | null {
  const url = canonicalFileUrl(raw)
  if (!url) return null
  if (isAbsolutePath(url)) return { kind: 'absolute', path: url }
  const aliasRel = resolveAliasUserRel(url, scope)
  if (aliasRel) return { kind: 'userRel', path: aliasRel }
  if (url.startsWith('@')) return null
  return { kind: 'userRel', path: url }
}

/**
 * 项目路径 → 磁盘定位。绝对路径直接给；`@` 别名解析成目标内 userRel；
 * 裸相对路径返回 null，交给 projectView 的旧 docs 布局兜底（不在这里改根）。
 */
export function resolveProjectPathRef(raw: string, scope: AliasScope): PathRef | null {
  const p = canonicalProjectPath(raw)
  if (!p) return null
  if (isAbsolutePath(p)) return { kind: 'absolute', path: p }
  const aliasRel = resolveAliasUserRel(p, scope)
  if (aliasRel) return { kind: 'userRel', path: aliasRel }
  return null
}

/** 文件节点卡面 / 文件列表里显示的名字（去掉别名前缀，只留最后一段） */
export function fileNameFromPath(raw: string): string {
  const p = canonicalFileUrl(raw)
  const base = p.replace(/^@[a-z-]+\//i, '').replace(/^files\//i, '').replace(/^workspace\//i, '')
  return base.split('/').filter(Boolean).pop() ?? p
}
