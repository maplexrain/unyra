/**
 * V4 用例共用的小工具：造切片、造内存磁盘。
 *
 * 内存磁盘的路径一律**相对存储根**（`users/u1/docs/...`），与迁移上下文的口径一致；
 * 目录由文件路径推出来，不单独维护一份目录表。
 */

import type { StorageEntry } from '../../src/lib/native'
import type { NodeKind, V4GraphSlice } from '../../src/learn/v4/types'
import { emptySlice } from '../../src/learn/v4/empty'
import { createNode } from '../../src/learn/v4/ops'

export function sliceWithGoal(goalId = 'g1'): V4GraphSlice {
  return {
    ...emptySlice(),
    goals: [{ id: goalId, title: '高数', question: '高数', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
  }
}

/** 建节点；断言风格：建不出来就让用例直接失败（比到处 if 清楚） */
export function add(state: V4GraphSlice, kind: NodeKind, title: string, data: unknown, goalId = 'g1', parentId?: string, slot?: string): { state: V4GraphSlice; id: string } {
  const res = createNode(state, { kind, title, goalId, data, ...(parentId ? { parentId } : {}), ...(slot ? { slot } : {}) })
  if (!res.ok) throw new Error(`createNode(${kind}) 失败：${res.error}`)
  return { state: res.state, id: res.node.id }
}

export interface MemoryDisk {
  files: Map<string, string>
  dirs: Set<string>
  storage: {
    listDir: (rel: string) => Promise<StorageEntry[]>
    readText: (rel: string) => Promise<string | null>
    writeText: (rel: string, text: string) => Promise<boolean>
    readJson: <T>(rel: string) => Promise<T | null>
    writeJson: (rel: string, data: unknown) => Promise<boolean>
    removePath: (rel: string) => Promise<boolean>
    mkdir: (rel: string) => Promise<boolean>
    movePath: (from: string, to: string) => Promise<boolean>
    readYaml: <T>() => Promise<T | null>
    writeYaml: () => Promise<boolean>
  }
}

const parentOf = (rel: string): string => rel.split('/').slice(0, -1).join('/')

export function memoryDisk(seed: Record<string, string | Record<string, unknown>> = {}): MemoryDisk {
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const track = (rel: string): void => {
    const segs = rel.split('/')
    for (let i = 1; i < segs.length; i++) dirs.add(segs.slice(0, i).join('/'))
  }
  for (const [rel, value] of Object.entries(seed)) {
    files.set(rel, typeof value === 'string' ? value : JSON.stringify(value))
    track(rel)
  }

  const listDir = async (rel: string): Promise<StorageEntry[]> => {
    const prefix = rel ? `${rel}/` : ''
    const out = new Map<string, StorageEntry>()
    for (const path of files.keys()) {
      if (!path.startsWith(prefix)) continue
      const sub = path.slice(prefix.length)
      const head = sub.split('/')[0]
      const isDir = sub.includes('/')
      if (!out.has(head) || isDir) out.set(head, { name: head, dir: isDir })
    }
    for (const d of dirs) {
      if (!d.startsWith(prefix)) continue
      const sub = d.slice(prefix.length)
      if (!sub) continue
      const head = sub.split('/')[0]
      if (!sub.includes('/')) out.set(head, { name: head, dir: true })
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  const moveAll = async (from: string, to: string): Promise<boolean> => {
    const moved: Array<[string, string]> = []
    for (const key of files.keys()) {
      if (key === from) moved.push([key, to])
      else if (key.startsWith(`${from}/`)) moved.push([key, to + key.slice(from.length)])
    }
    if (!moved.length) return false
    for (const [k, v] of moved) {
      const text = files.get(k) as string
      files.delete(k)
      files.set(v, text)
      track(v)
    }
    return true
  }

  const storage: MemoryDisk['storage'] = {
    listDir,
    readText: async (rel) => files.get(rel) ?? null,
    writeText: async (rel, text) => {
      files.set(rel, text)
      track(rel)
      return true
    },
    readJson: async <T>(rel: string) => {
      const raw = files.get(rel)
      if (!raw) return null
      try {
        return JSON.parse(raw) as T
      } catch {
        return null
      }
    },
    writeJson: async (rel, data) => {
      files.set(rel, JSON.stringify(data))
      track(rel)
      return true
    },
    removePath: async (rel) => {
      for (const key of [...files.keys()]) if (key === rel || key.startsWith(`${rel}/`)) files.delete(key)
      for (const d of [...dirs]) if (d === rel || d.startsWith(`${rel}/`)) dirs.delete(d)
      return true
    },
    mkdir: async (rel) => {
      dirs.add(rel)
      return true
    },
    movePath: moveAll,
    readYaml: async <T>() => null as T | null,
    writeYaml: async () => true,
  }

  return { files, dirs, storage }
}

/** 把内存磁盘化成迁移脚本用的只读面（路径即存储根相对路径） */
export function diskOf(disk: MemoryDisk) {
  return {
    listDir: (rel: string) => disk.storage.listDir(rel),
    readText: (rel: string) => disk.storage.readText(rel),
  }
}

export const nodeFiles = (disk: MemoryDisk, prefix: string): string[] =>
  [...disk.files.keys()].filter((k) => k.startsWith(prefix) && k.endsWith('.json'))

export { parentOf }
