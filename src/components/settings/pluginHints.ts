/**
 * This file owns assembling the hint line for each plugin-list row (version, entry size, what
 * it does, current state).
 */

import { formatBytes } from '../../lib/update'
import { t } from '../../i18n'
import { type PluginStatus } from '../../lib/plugins'

/** One hint line: version, entry size, what registered, current state */
export function pluginHint(p: PluginStatus): string {
  const parts: string[] = []
  if (p.version) parts.push('v' + p.version)
  if (p.bytes) parts.push(formatBytes(p.bytes))
  if (p.summary.length) parts.push(p.summary.join(' · '))
  else if (p.description) parts.push(p.description)
  parts.push(pluginStateText(p))
  return parts.join(' · ')
}

function pluginStateText(p: PluginStatus): string {
  if (p.enabled && p.active) return t('已装载')
  if (p.enabled) return p.error ? t('装载失败') : t('未启用')
  return p.active ? t('已停用，热卸载中') : t('未启用')
}
