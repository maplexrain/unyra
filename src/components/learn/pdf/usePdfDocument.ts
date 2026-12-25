/**
 * PDF document loading: moji-pdf:// streaming first, fall back to the byte channel; the old
 * loadingTask is disposed when swapping files.
 *
 * A layer split out of PdfDocView; its only job is turning the file into a PDFDocumentProxy and
 * prewarming page count and the first-page base size — rendering, annotation and OCR are not here.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { loadPdfjs, pdfDocumentOptions } from '../../../learn/pdfRender'
import { absolutePdfPath, pdfDocUrl } from '../../../learn/pdfSource'
import { isElectron } from '../../../lib/native'
import { readLocalMediaFile } from '../../../lib/localFiles'
import { readUserBinary, userAbsPrefix } from '../../../lib/storage'
import { initOcrProgress } from '../../../lib/ocr/ocrProgress'
import type { PdfPageMetrics } from '../../../learn/pdfOffsets'
import { t } from '../../../i18n'

export interface PdfDocumentState {
  pdfDoc: PDFDocumentProxy | null
  numPages: number
  loading: boolean
  error: string | null
}

/**
 * Read PDF bytes (fallback when the protocol is unavailable): try the external file media channel
 * first, then a user-directory relative path. On null, carry the first channel's error message for
 * the caller to display.
 */
export async function readPdfBytes(path: string): Promise<{ bytes: Uint8Array | null; error?: string }> {
  const res = await readLocalMediaFile(path)
  if (res.ok && res.dataUrl) {
    const commaIdx = res.dataUrl.indexOf(',')
    if (commaIdx !== -1) {
      const b64 = res.dataUrl.slice(commaIdx + 1)
      try {
        const binStr = atob(b64)
        const u8 = new Uint8Array(binStr.length)
        for (let i = 0; i < binStr.length; i++) u8[i] = binStr.charCodeAt(i)
        return { bytes: u8 }
      } catch {
        // A broken base64 counts as unread; continue to the second channel.
      }
    }
  }

  const prefix = userAbsPrefix()?.replace(/\\/g, '/').toLowerCase()
  const normPath = path.replace(/\\/g, '/')
  let rel: string | null = null
  if (prefix && normPath.toLowerCase().startsWith(prefix)) {
    rel = normPath.slice(prefix.length).replace(/^[/]+/, '')
  } else if (!/^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(path)) {
    rel = normPath
  }
  if (rel) {
    const userUrl = await readUserBinary(rel)
    if (userUrl) {
      const commaIdx = userUrl.indexOf(',')
      const b64 = commaIdx !== -1 ? userUrl.slice(commaIdx + 1) : userUrl
      try {
        const binStr = atob(b64)
        const u8 = new Uint8Array(binStr.length)
        for (let i = 0; i < binStr.length; i++) u8[i] = binStr.charCodeAt(i)
        return { bytes: u8 }
      } catch {
        // Same as above.
      }
    }
  }
  return { bytes: null, error: res.error }
}

export function usePdfDocument(path: string, pageMetrics: RefObject<PdfPageMetrics>): PdfDocumentState {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** This document's loadingTask: dispose it together with the worker on file swap / unmount. */
  const taskRef = useRef<{ destroy: () => Promise<void> } | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)

    /** Claim a parsed document: record page count and prewarm the first page's base size. */
    const adopt = (doc: PDFDocumentProxy) => {
      if (!alive) {
        void doc.cleanup().catch(() => {})
        return
      }
      setPdfDoc(doc)
      setNumPages(doc.numPages)
      // Build the progress table before the page mounts: a child component's loadText may write state before the parent effect.
      initOcrProgress(path, doc.numPages)
      setLoading(false)
      void (async () => {
        try {
          const p1 = await doc.getPage(1)
          const vp = p1.getViewport({ scale: 1 })
          pageMetrics.current?.setFallback({ width: Math.floor(vp.width), height: Math.floor(vp.height) })
        } catch {}
      })()
    }

    void (async () => {
      try {
        const pdfjs = await loadPdfjs()

        // 1. Absolute path: read via moji-pdf:// streaming. Range means the first screen does not wait for the whole file,
        //    and no longer goes through the three copies of base64 → atob → copy again.
        const abs = absolutePdfPath(path)
        if (abs && isElectron()) {
          try {
            const task = pdfjs.getDocument({ url: pdfDocUrl(abs), ...pdfDocumentOptions() })
            const doc = await task.promise
            if (!alive) {
              void task.destroy().catch(() => {})
              return
            }
            taskRef.current = task
            adopt(doc)
            return
          } catch {
            // Protocol not registered / path denied / encrypted document: fall back to the byte channel; do not write off the preview outright.
          }
        }

        // 2. Byte channel (workspace relative path, non-Electron environment, or protocol blocked by policy).
        const { bytes, error: readError } = await readPdfBytes(path)
        if (!alive) return
        if (!bytes || !bytes.byteLength) {
          setError(readError || t('Could not read PDF content (file missing or empty)'))
          setLoading(false)
          return
        }

        const task = pdfjs.getDocument({ data: bytes.slice(), ...pdfDocumentOptions() })
        const doc = await task.promise
        if (!alive) {
          void task.destroy().catch(() => {})
          return
        }
        taskRef.current = task
        adopt(doc)
      } catch (err: unknown) {
        if (!alive) return
        setError(err instanceof Error ? err.message : t('PDF parsing failed; it may be corrupted or password-protected'))
        setLoading(false)
      }
    })()

    return () => {
      alive = false
      // Dispose the old loadingTask on file swap: neither the worker nor the document object should stay in memory.
      const task = taskRef.current
      taskRef.current = null
      void task?.destroy().catch(() => {})
    }
  }, [path, pageMetrics])

  return { pdfDoc, numPages, loading, error }
}
