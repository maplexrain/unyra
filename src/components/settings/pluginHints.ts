/**
 * 这个文件负责：插件列表里那一行说明文字的拼装（什么版本、入口多大、做了什么、此刻什么状态）。
 */

import { formatBytes } from '../../lib/update'
import { t } from '../../i18n'
import { type PluginStatus } from '../../lib/plugins'

/** 一行说明：版本、入口大小、注册了什么、此刻什么状态 */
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
