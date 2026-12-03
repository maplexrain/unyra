/**
 * 每位 agent 的 MCP 服务器清单：`users/{uid}/agents/{id}/mcp.json`。
 *
 * 与 profile 解耦（用户 2026-12-03 改的口径）：不再挂在 `setting.yaml` 的 profiles 里，
 * 而是一个 agent 一份 json 文件——用户能用外部编辑器改、别的脚本能生成、能顺着
 * `pathlist` 的 `mcp` 路径直接找到。文件形状：
 *
 * ```json
 * { "servers": [ { "id": "fs", "transport": "stdio", "command": "npx", "args": ["-y", "…"] } ] }
 * ```
 *
 * 也接受裸数组（老手写起来更省事）。读进来的内容一律过 `normalizeMcpServers`：
 * id 去重、没命令 / 没 URL 的空壳丢掉——宁可少一台，也不要留一条跑不起来的。
 *
 * 缓存与提示词文件库同一套：磁盘是唯一事实来源，boot / 设置页刷新时整份读进内存，
 * 沙箱与提示词**同步**取缓存（每轮都要用，不能等 IO）。
 */
import { listUserDir, readUserText, writeUserText } from '../lib/storage'
import { AGENTS_DIR, agentMcpConfigPathOf, isSafeAgentId } from './agentPaths'
import { normalizeMcpServers, type McpServerConfig } from '../../shared/ipc/mcp'

let configs = new Map<string, McpServerConfig[]>()
const listeners = new Set<() => void>()
let revision = 0
let hydrateEpoch = 0

function emit(): void {
  revision += 1
  for (const listener of listeners) listener()
}

export function subscribeMcpConfig(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 版本号：给 React 的 useSyncExternalStore 当快照（Map 本身不可比） */
export function mcpConfigRevision(): number {
  return revision
}

/** 同步取某位 agent 的服务器（未 hydrate / 没文件 = 空数组） */
export function mcpServersOf(agentId: string): McpServerConfig[] {
  return configs.get(agentId) ?? []
}

/** 解析 mcp.json 文本：坏 JSON、形状不对都回空数组（不抛，也不猜） */
function parseConfigText(text: string | null): McpServerConfig[] {
  if (!text || !text.trim()) return []
  try {
    const raw = JSON.parse(text) as unknown
    const list = Array.isArray(raw) ? raw : (raw as { servers?: unknown })?.servers
    return normalizeMcpServers(list)
  } catch {
    return []
  }
}

/** 重新读一位 agent 的 mcp.json（设置页保存后 / 用户手改后调它） */
export async function reloadMcpConfig(agentId: string): Promise<McpServerConfig[]> {
  if (!isSafeAgentId(agentId)) return []
  const servers = parseConfigText(await readUserText(agentMcpConfigPathOf(agentId)))
  configs.set(agentId, servers)
  emit()
  return servers
}

/**
 * 落盘：规范化之后写回 `{ servers: [...] }`。
 * 空清单也照写（保留文件，用户下次打开还能看见「这里配过、现在是空的 」）。
 */
export async function saveMcpConfig(
  agentId: string,
  servers: McpServerConfig[],
): Promise<{ ok: boolean; servers: McpServerConfig[]; error?: string }> {
  if (!isSafeAgentId(agentId)) return { ok: false, servers: [], error: '不安全的 agent id' }
  const next = normalizeMcpServers(servers)
  const text = `${JSON.stringify({ servers: next }, null, 2)}\n`
  const written = await writeUserText(agentMcpConfigPathOf(agentId), text)
  if (!written) return { ok: false, servers: next, error: '写入 mcp.json 失败' }
  configs.set(agentId, next)
  emit()
  return { ok: true, servers: next }
}

/** 全量扫描：boot 与切用户时调；逐个读 agents 目录下每位 agent 的 mcp.json，没有的当空清单 */
export async function hydrateMcpConfig(uid: string | null): Promise<void> {
  hydrateEpoch++
  const epoch = hydrateEpoch
  configs = new Map()
  emit()
  if (!uid) return
  const agentEntries = (await listUserDir(AGENTS_DIR)).filter((entry) => entry.dir && isSafeAgentId(entry.name))
  const loaded = await Promise.all(
    agentEntries.map(async (entry) => {
      const servers = parseConfigText(await readUserText(agentMcpConfigPathOf(entry.name)))
      return [entry.name, servers] as const
    }),
  )
  // 并发扫描只认最后一次：晚回来的旧一轮不能把新结果盖回去
  if (epoch !== hydrateEpoch) return
  configs = new Map(loaded)
  emit()
}

/** 兜底：给这个目录建一份空 mcp.json（设置页第一次打开时用，避免用户不知道文件在哪） */
export async function ensureMcpConfig(agentId: string): Promise<McpServerConfig[]> {
  const cached = configs.get(agentId)
  if (cached) return cached
  return reloadMcpConfig(agentId)
}
