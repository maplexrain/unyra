/**
 * manifest.json sanitizing: the main process uses it while scanning the plugin directory, and tests
 * exercise it directly.
 *
 * There is exactly one permission allowlist (PLUGIN_PERMISSIONS). The main process used to keep its
 * own older copy, so v4's page / speech were valid in the renderer but dropped as unknown in the
 * main process, and a plugin failed at load with 'permission page not declared'. That is now closed
 * up in one pure function.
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
