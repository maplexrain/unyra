/**
 * PDF 阅览数据落到「文件节点」的那一层：标注、OCR 缓存与建节点动作。
 *
 * PdfDocView 只负责画页面；「这份 PDF 的标注从哪来、往哪写」独立在这里，原因是：
 * - 绑定节点后**唯一真相在节点上**（不再写 localStorage），未绑定才退回本地暂存；
 * - 拓扑卡统计里删除 / 修改会从 props 回流，两份真相必须收敛成一份；
 * - OCR 缓存按页合并写回，多页并发识别时不能互相覆盖。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Annotation } from '../../../learn/types'
import type { FileOcrCache, FileOcrPage } from '../../../learn/v4/model'
import {
  annotationsFromNode,
  annotationsToNode,
  loadPdfAnnotations,
  savePdfAnnotations,
  type PdfAnnotation,
} from './pdfAnnotations'
import {
  clearPdfOcrCache,
  emptyOcrCache,
  loadPdfOcrCache,
  mergeOcrCaches,
  savePdfOcrCache,
  withOcrPage,
} from './pdfOcrCache'

export interface PdfNodeSeed {
  annotations: Annotation[]
  ocrCache?: FileOcrCache
}

export interface PdfFileNodeDeps {
  path: string
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  nodeOcrCache?: FileOcrCache
  onUpdateNode?: (patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
  onCreateNode?: (
    path: string,
    title: string,
    seed?: PdfNodeSeed,
  ) => Promise<{ nodeId: string } | null> | void
  onToast?: (msg: string) => void
  title: string
}

export function usePdfFileNode({
  path,
  fileNodeId,
  nodeAnnotations,
  nodeOcrCache,
  onUpdateNode,
  onCreateNode,
  onToast,
  title,
}: PdfFileNodeDeps) {
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>(() =>
    fileNodeId ? annotationsFromNode(nodeAnnotations) : loadPdfAnnotations(path),
  )
  const [hydratedPath, setHydratedPath] = useState(path)
  /**
   * OCR 缓存以**本地这份**为准：节点 props 只是回流的快照。
   * 之前每次渲染都拿 props 覆盖 ref，滚动触发的重渲染会把刚写入、还没回流的页冲掉，
   * 表现就是「识别过的页莫名其妙又没缓存了」。
   */
  const [ocrCache, setOcrCache] = useState<FileOcrCache>(() => {
    const local = loadPdfOcrCache(path) ?? emptyOcrCache()
    return fileNodeId ? mergeOcrCaches(local, nodeOcrCache) : local
  })
  /** 多页并发识别时的即时基底（state 要等下一次渲染，来不及） */
  const ocrCacheRef = useRef<FileOcrCache>(ocrCache)
  /** 清缓存的时刻：早于它的节点回流页一律不收回，避免在途 OCR 把旧页复活 */
  const clearedAtRef = useRef(0)
  /** 写回函数每次 render 都是新箭头：用 ref 避开「落盘 effect 每次渲染都跑」的死循环 */
  const updateNodeRef = useRef(onUpdateNode)
  updateNodeRef.current = onUpdateNode

  // 换文件 / 换节点身份：读回这一份自己的标注与 OCR 缓存；先换 hydratedPath，落盘 effect 才不会写错文件
  useEffect(() => {
    setAnnotations(fileNodeId ? annotationsFromNode(nodeAnnotations) : loadPdfAnnotations(path))
    setHydratedPath(path)
    const local = loadPdfOcrCache(path) ?? emptyOcrCache()
    const initialOcr = fileNodeId ? mergeOcrCaches(local, nodeOcrCache) : local
    ocrCacheRef.current = initialOcr
    setOcrCache(initialOcr)
    clearedAtRef.current = 0
    // 只在换文件 / 换节点身份时重置：nodeAnnotations / nodeOcrCache 的后续变化由同步 effect 接
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, fileNodeId])

  // 节点上的标注被别处改了（拓扑卡统计里删除 / 修改）：同步回来，避免两份真相打架
  useEffect(() => {
    if (!fileNodeId) return
    const next = annotationsFromNode(nodeAnnotations)
    setAnnotations((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  }, [fileNodeId, nodeAnnotations])

  // 节点上的 OCR 缓存回流：只合并比本地新的页；本地刚写入但还没回流的页不会被冲掉
  useEffect(() => {
    if (!fileNodeId) return
    const base = ocrCacheRef.current
    const merged = mergeOcrCaches(base, nodeOcrCache, { ignoreBefore: clearedAtRef.current })
    if (merged === base) return
    ocrCacheRef.current = merged
    setOcrCache(merged)
  }, [fileNodeId, nodeOcrCache])

  useEffect(() => {
    if (hydratedPath !== path) return
    if (fileNodeId) {
      // 绑定节点后唯一真相在节点上；localStorage 那套不再写入。
      // 先与节点上那份比一次：内容没变就不落库，打开文件节点不该平白写一次 store。
      const payload = annotationsToNode(annotations)
      const onNode = annotationsToNode(annotationsFromNode(nodeAnnotations))
      if (JSON.stringify(payload) === JSON.stringify(onNode)) return
      updateNodeRef.current?.({ annotations: payload })
    } else {
      savePdfAnnotations(path, annotations)
    }
  }, [hydratedPath, path, annotations, fileNodeId, nodeAnnotations])

  /** 一页文字层识别完成：先并入本地缓存，再整份写回节点（未绑定则暂存 localStorage） */
  const writeOcrPage = useCallback(
    (pageNum: number, page: FileOcrPage) => {
      const base = ocrCacheRef.current
      const current = base.pages[String(pageNum)]
      // 同一页已有更新的结果（比如清缓存前在途的旧识别）就别覆盖
      if (current && current.createdAt > page.createdAt) return
      const next = withOcrPage(base, pageNum, page)
      ocrCacheRef.current = next
      setOcrCache(next)
      if (!fileNodeId) {
        savePdfOcrCache(path, next)
        return
      }
      updateNodeRef.current?.({ ocrCache: next })
    },
    [fileNodeId, path],
  )

  /** 右键清缓存：本地、localStorage、节点三处一起清，否则下一次打开又命中旧缓存 */
  const clearNodeOcrCache = useCallback(() => {
    const clearedAt = Date.now()
    clearedAtRef.current = clearedAt
    const empty = emptyOcrCache()
    ocrCacheRef.current = empty
    setOcrCache(empty)
    clearPdfOcrCache(path)
    if (fileNodeId) updateNodeRef.current?.({ ocrCache: empty })
  }, [fileNodeId, path])

  /** 右键「创建节点」与未绑定标记共用：返回新节点（失败 / 取消返回 null） */
  const createNode = useCallback(
    async (seed?: PdfNodeSeed) => {
      if (!onCreateNode) {
        onToast?.('当前页面还不能创建节点')
        return null
      }
      try {
        return (await onCreateNode(path, title, seed)) ?? null
      } catch {
        return null
      }
    },
    [onCreateNode, onToast, path, title],
  )

  /** 注解统计里的「修改」：只改正文，矩形 / 页码 / 原文不动 */
  const updateAnnotationBody = useCallback(
    (id: string, body: string) => {
      setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, note: body } : a)))
      onToast?.('已更新注解')
    },
    [onToast],
  )

  const deleteAnnotation = useCallback(
    (id: string) => {
      setAnnotations((prev) => prev.filter((a) => a.id !== id))
      onToast?.('已删除这一条')
    },
    [onToast],
  )

  const nodeAnnotView = useMemo(() => annotationsToNode(annotations), [annotations])

  return {
    annotations,
    setAnnotations,
    nodeAnnotView,
    ocrCache,
    writeOcrPage,
    clearNodeOcrCache,
    createNode,
    updateAnnotationBody,
    deleteAnnotation,
  }
}
