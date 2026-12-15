/**
 * "Install-location handoff" before the in-app update lands.
 *
 * NSIS installers do not decide the upgrade directory via `/D`: they first read
 * `HKCU\Software\<APP_GUID>\InstallLocation` (per-user install). electron-updater's
 * `installDirectory` puts `/D=` **before** `--package-file`, while NSIS requires `/D` to be the last
 * argument, so relying on it risks corrupting the install path. Here we instead start from the
 * current exe's directory, find the same GUID in the "uninstall" registry entry, and write it back
 * to the install entry, so the upgrade reuses the old directory.
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'

export interface RegistryEntry {
  /** HKEY_CURRENT_USER / HKEY_LOCAL_MACHINE; keep the reg query original root */
  root: string
  /** Full key path (including root) */
  key: string
  values: Record<string, string>
}

/** Parse the text output of `reg query <root> /s`; keep only keys carrying values. */
export function parseRegistryDump(output: string): RegistryEntry[] {
  const entries: RegistryEntry[] = []
  let current: RegistryEntry | null = null

  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trimEnd()
    const keyMatch = /^(HKEY_[A-Z_]+\\[^\r\n]*)$/.exec(line)
    if (keyMatch) {
      current = { root: keyMatch[1].split('\\')[0], key: keyMatch[1], values: {} }
      entries.push(current)
      continue
    }
    if (!current) continue
    const valueMatch = /^\s{2,}([^\s]+)\s+(REG_[A-Z_]+)\s+(.*)$/.exec(line)
    if (valueMatch) current.values[valueMatch[1]] = valueMatch[3]
  }

  return entries.filter((entry) => Object.keys(entry.values).length > 0)
}

function uninstallLeaf(entry: RegistryEntry): string | null {
  if (!/\\Uninstall\\/i.test(entry.key)) return null
  const leaf = entry.key.split('\\').pop()?.replace(/[{}]/g, '') ?? ''
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(leaf) ? leaf : null
}

/**
 * Pick the GUID matching this installation out of the uninstall entries, and return the Electron
 * Builder install entry key (same hive, same GUID as the uninstall entry). Prefer matching the
 * DisplayIcon directory, then the product name.
 */
export function installRegistryKeyFor(
  entries: RegistryEntry[],
  installDir: string,
  productName: string,
): string | null {
  const normalizedDir = path.resolve(installDir).toLowerCase()
  let byName: string | null = null

  for (const entry of entries) {
    const leaf = uninstallLeaf(entry)
    if (!leaf) continue
    const icon = (entry.values.DisplayIcon ?? '').replace(/,\d+$/, '').replace(/^"|"$/g, '')
    const name = entry.values.DisplayName ?? ''
    const key = `${entry.root}\\Software\\${leaf}`

    if (icon && path.resolve(path.dirname(icon)).toLowerCase() === normalizedDir) return key
    if (!byName && name.toLowerCase().includes(productName.toLowerCase())) byName = key
  }

  return byName
}

function queryUninstall(hive: 'HKCU' | 'HKLM'): RegistryEntry[] {
  const root = `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall`
  try {
    const output = execFileSync('reg.exe', ['query', root, '/s'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    })
    return parseRegistryDump(output)
  } catch {
    return []
  }
}

/**
 * Write the current exe's directory back to the NSIS install entry. Returns false when not found or
 * unwritable; the caller can fall back to electron-updater's installDirectory.
 */
export function rememberInstallLocation(execPath: string, productName: string): boolean {
  if (process.platform !== 'win32') return false
  const installDir = path.dirname(execPath)
  const entries = [...queryUninstall('HKCU'), ...queryUninstall('HKLM')]
  const key = installRegistryKeyFor(entries, installDir, productName)
  if (!key) return false

  try {
    execFileSync(
      'reg.exe',
      ['add', key, '/v', 'InstallLocation', '/t', 'REG_SZ', '/d', installDir, '/f'],
      { windowsHide: true, timeout: 8000, stdio: 'ignore' },
    )
    return true
  } catch {
    return false
  }
}
