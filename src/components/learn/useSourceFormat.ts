/**
 * The 'format source' action in the editor.
 *
 * Split out so SourceEditor only handles editor assembly: choosing the Prettier parser by
 * extension, handling the temporary in-progress / success / failure notices, and giving up
 * the overwrite if the user edits the body during Prettier's first load all converge here.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { EditorView } from '@codemirror/view'
import { extOfPath, formatSourceText, isSourceFormattable } from '../../lib/formatSource'
import { t } from '../../i18n'

interface UseSourceFormatArgs {
  viewRef: RefObject<EditorView | null>
  /** Extension of the current file; inferred from label when absent */
  ext?: string
  label: string
  readOnly: boolean
  /** Closure ref to the latest value at editor mount, so shortcuts / buttons do not get stale props */
  extRef: RefObject<string | undefined>
  labelRef: RefObject<string>
  readOnlyRef: RefObject<boolean>
}

export function useSourceFormat({
  viewRef,
  ext,
  label,
  readOnly,
  extRef,
  labelRef,
  readOnlyRef,
}: UseSourceFormatArgs) {
  const [formatting, setFormatting] = useState(false)
  const [formatNote, setFormatNote] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null)
  const formattingRef = useRef(false)
  const formatNoteTimer = useRef<number | null>(null)
  const formatActionRef = useRef<() => void>(() => {})

  const showFormatNote = useCallback((text: string, tone: 'ok' | 'warn' = 'ok') => {
    setFormatNote({ text, tone })
    if (formatNoteTimer.current !== null) window.clearTimeout(formatNoteTimer.current)
    formatNoteTimer.current = window.setTimeout(() => {
      formatNoteTimer.current = null
      setFormatNote(null)
    }, 2400)
  }, [])

  const formatExt = ext || extOfPath(label)
  const canFormat = !readOnly && isSourceFormattable(formatExt)

  const handleFormat = useCallback(async () => {
    const view = viewRef.current
    if (!view || readOnlyRef.current || formattingRef.current) return
    const currentExt = extRef.current || extOfPath(labelRef.current)
    if (!isSourceFormattable(currentExt)) {
      showFormatNote(t('{0}: formatting is not supported yet', currentExt || 'This type'), 'warn')
      return
    }
    formattingRef.current = true
    setFormatting(true)
    try {
      const source = view.state.doc.toString()
      const result = await formatSourceText(source, currentExt)
      if (!result.ok || result.text === undefined) {
        showFormatNote(result.error || t('Formatting failed'), 'warn')
        return
      }
      // Prettier's first parser load may take a second or two; if the user edits the body during that time,
      // do not overwrite the new input wholesale with the old snapshot.
      if (view.state.doc.toString() !== source) {
        showFormatNote(t('Content changed during formatting; cancelled'), 'warn')
        return
      }
      if (result.text === source) {
        showFormatNote(t('Already up to date'))
        return
      }
      const head = Math.min(view.state.selection.main.head, result.text.length)
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: result.text },
        selection: { anchor: head },
      })
      showFormatNote(t('Formatted · {0}', result.parser ?? currentExt))
    } catch (err) {
      showFormatNote(err instanceof Error ? err.message : String(err), 'warn')
    } finally {
      formattingRef.current = false
      setFormatting(false)
    }
  }, [showFormatNote, viewRef, readOnlyRef, extRef, labelRef])

  useEffect(() => {
    formatActionRef.current = () => void handleFormat()
  }, [handleFormat])

  useEffect(() => {
    return () => {
      if (formatNoteTimer.current !== null) window.clearTimeout(formatNoteTimer.current)
    }
  }, [])

  return { formatting, formatNote, canFormat, handleFormat, formatActionRef }
}
