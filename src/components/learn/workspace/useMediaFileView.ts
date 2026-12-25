/**
 * Content loading from a file node to its dedicated viewer.
 *
 * Super docs / classroom are now real files in `files/`; tabs still use the old `super` /
 * `classroom` tab ids (so old tabs, links, and favorites still open after migration), but the
 * body is no longer read from node data:
 *
 * - `superdoc`: read `.html`, render in the SuperDocView sandbox;
 * - `classroom`: read `.lesson.xml`, parse with parseLessonXml into LessonCourse.
 *
 * Legacy nodes (not yet migrated / hand-built) still fall back to data.html / data.course for
 * compatibility.
 */

import { useEffect, useMemo, useState } from 'react'
import { t } from '../../../i18n'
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
      setState({ text: '', path: null, loading: false, error: t('This file node has no readable local path') })
      return
    }
    let alive = true
    setState((prev) => ({ ...prev, path, loading: true, error: undefined }))
    void (async () => {
      const r = await readLocalFile(path)
      if (!alive) return
      if (!r.ok) {
        setState({ text: '', path, loading: false, error: r.error || t('Failed to read file') })
        return
      }
      setState({ text: r.content, path, loading: false })
    })()
    return () => {
      alive = false
    }
  }, [path, tick])

  // Refresh after the same path is edited by an agent / externally; LocalDoc saves via the file tab's own tick,
  // this at least guarantees the latest on-disk version is visible when switching back to the viewer.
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
  // Parse once per file content: returning a fresh object on every render used to reset
  // ClassroomView's course state and rebuild the stage/scheduler while the old playback loop kept running.
  const parsed = useMemo(
    () => (loaded.text.trim() ? parseLessonXml(loaded.text) : null),
    [loaded.text],
  )
  if (legacy) {
    return {
      course: legacy.data.course,
      path: null,
      loading: false,
      warnings: [],
    }
  }
  if (!parsed) {
    return {
      course: null,
      path: loaded.path,
      loading: loaded.loading,
      error: loaded.error,
      warnings: [],
    }
  }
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
