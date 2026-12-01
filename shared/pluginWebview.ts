/**
 * 插件专属网页会话的命名规则。
 *
 * 每个插件一个持久化分区：`persist:plugin-{插件 uuid}`。插件只能通过
 * `unyra.WebView` 使用自己这一份 session，登录态不会串到别的插件，也不会
 * 碰应用内置浏览器的 `persist:web`。
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const PLUGIN_WEB_PARTITION_PREFIX = 'persist:plugin-'

export function pluginWebPartition(pluginId: string): string {
  if (!UUID_RE.test(pluginId)) throw new Error('插件 id 必须是 uuid 才能使用专属网页分区')
  return PLUGIN_WEB_PARTITION_PREFIX + pluginId
}

export function pluginIdFromPartition(partition: string): string | null {
  if (!partition.startsWith(PLUGIN_WEB_PARTITION_PREFIX)) return null
  const id = partition.slice(PLUGIN_WEB_PARTITION_PREFIX.length)
  return UUID_RE.test(id) ? id : null
}

export function isPluginWebPartition(partition: string): boolean {
  return pluginIdFromPartition(partition) !== null
}
