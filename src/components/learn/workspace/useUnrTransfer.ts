import { useCallback, useEffect, useRef, useState } from 'react'
import type { DocView, LearnStore, TabRef } from '../../../learn/types'
import { exportGoalToUnr, importGoalFromPackage, parseUnrPackage, pickUnrFile, saveUnrFile } from '../../../learn/export/unrPackage'
import type { useLearnStore } from '../../../learn/useLearnStore'
import { t } from '../../../i18n'

type StoreApi = ReturnType<typeof useLearnStore>

/** Host capabilities needed for .unr share package import / export */
export interface UnrTransferDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  flush: StoreApi['flush']
  openTab: (ref: TabRef, preferredView?: DocView) => void
  onToast: (msg: string) => void
}

/* ---------- .unr goal share package (export / import / full-screen drag overlay) ---------- */
export function useUnrTransfer({ getLatest, set, flush, openTab, onToast }: UnrTransferDeps) {
  /** Export the whole goal as a .unr share package */
  const handleExportGoal = useCallback(
    async (goalId: string) => {
      try {
        const s = getLatest()
        const goal = s.goals.find((g) => g.id === goalId)
        if (!goal) {
          onToast(t('Goal not found'))
          return
        }
        const bytes = await exportGoalToUnr(s, goalId)
        const suggestedName = `${goal.title || t('Untitled goal')}.unr`
        const res = await saveUnrFile(bytes, suggestedName)
        if (res.ok) {
          onToast(t('Exported goal "{0}"', goal.title || ''))
        } else if (res.error) {
          onToast(t('Export failed: {0}', res.error || ''))
        }
      } catch (err) {
        onToast(t('Export failed: {0}', err instanceof Error ? err.message : String(err)))
      }
    },
    [getLatest, onToast],
  )

  /** Raise the file picker to import a .unr goal package */
  const handleImportGoal = useCallback(async () => {
    try {
      const file = await pickUnrFile()
      if (!file) return
      const buf = await file.arrayBuffer()
      const pkg = await parseUnrPackage(new Uint8Array(buf))
      const { store: nextStore, goal } = importGoalFromPackage(getLatest(), pkg)
      set(nextStore)
      await flush()
      openTab({ kind: 'outline', nodeId: goal.rootNodeId || goal.id, goalId: goal.id })
      onToast(t('Imported goal "{0}"', goal.title || ''))
    } catch (err) {
      onToast(t('Failed to import goal: {0}', err instanceof Error ? err.message : String(err)))
    }
  }, [flush, getLatest, onToast, openTab, set])

  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const dragCounter = useRef(0)

  useEffect(() => {
    /**
     * Determine whether a drag is a .unr goal package:
     * 1. Strictly check whether it contains Files;
     * 2. If concrete files can be read at the current event phase, strictly validate the file
     *    extension ends in .unr;
     * 3. In hover protected mode (Protected Mode; Chromium locks filenames for sandbox
     *    security):
     *    - Exclude drags over the node-universe structure canvas (StructureCanvas), so the
     *      canvas's own file-drop node-creation interaction wins;
     *    - Exclude all non-.unr files with a known specific MIME (e.g. PDF, image, text, audio /
     *      video, JSON);
     * 4. Finally, at drop (mouse release), leave protected mode and re-run a 100% strict check
     *    on the real filename extension.
     */
    const isUnrDrag = (e: DragEvent): boolean => {
      const dt = e.dataTransfer
      if (!dt?.types || !Array.from(dt.types).includes('Files')) return false

      // If over the node-universe structure canvas (StructureCanvas), do not show the full-screen import overlay, so it does not block the canvas view and drop targets
      const target = e.target as HTMLElement | null
      if (target?.closest?.('[data-structure-canvas]')) return false

      // If concrete files can be read now (e.g. certain system environment or non-protected phase), strictly check the extension is .unr
      if (dt.files && dt.files.length > 0) {
        return Array.from(dt.files).some((f) => (f.name || '').toLowerCase().endsWith('.unr'))
      }

      // In hover protected mode, item filenames are not directly readable, but common formats carry a specific system MIME
      if (dt.items && dt.items.length > 0) {
        for (let i = 0; i < dt.items.length; i++) {
          const item = dt.items[i]
          if (item.kind === 'file' && item.type) {
            const t = item.type.toLowerCase()
            // .unr is a custom format with no registered MIME; any file carrying a known MIME such as PDF / image / plain text / audio-video / JSON is definitely not .unr
            if (
              t.startsWith('image/') ||
              t.startsWith('video/') ||
              t.startsWith('audio/') ||
              t.startsWith('text/') ||
              t === 'application/pdf' ||
              t === 'application/json' ||
              t === 'application/zip' ||
              t === 'application/x-zip-compressed'
            ) {
              return false
            }
          }
        }
      }

      return true
    }

    const onDragEnter = (e: DragEvent) => {
      if (!isUnrDrag(e)) return
      dragCounter.current++
      if (dragCounter.current === 1) {
        setIsDraggingFile(true)
      }
    }

    const onDragOver = (e: DragEvent) => {
      if (!isUnrDrag(e)) {
        if (isDraggingFile) {
          dragCounter.current = 0
          setIsDraggingFile(false)
        }
      } else if (!isDraggingFile && dragCounter.current > 0) {
        setIsDraggingFile(true)
      }
    }

    const onDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types || !Array.from(e.dataTransfer.types).includes('Files')) return
      dragCounter.current--
      if (dragCounter.current <= 0) {
        dragCounter.current = 0
        setIsDraggingFile(false)
      }
    }

    const onDropOrEnd = () => {
      dragCounter.current = 0
      setIsDraggingFile(false)
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDropOrEnd, true)
    window.addEventListener('dragend', onDropOrEnd, true)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDropOrEnd, true)
      window.removeEventListener('dragend', onDropOrEnd, true)
    }
  }, [isDraggingFile])

  return { handleExportGoal, handleImportGoal, isDraggingFile }
}
