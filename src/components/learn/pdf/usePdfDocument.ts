/**
 * PDF 文档装载：moji-pdf:// 流式优先，失败退回字节通道；换文件时收掉旧 loadingTask。
 *
 * 从 PdfDocView 拆出来的一层，职责只有「把文件变成 PDFDocumentProxy」以及
 * 「页数与第 1 页基准尺寸的预热」——渲染、标注、OCR 都不在这里。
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
 * 读取 PDF 字节（协议不可用时的退路）：先试外部文件的媒体通道，再试用户目录相对路径。
 * 返回 null 时带上第一条通道的错误文案，交给调用方展示。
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
        // base64 坏掉就当没读到，继续走第二条通道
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
        // 同上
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
  /** 当前这份文档的 loadingTask：换文件 / 卸载时连 worker 一起收掉 */
  const taskRef = useRef<{ destroy: () => Promise<void> } | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)

    /** 认领一份已解析的文档：登记页数、预热第 1 页的基准尺寸 */
    const adopt = (doc: PDFDocumentProxy) => {
      if (!alive) {
        void doc.cleanup().catch(() => {})
        return
      }
      setPdfDoc(doc)
      setNumPages(doc.numPages)
      // 先建进度表再让页面挂载：子组件的 loadText 可能在父 effect 之前就写状态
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

        // 1. 绝对路径：走 moji-pdf:// 流式读取。Range 让首屏不必等整份文件，
        //    也不再经历 base64 → atob → 再复制 的三次拷贝。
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
            // 协议没注册 / 路径被拒 / 文档加密：退回字节通道，别把预览直接判死
          }
        }

        // 2. 字节通道（工作区相对路径、非 Electron 环境、或协议被策略挡掉时）
        const { bytes, error: readError } = await readPdfBytes(path)
        if (!alive) return
        if (!bytes || !bytes.byteLength) {
          setError(readError || t('未能读取 PDF 文件内容（文件不存在或内容为空）'))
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
        setError(err instanceof Error ? err.message : t('PDF 解析失败，可能已损坏或受密码保护'))
        setLoading(false)
      }
    })()

    return () => {
      alive = false
      // 换文件时把旧的 loadingTask 收掉：worker 与文档对象都不该挂在内存里
      const task = taskRef.current
      taskRef.current = null
      void task?.destroy().catch(() => {})
    }
  }, [path, pageMetrics])

  return { pdfDoc, numPages, loading, error }
}
