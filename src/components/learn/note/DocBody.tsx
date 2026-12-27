/**
 * This file owns the body block: scroll container, the body itself (HTML rendered by MarkdownView),
 * and the two placeholders when the body has not arrived / the note is empty.
 *
 * It touches no state: font-size coefficient, body HTML, and annotations all come from the upper
 * layer (see NodeNote). The selection menu floats over the body, but its placement and open/close
 * are not here — it hangs on the overlay layer **outside the body's mask layer**: it is fixed +
 * viewport coords, so its position is unaffected by DOM hierarchy; keeping it inside would fade it
 * with the two-end gradient mask (it often appears right against the body's top edge).
 */
import { memo, useMemo, type ReactNode, type RefObject } from 'react'
import { BookOpen, PenLine, Sparkles } from 'lucide-react'
import MarkdownView from '../../MarkdownView'
import { TyporaLiveEditor } from './TyporaLiveEditor'
import { LearnConceptIndex } from './LearnConceptIndex'
import WaveBars from '../../WaveBars'
import type { Annotation, DocKind, DocNotepadItem } from '../../../learn/types'
import { annotationAnchorKey, annotationAnchorOf, annotationDomKey } from '../../../learn/annotationModel'
import { DocNotepadLayer, type NotepadPatch } from './DocNotepad'
import { serializeStyle } from '../../../lib/annotationStyle'
import type { LocalImageResolver } from '../../../lib/docImages'
import { copySelectionAsMarkdown } from '../../../lib/copySource'
import { fadeMask, useScrollEdges } from '../../../lib/scrollFade'
import { learnLinksInMarkdown } from '../../../lib/nodeLink'
import ZenResizeHandles from '../workspace/ZenResizeHandles'
import { t } from '../../../i18n'

interface Props {
  /** Optional document chrome rendered at the top of the scroll content; it scrolls away with the body. */
  header?: ReactNode
  /** Body scroll container: scroll restore and reporting, and title locate all point to it. */
  scrollRef: RefObject<HTMLDivElement | null>
  /** Body root node: selection, annotation, and quote highlight all measure on it. */
  bodyRef: RefObject<HTMLDivElement | null>
  /** This document is still waiting on the Agent: when empty, show the waiting animation instead of a blank page. */
  pending: boolean
  /** Whether the current Agent is running. */
  agentRunning?: boolean
  /** Trigger study-doc generation. */
  onGenerateDoc?: () => void
  /** Manually write the study doc (enter source editing and fill the initial title). */
  onManualWrite?: () => void
  /** Which document kind is being viewed: an empty note and an empty body say different things. */
  kind: DocKind
  /** Whether this body is in view right now; hidden tabs do not rush the study doc into the DOM. */
  active?: boolean
  nodeId?: string
  content: string
  /** HTML produced by renderNote. */
  html: string
  /** 'Understand' / 'annotate': after render, wrap terms in a dashed style on the DOM. */
  annotations: Annotation[]
  /** Normalized key set of nodes already existing in the current goal. */
  knownConceptKeys?: Set<string>
  /** In-place image resolver (see lib/docImages): relative-path images beside the document directory show through it; injected by the upper layer per document. */
  resolveLocalImage?: LocalImageResolver
  /** Things floating over this body layer (selection menu): placement and open/close are managed above; here only inserted back in place. */
  overlay?: ReactNode
  /** Clicking the concept index below the body: reuse the same jump/create entry as body learn links. */
  onLearnConcept?: (term: string, hint?: string, at?: string) => void
  onEditContent?: (next: string) => void
  notepads?: DocNotepadItem[]
  onUpdateNotepad?: (id: string, content: string) => void
  onDeleteNotepad?: (id: string) => void
  onMoveNotepad?: (id: string, targetBlockIndex: number) => void
  /** The trio patch for shape / floating side / width (see NotepadPatch in note/DocNotepad). */
  onPatchNotepad?: (id: string, patch: NotepadPatch) => void
}

function sameConceptKeys(a?: Set<string>, b?: Set<string>): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.size !== b.size) return false
  for (const k of a) {
    if (!b.has(k)) return false
  }
  return true
}

function sameAnnotations(a?: Annotation[], b?: Annotation[]): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      annotationDomKey(x) !== annotationDomKey(y) ||
      annotationAnchorKey(annotationAnchorOf(x)) !== annotationAnchorKey(annotationAnchorOf(y)) ||
      x.term !== y.term ||
      x.body !== y.body ||
      x.kind !== y.kind ||
      serializeStyle(x.style) !== serializeStyle(y.style) ||
      (x.thread?.length ?? 0) !== (y.thread?.length ?? 0)
    ) {
      return false
    }
  }
  return true
}

function areDocBodyPropsEqual(prev: Props, next: Props): boolean {
  if (prev.html !== next.html) return false
  if (prev.content !== next.content) return false
  if (prev.pending !== next.pending) return false
  if (prev.agentRunning !== next.agentRunning) return false
  if (prev.onGenerateDoc !== next.onGenerateDoc) return false
  if (prev.onManualWrite !== next.onManualWrite) return false
  if (prev.kind !== next.kind) return false
  if (prev.active !== next.active) return false
  if (prev.nodeId !== next.nodeId) return false
  if (prev.overlay !== next.overlay) return false
  if (prev.onLearnConcept !== next.onLearnConcept) return false
  if (prev.resolveLocalImage !== next.resolveLocalImage) return false
  if (prev.scrollRef !== next.scrollRef || prev.bodyRef !== next.bodyRef) return false
  if (prev.header !== next.header) return false
  if (!sameAnnotations(prev.annotations, next.annotations)) return false
  if (!sameConceptKeys(prev.knownConceptKeys, next.knownConceptKeys)) return false
  if (prev.notepads !== next.notepads) return false
  return true
}

export const DocBody = memo(function DocBody({
  header,
  scrollRef,
  bodyRef,
  pending,
  agentRunning,
  onGenerateDoc,
  onManualWrite,
  kind,
  active = true,
  nodeId,
  content,
  html,
  annotations,
  knownConceptKeys,
  resolveLocalImage,
  overlay,
  onLearnConcept,
  onEditContent,
  notepads,
  onUpdateNotepad,
  onDeleteNotepad,
  onMoveNotepad,
  onPatchNotepad,
}: Props) {
  /* Two-end fade: remove that end when scrolled to the edge (criterion and cost in lib/scrollFade). */
  const scrollEdges = useScrollEdges(scrollRef)
  const mask = fadeMask(scrollEdges)
  const learnEntries = useMemo(
    () => (onLearnConcept ? learnLinksInMarkdown(content) : []),
    [content, onLearnConcept],
  )

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/*
        The two-end fade mask hangs on this layer, not the scroll container itself: when both sit
        on the same layer, the scroll compositing layer and mask layer nest together, and there is
        prior precedent of a one-pixel seam flickering out; hanging them separately removes that concern.
        No color block is drawn (old approach), because the body behind may be a wallpaper: the mask
        only moves alpha, and scrolled-out content fades into 'the layer already behind it',
        independent of the base color.
      */}
      <div className="flex min-h-0 flex-1 flex-col" style={{ maskImage: mask, WebkitMaskImage: mask }}>
        <div ref={scrollRef} className="doc-reader-scroll min-h-0 flex-1 overflow-y-auto overflow-x-auto">
          {/* More left padding: the title locate bar sits beside it, so the body (and jump-highlight background) does not press over. */}
          {/* Bottom padding: the body end and concept index both leave the viewport bottom, so they are not cut off by the window edge at scroll bottom. */}
          <div className="doc-measure doc-reader relative flex min-h-full flex-col pt-2.5 pb-20 pl-[32px] pr-[22px]">
            {header}
            <ZenResizeHandles />
            {/* Polished static placeholder while the study doc is not generated yet / is generating. */}
            {kind === 'teaching' && !content.trim() && (
              <EmptyTeachingDoc
                pending={pending || agentRunning}
                onGenerate={onGenerateDoc}
                onManualWrite={onManualWrite}
              />
            )}

            {/* Empty note: explains how it can be filled in, rather than leaving a blank */}
            {!pending && kind === 'note' && !content.trim() && <EmptyNote />}

            {/* --doc-scale is the body's only font-size coefficient; every layout in index.css scales proportionally by it. */}
            {/*
              Copy goes through the source: selecting a segment in preview should put its Markdown
              original on the clipboard (the formula render output, annotation marks, visual line
              breaks must not follow — see lib/copySource); on map failure it lets the default copy proceed.
            */}
            <div
              ref={bodyRef}
              data-openbook-scan=""
              className="note-preview moji-node-note"
              onCopy={(e) => copySelectionAsMarkdown(e, bodyRef.current, content)}
            >
              {kind === 'note' ? (
                <TyporaLiveEditor
                  content={content}
                  onChange={onEditContent}
                  readOnly={!onEditContent}
                />
              ) : (<>
                <MarkdownView
                  html={html}
                  nodeId={nodeId}
                  annotations={annotations}
                  annotationSource={content}
                  knownConceptKeys={knownConceptKeys}
                  active={active}
                  progressive
                  resolveLocalImage={resolveLocalImage}
                />
                {notepads && notepads.length > 0 && onUpdateNotepad && onDeleteNotepad && onMoveNotepad && onPatchNotepad && (
                  <DocNotepadLayer
                    containerRef={bodyRef}
                    notepads={notepads}
                    onUpdateNotepad={onUpdateNotepad}
                    onDeleteNotepad={onDeleteNotepad}
                    onMoveNotepad={onMoveNotepad}
                    onPatchNotepad={onPatchNotepad}
                  />
                )}
              </>)}
            </div>

            {/* Concept index below the body: collects links scattered in the long text in occurrence order; clicks still go through the learn entry */}
            {onLearnConcept && learnEntries.length > 0 && (
              <LearnConceptIndex
                entries={learnEntries}
                knownConceptKeys={knownConceptKeys}
                onOpen={(entry) => onLearnConcept(entry.term, entry.hint || undefined, entry.at || undefined)}
              />
            )}
          </div>
        </div>
      </div>

      {/* Selection menu: hung outside the overlay layer (rationale in the file header); fixed + viewport coordinates, its position is unaffected here */}
      {overlay}
    </div>
  )
}, areDocBodyPropsEqual)

/**
 * Empty note document.
 *
 * Unlike study docs, a note does not 'always get written': it is empty most of the time. When
 * empty it should explain what this one is for and how it gets filled — otherwise the user clicking
 * in sees only white and assumes a load failure.
 */
function EmptyNote() {
  return (
    <div className="moji-in-soft mb-6 rounded-none border border-dashed border-line-strong/70 bg-paper/40 px-4 py-3.5">
      <div className="text-[13px] font-medium text-ink">{t('No notes here yet')}</div>
      <p className="mt-1 text-[11.5px] leading-relaxed text-ink-faint">
        {t('Ask in the conversation on the right to file the key points into my notes, and the tutor will write here; select a term in the document and write an Annotation — it shows attached to the text and does not enter this document.')}
      </p>
    </div>
  )
}

interface EmptyTeachingDocProps {
  pending?: boolean
  onGenerate?: () => void
  onManualWrite?: () => void
}

/**
 * Empty teaching-doc placeholder:
 * structured layout placeholder plus action guidance.
 * Supports auto-planned generation by the Agent from the outline, and manual writing by the user.
 */
function EmptyTeachingDoc({ pending, onGenerate, onManualWrite }: EmptyTeachingDocProps) {
  if (pending) {
    return (
      <div className="moji-in-soft mb-8 flex min-h-0 flex-1 flex-col items-center justify-center py-12 px-6 text-center select-none">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-seal/10 text-seal">
          <BookOpen size={28} className="stroke-[1.75]" />
        </div>
        <div className="flex items-center gap-2 text-[15px] font-semibold text-ink-strong">
          <WaveBars className="text-seal" />
          <span>{t('The AI tutor is writing the lesson material…')}</span>
        </div>
        <p className="mt-2 max-w-md text-[12.5px] leading-relaxed text-ink-faint">
          {t('Writing a systematic lesson for this node from the knowledge graph and authoritative sources; keep asking in the chat on the right while waiting.')}
        </p>
        {/* Polished static layout placeholder (no skeleton shimmer animation) */}
        <div
          className="mt-8 flex w-full max-w-md flex-col gap-3 rounded-xl border border-dashed border-line-strong/30 bg-paper/40 p-5 text-left"
          aria-hidden="true"
        >
          <div className="h-4 w-1/3 rounded bg-line-strong/20" />
          <div className="h-3 w-5/6 rounded bg-line-strong/10" />
          <div className="h-3 w-4/6 rounded bg-line-strong/10" />
          <div className="mt-2 flex flex-col gap-2 rounded-lg border border-line-strong/20 bg-card/50 p-3.5">
            <div className="h-3.5 w-1/4 rounded bg-seal/20" />
            <div className="h-2.5 w-full rounded bg-line-strong/10" />
            <div className="h-2.5 w-4/5 rounded bg-line-strong/10" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="moji-in-soft mb-8 flex min-h-0 flex-1 flex-col items-center justify-center py-12 px-6 text-center select-none">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-seal/10 text-seal">
        <BookOpen size={28} className="stroke-[1.75]" />
      </div>
      <div className="text-[16px] font-semibold text-ink-strong">
        {t('This lesson material is empty')}
      </div>
      <p className="mt-2 max-w-md text-[12.5px] leading-relaxed text-ink-faint">
        {t('This knowledge node has no lesson content. Ask the AI tutor to write it from the knowledge tree and authoritative sources, or write it manually.')}
      </p>

      {/* Action button group: generate teaching doc / write it manually */}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        {onGenerate && (
          <button
            type="button"
            onClick={onGenerate}
            className="flex items-center gap-2 rounded-xl bg-seal px-4 py-2 text-[13px] font-medium text-white shadow-xs transition hover:bg-seal-deep cursor-pointer active:scale-[0.98]"
          >
            <Sparkles size={15} />
            <span>{t('Generate teaching document')}</span>
          </button>
        )}
        {onManualWrite && (
          <button
            type="button"
            onClick={onManualWrite}
            className="flex items-center gap-2 rounded-xl border border-line-strong/60 bg-paper px-4 py-2 text-[13px] font-medium text-ink shadow-xs transition hover:bg-line/40 hover:border-line-strong cursor-pointer active:scale-[0.98]"
          >
            <PenLine size={15} />
            <span>{t('Write lesson material manually')}</span>
          </button>
        )}
      </div>

      {/* Polished static layout placeholder */}
      <div
        className="mt-8 flex w-full max-w-md flex-col gap-3 rounded-xl border border-dashed border-line-strong/30 bg-paper/40 p-5 text-left"
        aria-hidden="true"
      >
        <div className="flex items-center gap-2">
          <div className="h-4 w-1/3 rounded bg-line-strong/25" />
          <div className="h-3.5 w-12 rounded bg-seal/15" />
        </div>
        <div className="h-3 w-5/6 rounded bg-line-strong/15" />
        <div className="h-3 w-4/6 rounded bg-line-strong/10" />
        <div className="mt-2 flex flex-col gap-2 rounded-lg border border-line-strong/20 bg-card/60 p-3.5">
          <div className="flex items-center justify-between">
            <div className="h-3.5 w-1/4 rounded bg-seal/20" />
            <div className="h-2.5 w-10 rounded bg-line-strong/20" />
          </div>
          <div className="h-2.5 w-full rounded bg-line-strong/10" />
          <div className="h-2.5 w-4/5 rounded bg-line-strong/10" />
        </div>
      </div>
    </div>
  )
}
