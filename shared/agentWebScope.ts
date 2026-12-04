/**
 * 智能体浏览器作用域的命名规则。
 *
 * 每一枚 agent 开出来的网页页签都活在自己的持久化分区：
 * `persist:agent-{agent id}`。这与用户内置浏览器的 `persist:web` 完全隔离，
 * 也与别的 agent 隔离——登录态、Cookie、缓存都不会串。
 *
 * agent id 就是作用域标识符：同一只 agent 在 A 目标 / B 目标、这段对话 / 那段对话
 * 里开的浏览器页签共用一份作用域；换 agent 就换一份。
 *
 * 目录名约束（见 agent/agentPaths 的 isSafeAgentId）保证 id 只含字母、数字、下划线与短横，
 * 但历史数据 / 外部工具仍可能塞进奇怪字符，所以这里再做一层白名单收敛，并把空串与
 * 超长 id 拒掉：分区名只是一个内部字符串，不能让它变成任意路径或任意作用域。
 */
export const AGENT_WEB_PARTITION_PREFIX = 'persist:agent-'
const SAFE_SCOPE_RE = /^[A-Za-z0-9_-]{1,64}$/

export function isSafeAgentBrowserScope(agentId: string): boolean {
  return SAFE_SCOPE_RE.test(agentId)
}

/** agent id → 专属持久化分区；不合法就直接报错，绝不回落到用户分区。 */
export function agentWebPartition(agentId: string): string {
  if (!isSafeAgentBrowserScope(agentId)) {
    throw new Error('智能体 id 不合法，不能建立专属浏览器作用域：' + agentId)
  }
  return AGENT_WEB_PARTITION_PREFIX + agentId
}

/** 分区名 → agent id（主进程校验 / 测试用） */
export function agentIdFromWebPartition(partition: string): string | null {
  if (!partition.startsWith(AGENT_WEB_PARTITION_PREFIX)) return null
  const id = partition.slice(AGENT_WEB_PARTITION_PREFIX.length)
  return isSafeAgentBrowserScope(id) ? id : null
}

export function isAgentWebPartition(partition: string): boolean {
  return agentIdFromWebPartition(partition) !== null
}
