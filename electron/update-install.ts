/**
 * 应用内更新落盘前的「安装位置接力」。
 *
 * NSIS 安装包不是用 `/D` 决定升级目录的：它先读
 * `HKCU\Software\<APP_GUID>\InstallLocation`（per-user 安装）。而 electron-updater
 * 的 `installDirectory` 会把 `/D=` 塞在 `--package-file` **前面**，NSIS 要求 `/D`
 * 必须是最后一个参数，靠它有把安装路径写坏的风险。所以这里直接从当前 exe 的目录
 * 出发，在「卸载」注册表项里找到同一个 GUID，再回写安装项，保证升级沿用旧目录。
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'

export interface RegistryEntry {
  /** HKEY_CURRENT_USER / HKEY_LOCAL_MACHINE，保留 reg query 的原始根 */
  root: string
  /** 完整键路径（含根） */
  key: string
  values: Record<string, string>
}

/** 解析 `reg query <root> /s` 的文本输出；只收带值的键。 */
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
 * 从卸载项里挑出当前这份安装对应的 GUID，返回 Electron Builder 的安装项键
 * （与卸载项同 hive、同 GUID）。优先匹配 DisplayIcon 的目录，其次匹配产品名。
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
 * 把当前 exe 所在目录写回 NSIS 的安装项。返回 false 表示没找到/写不进去，
 * 调用方可以退回 electron-updater 的 installDirectory。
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
