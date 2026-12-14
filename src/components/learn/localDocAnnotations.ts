/**
 * 本地 / 工作区**文本文件**的注解层：标记、注解与「了解」都存在这里，和 PDF 的
 * `usePdfFileNode` 是同一套思路，只是锚点是 doc 区间而不是页内矩形：
 *
 * - 这份文件绑定到某个文件节点时（`fileNodeId` 有值），**唯一真相在节点上**，
 *   改动经 `onUpdateNode({ annotations })` 写回；拓扑卡统计里删改会随 props 回流。
 * - 未绑定（纯外部文件）时退回 localStorage，按路径分键；绑定那一刻把本地这份
 *   合并进节点，不让用户在这些文件上做的标记凭空消失。
 *
 * 渲染不改正文：注解由 MarkdownView 在渲染后包裹（见 lib/annotation），这里只负责存。
 */
import { useEffect, useRef, useState } from 'react'
import type { Annotation, AnnotationAnchor, AnnotationStyle } from '../../learn/types'
import {
  annotationAnchorKey,
  annotationAnchorOf,
  annotationDomKey,
  createAnnotation,
} from '../../learn/annotationModel'

const KEY_PREFIX = 'moji:localDocAnnotations:v1:'

function keyOf(path: string): string {
  return KEY_PREFIX + path
}

/** 只认形状对得上的条目：localStorage 里的脏数据不该让整份文档的注解层崩掉 */
function isAnnotation(v: unknown): v is Annotation {
  if (!v || typeof v !== 'object') return false
  const a = v as Annotation
  return typeof a.term === 'string' && typeof a.body === 'string'
}

export function loadLocalDocAnnotations(path: string): Annotation[] {
  try {
    const raw = localStorage.getItem(keyOf(path))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isAnnotation) : []
  } catch {
    return []
  }
}

export function saveLocalDocAnnotations(path: string, items: Annotation[]): void {
  try {
    if (items.length === 0) localStorage.removeItem(keyOf(path))
    else localStorage.setItem(keyOf(path), JSON.stringify(items))
  } catch {
    /* 存不下（配额满 / 隐私模式）不该影响阅读 */
  }
}

/** 绑定节点那一刻：节点上已有的优先，本地那份里同锚点的不重复搬 */
function mergeAnnotations(nodeItems: Annotation[], localItems: Annotation[]): Annotation[] {
  const has = new Set(nodeItems.map((a) => annotationAnchorKey(annotationAnchorOf(a))))
  const extra = localItems.filter((a) => !has.has(annotationAnchorKey(annotationAnchorOf(a))))
  return extra.length ? [...nodeItems, ...extra] : nodeItems
}

interface Opts {
  path: string
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
}

export function useLocalDocAnnotations({ path, fileNodeId, nodeAnnotations, onUpdateNode }: Opts) {
  const [annotations, setAnnotations] = useState<Annotation[]>(() =>
    fileNodeId ? mergeAnnotations(nodeAnnotations ?? [], loadLocalDocAnnotations(path)) : loadLocalDocAnnotations(path),
  )

  /** 最新 props 放 ref：回流的比较与落盘不能因为「每轮都是新数组」反复触发 */
  const nodeAnnotationsRef = useRef(nodeAnnotations)
  nodeAnnotationsRef.current = nodeAnnotations
  const updateNodeRef = useRef(onUpdateNode)
  updateNodeRef.current = onUpdateNode
  /** 上一次水合的「文件 + 绑定身份」：换文件要重新读，绑定切换要把本地那份搬上节点 */
  const hydratedForRef = useRef(`${path}|${fileNodeId ?? ''}`)
  /** 节点回流的同步只在「同一绑定身份」下生效：刚换绑那一轮不能把刚合并进来的本地注解冲掉 */
  const syncedNodeIdRef = useRef<string | undefined>(fileNodeId)
  const syncReadyRef = useRef(false)

  // 换文件 / 绑定身份变了：读回这一份自己的注解；从未绑定变成已绑定时合并本地那份
  useEffect(() => {
    const key = `${path}|${fileNodeId ?? ''}`
    if (hydratedForRef.current === key) return
    const wasBound = hydratedForRef.current.endsWith('|') === false
    hydratedForRef.current = key
    const local = loadLocalDocAnnotations(path)
    if (fileNodeId) {
      const merged = wasBound ? (nodeAnnotationsRef.current ?? []) : mergeAnnotations(nodeAnnotationsRef.current ?? [], local)
      setAnnotations(merged)
      if (!wasBound && local.length) saveLocalDocAnnotations(path, [])
    } else {
      setAnnotations(local)
    }
    // 只在路径 / 绑定身份变化时水合；props 的后续变化由下面的回流 effect 接
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, fileNodeId])

  // 节点上的注解被别处改了（拓扑卡统计里删除 / 修改）：同步回来，避免两份真相打架
  useEffect(() => {
    if (!fileNodeId) {
      syncedNodeIdRef.current = undefined
      syncReadyRef.current = false
      return
    }
    const switched = syncedNodeIdRef.current !== fileNodeId
    syncedNodeIdRef.current = fileNodeId
    if (!syncReadyRef.current) {
      // 挂载首轮：初始 state 已经把节点与本地那份合并好了，不能再拿 props 覆盖
      syncReadyRef.current = true
      return
    }
    if (switched) return
    const next = nodeAnnotations ?? []
    setAnnotations((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  }, [fileNodeId, nodeAnnotations])

  // 落盘：绑定了就写节点（与节点上那份不同才写），没绑定写 localStorage
  useEffect(() => {
    if (fileNodeId) {
      const onNode = nodeAnnotationsRef.current ?? []
      if (JSON.stringify(annotations) === JSON.stringify(onNode)) return
      updateNodeRef.current?.({ annotations })
    } else {
      saveLocalDocAnnotations(path, annotations)
    }
  }, [annotations, path, fileNodeId])

  const saveAnnotation = (
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
  ): void => {
    setAnnotations((prev) => {
      if (existingId) {
        const hit = prev.find((a) => annotationDomKey(a) === existingId)
        if (hit) {
          return prev.map((a) =>
            a === hit
              ? { ...a, body, ...(style ? { style } : { style: undefined }) }
              : a,
          )
        }
      }
      return [
        ...prev,
        createAnnotation({
          term,
          body,
          kind: 'note',
          anchor: anchor ?? { type: 'term', term, occurrence: occurrence ?? 0 },
          ...(style ? { style } : {}),
        }),
      ]
    })
  }

  const deleteAnnotation = (id: string): void => {
    setAnnotations((prev) => prev.filter((a) => annotationDomKey(a) !== id))
  }

  /** 「了解」：同一个锚点只保留一条，模型改写时就地更新 body */
  const upsertUnderstand = (term: string, anchor: AnnotationAnchor, body: string): void => {
    setAnnotations((prev) => {
      const key = annotationAnchorKey(anchor)
      const hit = prev.find(
        (a) => annotationAnchorKey(annotationAnchorOf(a)) === key && (a.kind ?? 'understand') === 'understand',
      )
      if (hit) {
        return prev.map((a) => (a === hit ? { ...a, body, thread: [] } : a))
      }
      return [
        ...prev,
        createAnnotation({ term, body, kind: 'understand', anchor, thread: [] }),
      ]
    })
  }

  return { annotations, saveAnnotation, deleteAnnotation, upsertUnderstand }
}
