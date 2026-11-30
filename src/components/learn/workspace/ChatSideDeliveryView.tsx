/**
 * 副栏里的交付内容：把交付项原本要开的那个页签**只读地**展示出来。
 *
 * 它不是页签：不挂到 tab 栏、不进 keepalive，换一份交付直接整块重挂。
 * 节点文档走 DocPane 同一套正文渲染（DocBody），试卷副本走 ExamCopyView，
 * 工作区/本地文件走一个轻量只读文件预览，避免把编辑器实例带进副栏。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Loader2, PanelRightClose, TriangleAlert as FileWarning } from 'lucide-react'
import type { ChipPayload } from '../../../lib/chipSyntax'
import type { LearnStore, LearnTab, TabRef } from '../../../learn/types'
import type { KnowledgeNode } from '../../../learn/types'
import type { DocSource } from '../../learn/NodeNote'
import { tabRefFromChip } from '../../../learn/chipRef'
import { paneOf, examCopyOf, conceptKeysOf } from './panes'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { wsRelOfTab } from '../../../learn/workspace'
import { userAbsPath } from '../../../lib/storage'
import { fileNameOf, isMediaFile } from '../../../learn/tabs'
import { readLocalFile, readLocalMediaFile } from '../../../lib/localFiles'
import { renderNote, renderNoteGfm } from '../../../lib/markdown'
import MarkdownView from '../../MarkdownView'
import { DocBody } from '../../learn/note/DocBody'
import ExamCopyView from '../../learn/ExamCopyView'
import SuperDocView from '../../learn/SuperDocView'
import { SideWebPreview } from './SideWebPreview'
import { t } from '../../../i18n'

function payloadTitle(p: ChipPayload): string {
  return (
    p.title ||
    p.name ||
    (p.path ? fileNameOf(p.path) : '') ||
    p.url ||
    t('交付内容')
  )
}

function SideHeader({
  title,
  onClose,
  onOpenTab,
}: {
  title: string
  onClose: () => void
  onOpenTab?: () => void
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line/70 bg-paper px-3 py-2">
      <button
        type="button"
        onClick={onClose}
        title={t('收起副栏')}
        aria-label={t('收起副栏')}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/50 hover:text-ink"
      >
        <PanelRightClose size={14} />
      </button>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-ink-strong" title={title}>
          {title}
        </div>
      </div>
      {onOpenTab && (
        <button
          type="button"
          onClick={onOpenTab}
          title={t('在标签页打开')}
          aria-label={t('在标签页打开')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/50 hover:text-ink"
        >
          <ExternalLink size={14} />
        </button>
      )}
    </div>
  )
}

function SideMessage({ text }: { text: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[12.5px] text-ink-faint">
      <FileWarning size={20} className="text-ink-faint/80" />
      <span>{text}</span>
    </div>
  )
}

/** 工作区 / 本地文件的只读预览：文本按后缀决定 markdown 或源码；图片直接读 data URL。 */
function SideFilePreview({ path }: { path: string }) {
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [media, setMedia] = useState<{ mime: string; dataUrl: string } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    void (async () => {
      if (isMediaFile(path)) {
        const r = await readLocalMediaFile(path)
        if (!alive) return
        if (r.ok && r.dataUrl) setMedia({ mime: r.mime ?? 'image/png', dataUrl: r.dataUrl })
        else setError(r.error || t('读不到这个文件'))
        setLoading(false)
        return
      }
      const r = await readLocalFile(path)
      if (!alive) return
      if (r.ok) setText(r.content)
      else setError(r.error || t('读不到这个文件'))
      setLoading(false)
    })()
    return () => {
      alive = false
    }
  }, [path])

  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-[12px] text-ink-faint">
        <Loader2 size={14} className="animate-spin" />
        {t('正在读取…')}
      </div>
    )
  }
  if (error) return <SideMessage text={error} />

  if (media) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-paper-deep/30 p-3">
        <img src={media.dataUrl} alt="" className="max-h-full max-w-full object-contain" />
      </div>
    )
  }

  const ext = (path.split('.').pop() ?? '').toLowerCase()
  if (ext === 'md' || ext === 'markdown') {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-auto px-5 py-4">
        <MarkdownView html={renderNoteGfm(text)} className="moji-agent-md" />
      </div>
    )
  }
  return (
    <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-4 py-3 font-mono text-[12px] leading-5 text-ink-soft">
      {text}
    </pre>
  )
}

/**
 * 交付 payload → 副栏正文。
 * 解析成 TabRef 之后按 ref.kind 分流；解析不到就明确说打不开，不悄悄退回页签。
 */
export function ChatSideDeliveryView({
  payload,
  store,
  onClose,
  onToast,
  onOpenTab,
}: {
  payload: ChipPayload
  store: LearnStore
  onClose: () => void
  onToast: (msg: string) => void
  onOpenTab?: (ref: TabRef) => void
}) {
  const title = payloadTitle(payload)
  const ref = useMemo(() => tabRefFromChip(store, payload), [store, payload])

  const body = useMemo(() => {
    if (!ref) return <SideMessage text={t('这份交付已经定位不到了，可能已被删除或改名')} />

    if (ref.kind === 'teach' || ref.kind === 'note') {
      // paneOf 只读 tab.id 与 tab.ref；副栏不参与页签身份，给一个稳定假 id 即可
      const tab = { id: 'chat-side:' + ref.kind + ':' + ref.nodeId, ref } as unknown as LearnTab
      const pane = paneOf(store, tab)
      if (!pane) return <SideMessage text={t('这份文档已经不在了')} />
      const html = renderNote(pane.source.content)
      return (
        <ChatSideDoc
          key={tab.id + ':' + html.length}
          tabId={tab.id}
          node={pane.node}
          source={pane.source}
          html={html}
          store={store}
        />
      )
    }

    if (ref.kind === 'exam') {
      const tab = { id: 'chat-side:exam:' + ref.nodeId, ref } as unknown as LearnTab
      const copy = examCopyOf(store, tab)
      if (!copy.exam || !copy.attempt) return <SideMessage text={t('这份试卷或这次作答已经不在了')} />
      return (
        <div className="min-h-0 flex-1 overflow-auto">
          <ExamCopyView exam={copy.exam} attempt={copy.attempt} />
        </div>
      )
    }

    if (ref.kind === 'super') {
      const rec = getNodeOfKind(store, ref.nodeId, 'superdoc')
      if (!rec) return <SideMessage text={t('这份超级文档已经不在了')} />
      return (
        <div className="min-h-0 flex-1 overflow-hidden">
          <SuperDocView
            html={rec.data.html}
            onMethodCall={async () => undefined}
            onSuperLink={() => undefined}
          />
        </div>
      )
    }

    if (ref.kind === 'local') {
      return <SideFilePreview path={ref.path} />
    }
    if (ref.kind === 'ws') {
      const rel = wsRelOfTab(store, ref)
      const abs = rel ? userAbsPath(rel) : null
      if (!abs) return <SideMessage text={t('这个工作区文件当前无法读取')} />
      return <SideFilePreview path={abs} />
    }

    if (ref.kind === 'web' && ref.url) {
      return <SideWebPreview url={ref.url} title={title} />
    }

    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-[12.5px] text-ink-faint">
        <FileWarning size={20} />
        <span>{t('这类交付暂不支持在副栏里预览')}</span>
        <button
          type="button"
          onClick={() => {
            onToast(t('请从左侧对话继续操作'))
            onClose()
          }}
          className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-soft transition hover:bg-line/40 hover:text-ink"
        >
          {t('关闭副栏')}
        </button>
      </div>
    )
  }, [ref, store, title, onToast, onClose])

  return (
    <div data-chat-side-delivery className="flex h-full min-h-0 flex-col">
      <SideHeader
        title={title}
        onClose={onClose}
        onOpenTab={onOpenTab && ref ? () => onOpenTab(ref) : undefined}
      />
      {body}
    </div>
  )
}

/** 节点文档只读正文：复用 DocBody 的排版与 chip/公式渲染，但不接注解/编辑动作。 */
function ChatSideDoc({
  tabId,
  node,
  source,
  html,
  store,
}: {
  tabId: string
  node: KnowledgeNode
  source: DocSource
  html: string
  store: LearnStore
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const known = useMemo(() => conceptKeysOf(store, node), [store, node])
  return (
    <DocBody
      key={tabId}
      scrollRef={scrollRef}
      bodyRef={bodyRef}
      docScale={1}
      pending={false}
      kind={source.kind}
      nodeId={node.id}
      content={source.content}
      html={html}
      annotations={[]}
      annotationActions={{}}
      knownConceptKeys={known}
    />
  )
}
