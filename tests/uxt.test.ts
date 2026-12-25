/**
 * Reading `.uxt` plugin packages: production-package shape and security boundaries.
 *
 * The build script produces a ZIP container; here a minimal store-mode ZIP fixture pins the
 * reader: manifest/main/cover/assets are allowed, out-of-bounds paths and files outside the
 * package are rejected.
 */
import { describe, expect, it } from 'vitest'
import { readUxt } from '../electron/uxt'

interface Entry {
  path: string
  data: string | Buffer
}

function storeZip(entries: Entry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf-8')
    const name = Buffer.from(entry.path, 'utf-8')
    const local = Buffer.alloc(30 + name.length + data.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(0, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    name.copy(local, 30)
    data.copy(local, 30 + name.length)
    locals.push(local)

    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    name.copy(central, 46)
    centrals.push(central)
    offset += local.length
  }

  const directory = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(directory.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, eocd])
}

function validEntries(): Entry[] {
  return [
    { path: 'manifest.json', data: JSON.stringify({ name: '示例插件', main: 'main.js', version: '1.0.0' }) },
    { path: 'main.js', data: 'module.exports = {}' },
    { path: 'cover.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
    { path: 'assets/icon.svg', data: '<svg />' },
  ]
}

describe('.uxt 读取器', () => {
  it('读取合法生产包', () => {
    const pkg = readUxt(storeZip(validEntries()))
    expect(pkg.manifest.name).toBe('示例插件')
    expect(pkg.files.map((file) => file.path)).toEqual([
      'manifest.json',
      'main.js',
      'cover.png',
      'assets/icon.svg',
    ])
  })

  it('拒绝路径穿越与包外文件', () => {
    expect(() => readUxt(storeZip([...validEntries(), { path: '../evil.js', data: 'x' }]))).toThrow(
      'Invalid plugin package path',
    )
    expect(() => readUxt(storeZip([...validEntries(), { path: 'secrets.txt', data: 'x' }]))).toThrow(
      'may only contain',
    )
    expect(() => readUxt(storeZip([...validEntries(), { path: 'assets/../../x', data: 'x' }]))).toThrow(
      'Invalid plugin package path',
    )
    expect(() => readUxt(storeZip([...validEntries(), { path: '/main.js', data: 'x' }]))).toThrow(
      'must be relative',
    )
    expect(() => readUxt(storeZip([...validEntries(), { path: 'C:/main.js', data: 'x' }]))).toThrow(
      'must be relative',
    )
  })

  it('要求 manifest.main 指向 main.js 且包里有 main.js', () => {
    const entries = validEntries().filter((entry) => entry.path !== 'main.js')
    expect(() => readUxt(storeZip(entries))).toThrow('missing main.js')

    const wrongMain = validEntries().map((entry) =>
      entry.path === 'manifest.json'
        ? { ...entry, data: JSON.stringify({ name: '示例插件', main: 'index.js' }) }
        : entry,
    )
    expect(() => readUxt(storeZip(wrongMain))).toThrow('manifest.main must point to main.js')
  })

  it('拒绝重复路径', () => {
    expect(() => readUxt(storeZip([...validEntries(), { path: 'main.js', data: 'x' }]))).toThrow(
      'Duplicate path',
    )
  })
})
