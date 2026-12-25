/**
 * Naming rules for a plugin's dedicated web session.
 *
 * One persistent partition per plugin: `persist:plugin-{plugin uuid}`. A plugin can only use its own
 * session through `unyra.WebView`, so logins never leak into another plugin, and never touch the
 * built-in browser's `persist:web`.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const PLUGIN_WEB_PARTITION_PREFIX = 'persist:plugin-'

export function pluginWebPartition(pluginId: string): string {
  if (!UUID_RE.test(pluginId)) throw new Error('The plugin id must be a uuid to use a dedicated web session')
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
