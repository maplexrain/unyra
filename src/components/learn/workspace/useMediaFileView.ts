/**
 * 文件节点 → 专用查看器的内容加载。
 *
 * 超级文档 / 课堂现在都是 `files/` 里的真实文件，页签仍然沿用旧的 `super` /
 * `classroom` 页签 id（这样旧页签、链接、收藏在迁移后都还能打开），但正文
 * 不再从节点 data 里读：
 *
 * - `superdoc`：读 `.html`，交给 SuperDocView 沙箱渲染；
 * - `classroom`：读 `.lesson.xml`，交给 parseLessonXml 解析成 LessonCourse。
 *
 * 旧节点（还没跑迁移 / 手工构造）仍回退到 data.html / data.course，保证兼容。
 */

import { useEffect, useMemo, useState } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { LessonCourse } from '../../../learn/classroom/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { readLocalFile } from '../../../lib/localFiles'
import { parseLessonXml } from '../../../learn/classroom/xml'
import { vfsBus } from '../../../vfs/bus'

interface LoadedText {
  text: string
  path: string | null
  loading: boolean
  error?: string
}

function useFileText(store: LearnStore, nodeId: string): LoadedText {
  const fileNode = getNodeOfKind(store, nodeId, 'file') as NodeRecord<'file'> | undefined
  const path = useMemo(
    () => (fileNode?.data.fileKind === 'local' ? localPathOfFileNode(store, fileNode) : null),
    [store, fileNode],
  )
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<LoadedText>({ text: '', path, loading: !!path })

  useEffect(() => {
    if (!path) {
      setState({ text: '', path: null, loading: false, error: '这个文件节点没有可读取的本地路径' })
      return
    }
    let alive = true
    setState((prev) => ({ ...prev, path, loading: true, error: undefined }))
    void (async () => {
      const r = await readLocalFile(path)
      if (!alive) return
      if (!r.ok) {
        setState({ text: '', path, loading: false, error: r.error || '读取文件失败' })
        return
      }
      setState({ text: r.content, path, loading: false })
    })()
    return () => {
      alive = false
    }
  }, [path, tick])

  // 同一条路径被 Agent / 外部编辑后刷新；LocalDoc 保存走文件页签自己的 tick，
  // 这里至少保证「切回查看器」时能看到磁盘上的最新版。
  useEffect(() => {
    if (!path) return
    return vfsBus.subscribePath(path, () => setTick((n) => n + 1))
  }, [path])

  return state
}

export interface SuperdocFileState {
  html: string
  path: string | null
  loading: boolean
  error?: string
}

export function useSuperdocFile(store: LearnStore, nodeId: string): SuperdocFileState {
  const legacy = getNodeOfKind(store, nodeId, 'superdoc') as
    | NodeRecord<'superdoc'>
    | undefined
  const loaded = useFileText(store, nodeId)
  if (legacy) {
    return { html: legacy.data.html, path: null, loading: false }
  }
  return { html: loaded.text, path: loaded.path, loading: loaded.loading, error: loaded.error }
}

export interface ClassroomFileState {
  course: LessonCourse | null
  path: string | null
  loading: boolean
  error?: string
  warnings: string[]
}

export function useClassroomFile(store: LearnStore, nodeId: string): ClassroomFileState {
  const legacy = getNodeOfKind(store, nodeId, 'classroom') as
    | NodeRecord<'classroom'>
    | undefined
  const loaded = useFileText(store, nodeId)
  if (legacy) {
    return {
      course: legacy.data.course,
      path: null,
      loading: false,
      warnings: [],
    }
  }
  if (!loaded.text.trim()) {
    return {
      course: null,
      path: loaded.path,
      loading: loaded.loading,
      error: loaded.error,
      warnings: [],
    }
  }
  const parsed = parseLessonXml(loaded.text)
  if (!parsed.ok) {
    return {
      course: null,
      path: loaded.path,
      loading: false,
      error: parsed.error,
      warnings: parsed.warnings,
    }
  }
  return {
    course: parsed.course,
    path: loaded.path,
    loading: false,
    warnings: parsed.warnings,
  }
}
