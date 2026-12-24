/**
 * In-bubble deliverable preview.
 *
 * A delivery row no longer jumps straight to a tab: clicking it expands the content browser
 * inside the current message bubble. The top-right button hands the same payload to the
 * regular top-bar tab opener (content browser first, external link as last resort).
 *
 * The viewer itself is chosen by the same content-browser rule as normal tab opening: the
 * payload resolves through tabRefFromChip / tabRefForPath into a tab identity (teach / super /
 * classroom / local / web), and this component mounts the matching viewer.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, FolderOpen, Loader2, Play } from 'lucide-react'
import type { WebviewTag } from 'electron'
import type { ChipPayload } from '../../../lib/chipSyntax'
import type { AnnotationAnchor, AnnotationPatch, AnnotationStyle, LearnStore, TabRef } from '../../../learn/types'
import { docOf } from '../../../learn/types'
import { annotationDomKey } from '../../../learn/annotationModel'
import { updateLiveLearnStore, useLiveLearnStore } from '../../../learn/store/live'
import { fileChipUserRel, tabRefFromChip } from '../../../learn/chipRef'
import { addAnnotation, nodeById, removeAnnotation, updateAnnotation } from '../../../learn/v4/view'
import { examRecordOf, toExam } from '../../../learn/v4/examOps'
import { getNode } from '../../../learn/v4/selectors'
import type { NodeRecord } from '../../../learn/v4/types'
import { nodeFilePath } from '../../../learn/v4/paths'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { revealLocalFile, revealPath, revealUserPath, userPath } from '../../../lib/storage'
import { startExam } from '../../../lib/examStart'
import { t, useLocale } from '../../../i18n'
import NodeNote from '../../learn/NodeNote'
import LocalDoc from '../../learn/LocalDoc'
import { ClassroomTabView, SuperdocTabView } from '../../learn/workspace/MediaFileViews'
import { ExamPaperPreview } from '../../exam/ExamPaperPreview'
import { centerPreviewInList } from './useDeliveryPreviewViewport'

const noop = () => {}
const noSuperMethod = async () => null

function FallbackPane({ text }: { text: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-[12px] leading-relaxed text-ink-faint">
      {text}
    </div>
  )
}

/** Allow target=_blank links inside the preview guest to reach the popup channel. */
const ALLOW_POPUPS = 'true' as unknown as boolean

/**
 * In-bubble web preview: a standalone Electron <webview> using the built-in browser
 * profile (persist:web). It intentionally skips the full tab layer's plugins, marks,
 * history writes and snapshot hooks — this is only a look at the cited source.
 */
function WebPreview({ url, title }: { url: string; title?: string }) {
  useLocale()
  const wvRef = useRef<WebviewTag | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const wv = wvRef.current
    if (!wv) return
    const onStart = () => {
      setError(null)
      setLoading(true)
    }
    const onStop = () => setLoading(false)
    const onFail = (event: Event) => {
      const detail = event as unknown as {
        errorCode?: number
        errorDescription?: string
        isMainFrame?: boolean
      }
      if (detail.errorCode === -3 || detail.isMainFrame === false) return
      setLoading(false)
      setError(detail.errorDescription || t('无法打开这个地址'))
    }
    wv.addEventListener('did-start-loading', onStart)
    wv.addEventListener('did-stop-loading', onStop)
    wv.addEventListener('did-fail-load', onFail)
    return () => {
      wv.removeEventListener('did-start-loading', onStart)
      wv.removeEventListener('did-stop-loading', onStop)
      wv.removeEventListener('did-fail-load', onFail)
    }
  }, [url])

  return (
    <div className="relative min-h-0 min-w-0 flex-1 bg-white" data-delivery-webview="1">
      <webview
        ref={(el) => {
          wvRef.current = (el as WebviewTag | null) ?? null
        }}
        src={url}
        partition="persist:web"
        allowpopups={ALLOW_POPUPS}
        aria-label={title}
        style={{ display: 'flex', width: '100%', height: '100%' }}
      />
      {loading && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-card/60">
          <Loader2 size={16} className="animate-spin text-ink-faint" aria-hidden="true" />
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-card/95 px-6">
          <p className="max-w-[80%] break-all text-center text-[12px] leading-relaxed text-ink-soft">
            {error}
          </p>
          <button
            type="button"
            onClick={() => {
              const wv = wvRef.current as unknown as { reload?: () => void } | null
              try {
                wv?.reload?.()
              } catch {
                // Detached guest: nothing to reload.
              }
            }}
            className="rounded-md border border-line px-3 py-1 text-[12px] text-ink transition hover:bg-line/50"
          >
            {t('重试')}
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Teaching document preview. Selection-menu actions (understand / note / mark) mutate the live
 * learn store through the same pure annotation transforms as the main document pane, so marks
 * and glosses created in a bubble preview persist and immediately show inside the preview.
 */
function TeachingPreview({
  store,
  nodeId,
  annotScope,
}: {
  store: LearnStore
  nodeId: string
  annotScope: string
}) {
  const node = nodeById(store, nodeId)
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (noticeTimer.current != null) window.clearTimeout(noticeTimer.current)
    },
    [],
  )

  const onWarn = useCallback((message: string) => {
    setNotice(message)
    if (noticeTimer.current != null) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => {
      noticeTimer.current = null
      setNotice(null)
    }, 2400)
  }, [])

  const onSaveAnnotation = useCallback(
    (
      term: string,
      body: string,
      style?: AnnotationStyle,
      occurrence?: number,
      anchor?: AnnotationAnchor,
      existingId?: string,
    ) => {
      updateLiveLearnStore((current) => {
        const latest = nodeById(current, nodeId)
        if (!latest) return current
        const existing = existingId
          ? (latest.annotations ?? []).find((a) => annotationDomKey(a) === existingId)
          : undefined
        if (existing) {
          return updateAnnotation(current, nodeId, annotationDomKey(existing), {
            body,
            style: style ?? null,
          })
        }
        return addAnnotation(current, nodeId, {
          term,
          body,
          kind: 'note',
          anchor: anchor ?? { type: 'term', term, occurrence: occurrence ?? 0 },
          ...(style ? { style } : {}),
        })
      })
    },
    [nodeId],
  )

  const onDeleteAnnotation = useCallback(
    (id: string) => {
      updateLiveLearnStore((current) => removeAnnotation(current, nodeId, id))
    },
    [nodeId],
  )

  const onUpdateAnnotation = useCallback(
    (id: string, patch: AnnotationPatch) => {
      updateLiveLearnStore((current) => updateAnnotation(current, nodeId, id, patch))
    },
    [nodeId],
  )

  if (!node) return <FallbackPane text={t('这份教学文档已经不在了。')} />
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <NodeNote
        key={'teach:' + nodeId}
        node={node}
        doc={{ kind: 'teaching', content: docOf(node, 'teaching') }}
        active
        annotScope={annotScope}
        onSaveAnnotation={onSaveAnnotation}
        onDeleteAnnotation={onDeleteAnnotation}
        onUpdateAnnotation={onUpdateAnnotation}
        onWarn={onWarn}
      />
      {notice && (
        <div
          data-delivery-preview-notice="1"
          className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-md bg-ink-strong/90 px-3 py-1.5 text-[11.5px] text-paper shadow-md"
        >
          {notice}
        </div>
      )}
    </div>
  )
}

function PreviewBody({
  store,
  ref,
  payloadKey,
  title,
}: {
  store: LearnStore
  ref: TabRef | null
  payloadKey: string
  title: string
}) {
  if (!ref) {
    return <FallbackPane text={t('这份内容暂时无法内嵌预览，可点击右上角在标签页打开。')} />
  }
  switch (ref.kind) {
    case 'teach':
      return (
        <TeachingPreview
          key={'teach:' + ref.nodeId}
          store={store}
          nodeId={ref.nodeId}
          annotScope={`delivery-preview:${payloadKey}`}
        />
      )
    case 'local':
      return (
        <LocalDoc
          key={'local:' + ref.path}
          path={ref.path}
          view="preview"
          scale={1}
          onDraft={noop}
          saving={false}
          onMissing={noop}
          annotScope={`delivery-preview:${payloadKey}`}
          {...(ref.fileNodeId ? { fileNodeId: ref.fileNodeId } : {})}
        />
      )
    case 'super':
      return (
        <SuperdocTabView
          key={'super:' + ref.nodeId}
          store={store}
          nodeId={ref.nodeId}
          onMethodCall={noSuperMethod}
          onSuperLink={noop}
        />
      )
    case 'classroom':
      return (
        <ClassroomTabView
          key={'classroom:' + ref.nodeId}
          store={store}
          nodeId={ref.nodeId}
          active
        />
      )
    case 'exam': {
      const rec = examRecordOf(store, ref.nodeId)
      const exam = rec ? toExam(store, rec) : null
      return (
        <ExamPaperPreview
          key={'exam:' + ref.nodeId}
          exam={exam}
          showStart={false}
          openBook={exam?.kind === 'openbook'}
        />
      )
    }
    case 'web':
      return <WebPreview key={'web:' + ref.url} url={ref.url} title={title} />
    default:
      return <FallbackPane text={t('这份内容暂时无法内嵌预览，可点击右上角在标签页打开。')} />
  }
}

/** Whether this path already names a file on disk (Windows drive / UNC / POSIX root). */
function isAbsoluteDiskPath(p: string): boolean {
  const s = p.replace(/\\/g, '/')
  return /^[a-zA-Z]:\//.test(s) || s.startsWith('//') || s.startsWith('/')
}

/**
 * The file behind this preview, as an absolute path or a root-relative one ('users/{uid}/…').
 *
 * Rule: every previewable target that has a file gets one — the artifact itself when the node points
 * at a real file (a superdoc `.sdoc.html`, a classroom `.lesson.xml`, a file-based `.exam.xml`), and
 * otherwise the node record that stores its content (notes, inline exam papers). Two exceptions:
 * - a teaching document is read in-app and its record is an internal JSON the reader never opens;
 * - a web source has no file at all.
 */
function revealTargetOf(store: LearnStore | null, ref: TabRef | null): string | null {
  if (!store || !ref) return null
  switch (ref.kind) {
    case 'local':
      return ref.path
    case 'web':
    case 'teach':
      return null
    default: {
      // Tabs that carry no node (sponsors and friends) have no file behind them.
      if (!('nodeId' in ref)) return null
      const node = getNode(store, ref.nodeId)
      if (!node) return null
      if (node.kind === 'file') {
        const artifact = localPathOfFileNode(store, node as NodeRecord<'file'>)
        if (artifact) return artifact
      }
      // Inline content (a note, a paper with its questions inside the record): the record itself is
      // the file that holds what the preview shows.
      return userPath(nodeFilePath(node.goalId, node.id))
    }
  }
}

/** Small actions in the preview head: same look as the tab button, neutral until hovered. */
const HEAD_BUTTON =
  'inline-flex shrink-0 items-center gap-1 rounded-md border border-line/70 bg-card px-2 py-1 text-[11px] font-medium text-ink-soft transition hover:border-seal/50 hover:text-seal disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:border-line/70 disabled:hover:text-ink-soft'

export function DeliveryPreview({
  payload,
  title,
  onOpenInTab,
}: {
  payload: ChipPayload
  title: string
  onOpenInTab: () => void
}) {
  useLocale()
  const store = useLiveLearnStore()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | null>(null)
  const payloadKey = payload.type === 'local' ? payload.path ?? '' : payload.type === 'web' ? payload.url ?? '' : JSON.stringify(payload)
  const webUrl = payload.type === 'web' && payload.url ? payload.url : null
  const ref = useMemo<TabRef | null>(() => {
    // Web sources do not depend on the learn store; keep the preview usable even before it loads.
    if (webUrl) return { kind: 'web', url: webUrl, key: webUrl }
    return store ? tabRefFromChip(store, payload) : null
  }, [store, payload, webUrl])
  let body: ReactNode
  if (webUrl) body = <WebPreview key={'web:' + webUrl} url={webUrl} title={title} />
  else if (!store) body = <FallbackPane text={t('数据还没有准备好，可点击右上角在标签页打开。')} />
  else body = <PreviewBody store={store} ref={ref} payloadKey={payloadKey} title={title} />

  useEffect(
    () => () => {
      if (noticeTimer.current != null) window.clearTimeout(noticeTimer.current)
    },
    [],
  )

  const showNotice = useCallback((text: string) => {
    setNotice(text)
    if (noticeTimer.current != null) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => {
      noticeTimer.current = null
      setNotice(null)
    }, 2400)
  }, [])

  /*
   * What the head bar can act on: any previewable target that has a file on disk, except a teaching
   * document (read in-app, see revealTargetOf).
   */
  const revealTarget = revealTargetOf(store, ref)
  const examNodeId = ref?.kind === 'exam' ? ref.nodeId : null
  const examEmpty = useMemo(() => {
    if (!store || !examNodeId) return false
    const rec = examRecordOf(store, examNodeId)
    const exam = rec ? toExam(store, rec) : null
    return !exam || exam.questions.length === 0
  }, [store, examNodeId])

  const reveal = async () => {
    const raw = revealTarget?.trim()
    if (!raw) return
    const p = raw.replace(/\\/g, '/')
    let ok = false
    if (isAbsoluteDiskPath(p)) ok = await revealLocalFile(p)
    else if (p.startsWith('users/')) ok = await revealPath(p)
    else {
      const rel = store ? fileChipUserRel(store, p, payload.goalId) : null
      ok = rel ? await revealUserPath(rel) : await revealUserPath(p)
    }
    if (!ok) showNotice(t('未能在资源管理器中定位这个文件'))
  }

  const startTheExam = () => {
    if (!examNodeId) return
    const result = startExam(examNodeId)
    if (result === 'busy') showNotice(t('有一场考试正在进行，先把它考完或放弃'))
    else if (result === 'unavailable') showNotice(t('这里无法直接开考，请在标签页打开'))
  }

  return (
    <div
      ref={rootRef}
      data-delivery-preview={ref?.kind ?? 'unsupported'}
      data-delivery-preview-path={payloadKey}
      className="delivery-preview relative flex min-w-0 flex-col overflow-hidden rounded-lg border border-line/70 bg-card"
    >
      <div
        data-delivery-preview-head="1"
        onClick={(e) => {
          // Buttons keep their own action; the rest of the bar is one large "center" hit area.
          if ((e.target as HTMLElement).closest('button')) return
          centerPreviewInList(rootRef.current)
        }}
        title={t('单击标题栏居中')}
        className="delivery-preview-head flex shrink-0 cursor-pointer items-center gap-2 border-b border-line/60 bg-paper/60 px-3 py-1.5"
      >
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink-soft" title={title}>
          {title}
        </span>
        {revealTarget && (
          <button
            type="button"
            data-delivery-reveal="1"
            onClick={() => void reveal()}
            title={t('在资源管理器中打开')}
            aria-label={t('在资源管理器中打开')}
            className={HEAD_BUTTON}
          >
            <FolderOpen size={12} aria-hidden="true" />
            <span>{t('在资源管理器中打开')}</span>
          </button>
        )}
        {examNodeId && (
          <button
            type="button"
            data-delivery-start-exam="1"
            disabled={examEmpty}
            onClick={startTheExam}
            title={examEmpty ? t('这份试卷还没有题目') : t('开始考试')}
            aria-label={t('开始考试')}
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-seal px-2 py-1 text-[11px] font-semibold text-paper transition hover:bg-seal-deep disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Play size={11} fill="currentColor" aria-hidden="true" />
            <span>{t('开始考试')}</span>
          </button>
        )}
        <button
          type="button"
          data-delivery-open-in-tab="1"
          onClick={onOpenInTab}
          title={t('在标签页打开')}
          aria-label={t('在标签页打开')}
          className={HEAD_BUTTON}
        >
          <ExternalLink size={12} aria-hidden="true" />
          <span>{t('在标签页打开')}</span>
        </button>
      </div>
      <div className="delivery-preview-body flex min-h-0 min-w-0 flex-none flex-col bg-card">{body}</div>
      {notice && (
        <div
          data-delivery-preview-head-notice="1"
          className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-md bg-ink-strong/90 px-3 py-1.5 text-[11.5px] text-paper"
        >
          {notice}
        </div>
      )}
    </div>
  )
}