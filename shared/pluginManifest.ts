/**
 * manifest.json 的清洗：主进程扫描插件目录时用它，测试也直接测它。
 *
 * 权限白名单只有一份（PLUGIN_PERMISSIONS）。之前主进程另抄了一份旧表，
 * 结果 v4 的 page / speech 在渲染层是合法权限、在主进程却被当未知项丢掉，
 * 插件一加载就报「没有声明权限 page」。这里把这件事收在一个纯函数里。
 */
import { PLUGIN_PERMISSIONS, type PluginManifest, type PluginPermission } from './ipc/plugins'

const KNOWN = new Set<string>(PLUGIN_PERMISSIONS)

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function parseManifest(raw: unknown): PluginManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const o = raw as Record<string, unknown>
  const permissions = Array.isArray(o.permissions)
    ? ([...new Set(o.permissions.filter((p): p is string => typeof p === 'string' && KNOWN.has(p)))] as PluginPermission[])
    : undefined
  return {
    ...(stringField(o.name) ? { name: stringField(o.name)! } : {}),
    ...(stringField(o.version) ? { version: stringField(o.version)! } : {}),
    ...(stringField(o.description) ? { description: stringField(o.description)! } : {}),
    ...(stringField(o.author) ? { author: stringField(o.author)! } : {}),
    ...(stringField(o.main) ? { main: stringField(o.main)! } : {}),
    ...(stringField(o.apiVersion) ? { apiVersion: stringField(o.apiVersion)! } : {}),
    ...(permissions ? { permissions } : {}),
  }
}
