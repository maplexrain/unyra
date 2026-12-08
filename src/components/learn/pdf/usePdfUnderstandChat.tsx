/**
 * PDF 侧的「了解」追问窗口：状态、落盘与浮层都收在这里，PdfDocView 只负责接线。
 * 与文档侧共用同一个 UnderstandChatPanel；PDF 的释义叫 note，thread 挂在 PdfAnnotation 上。
 */
import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'
import type { AnnotationTurn } from '../../../learn/types'
import type { UnderstandRequest } from '../../../learn/ai/understand'
import UnderstandChatPanel from '../understand/UnderstandChatPanel'
import type { PdfAnnotation } from './pdfAnnotations'

interface Options {
  name: string
  annotations: PdfAnnotation[]
  setAnnotations: Dispatch<SetStateAction<PdfAnnotation[]>>
}

interface ChatState {
  id: string
  term: string
  pageNum: number
  anchor: { x: number; y: number }
  explanation: string
  request: UnderstandRequest
}

export function usePdfUnderstandChat({ name, annotations, setAnnotations }: Options) {
  const [chat, setChat] = useState<ChatState | null>(null)

  /** 打开追问窗口：页签上下文取文件名 + 页码，释义与 thread 都来自这条注解 */
  const openUnderstandChat = useCallback(
    (id: string, term: string, anchor: { x: number; y: number }) => {
      const a = annotations.find((x) => x.id === id)
      if (!a || !a.note.trim()) return
      setChat({
        id,
        term,
        pageNum: a.pageNum,
        anchor,
        explanation: a.note,
        request: {
          term,
          tab: { kind: 'pdf', title: name, detail: `第 ${a.pageNum} 页` },
        },
      })
    },
    [annotations, name],
  )

  /** 回写释义 / 追问记录：只动这一条 PdfAnnotation，落盘由 usePdfFileNode 自动完成 */
  const persistUnderstand = useCallback(
    (id: string, patch: { body?: string; thread?: AnnotationTurn[] }) => {
      setAnnotations((prev) =>
        prev.map((a) =>
          a.id === id
            ? {
                ...a,
                ...(patch.body !== undefined ? { note: patch.body } : {}),
                ...(patch.thread !== undefined ? { thread: patch.thread } : {}),
              }
            : a,
        ),
      )
    },
    [setAnnotations],
  )

  const resetUnderstandChat = useCallback(() => setChat(null), [])

  const layer = chat ? (
    <UnderstandChatPanel
      key={chat.id}
      term={chat.term}
      tabLabel={`${name} · 第 ${chat.pageNum} 页`}
      request={chat.request}
      explanation={chat.explanation}
      initialThread={annotations.find((a) => a.id === chat.id)?.thread ?? []}
      anchor={chat.anchor}
      onPersist={(patch) => persistUnderstand(chat.id, patch)}
      onClose={resetUnderstandChat}
    />
  ) : null

  return { openUnderstandChat, resetUnderstandChat, understandLayer: layer }
}
