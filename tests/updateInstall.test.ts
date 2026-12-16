/**
 * Pure-logic regression for the update install path: recognize "the current installation" from the
 * reg query output. The two spots most easily wrong on real devices are DisplayIcon with a quote /
 * icon index, and the uninstall entry GUID with braces; both are pinned at the parsing layer, so
 * installation does not write the update into the default directory.
 */
import { describe, expect, it } from 'vitest'
import { installRegistryKeyFor, parseRegistryDump } from '../electron/update-install'

const dump = String.raw`
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\{72af0017-4a38-57df-8a28-a5ce0b65fe45}
    DisplayName    REG_SZ    归一 Unyra
    DisplayIcon    REG_SZ    "C:\Users\maxwell\AppData\Local\Programs\unyra\Unyra.exe",0

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\{aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee}
    DisplayName    REG_SZ    归一 Unyra
    DisplayIcon    REG_SZ    "D:\Old\Unyra.exe",0
`

describe('update install location', () => {
  it('解析 reg query 的键和值，去掉花括号后拼回安装项', () => {
    const entries = parseRegistryDump(dump)
    expect(entries).toHaveLength(2)
    expect(entries[0].values.DisplayName).toBe('归一 Unyra')

    const key = installRegistryKeyFor(entries, 'C:\\Users\\maxwell\\AppData\\Local\\Programs\\unyra', '归一 Unyra')
    expect(key).toBe('HKEY_CURRENT_USER\\Software\\72af0017-4a38-57df-8a28-a5ce0b65fe45')
  })

  it('当前目录匹配不上时按产品名落到 per-user 安装项', () => {
    const entries = parseRegistryDump(dump)
    const key = installRegistryKeyFor(entries, 'C:\\Portable\\Unyra', '归一 Unyra')
    expect(key).toBe('HKEY_CURRENT_USER\\Software\\72af0017-4a38-57df-8a28-a5ce0b65fe45')
  })

  it('非卸载项 / 非 GUID 子键不会被误认', () => {
    const entries = parseRegistryDump(String.raw`
HKEY_CURRENT_USER\Software\Other
    DisplayName    REG_SZ    归一 Unyra
`)
    expect(installRegistryKeyFor(entries, 'C:\\Anywhere', '归一 Unyra')).toBeNull()
  })
})
