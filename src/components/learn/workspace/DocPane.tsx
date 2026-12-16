/*
 * This file owns **one resident body** (the memoized single-slot document view, including scroll
 * position).
 *
 * Why resident: on tab switch the expensive part is **rebuilding the DOM** — shoving the
 * thousands of markdown-produced elements back into the page, re-running the four hydrations,
 * re-measuring the forced layout bits (parsing itself is cached, switching back is 0.00ms; see
 * tests/markdownPerf.test.ts). Keep the DOM and only 'switch visibility'.
 *
 * Hidden uses the hidden attribute (display:none): it does not participate in style recalc, layout
 * or paint, so keeping it costs almost nothing per frame. The adjacent 'actions against the current
 * document' also go through the visible pane: find, scroll locate, ui.dom, export capture — see
 * visibleDocBody in lib/docDom.
 */

import { memo, useEffect, type ComponentProps } from 'react'
import type { GoalKnowledgeItem, KnowledgeNode } from '../../../learn/types'
import type { OutlineHandle } from '../../../lib/outline'
import { touchRecent } from '../../../learn/resident'
import NodeNote from '../NodeNote'
import type { DocSource } from '../NodeNote'
import { useLocale } from '../../../i18n'

export interface DocPaneProps {
  tabId: string
  /** Is it in view. Note: not equal to 'current tab' — under source view the current tab does not show the preview either. */
  active: boolean
  node: KnowledgeNode
  source: DocSource
  pending: boolean
  /** Whether the current Agent is running. */
  agentRunning?: boolean
  /** Trigger study-doc generation. The node param exists so the upper layer can pass an **identity-stable** callback (see LearnWorkspace). */
  onGenerateDoc?: (node: KnowledgeNode) => void
  /** Manually write the study doc (enter source editing or fill the initial title). */
  onManualWrite?: () => void
  knownConceptKeys?: Set<string>
  /** Goal-level knowledge base (shared across the whole goal and referenced throughout). */
  goalKnowledge?: GoalKnowledgeItem[]
  /** Outline handle slot (see OutlineHandle in lib/outline): the floating outline button reads the current doc's outline through it. */
  outlineSlot: { current: OutlineHandle | null }
  /** Where it last read / reported to (see lib/docScroll); **excluded** from comparison: it only affects restore. */
  scrollTop?: number
  onScrollTop?: (top: number) => void
  /** Callbacks already bound to this pane's tab node (the parent builds them per node). */
  note: Omit<
    ComponentProps<typeof NodeNote>,
    'node' | 'doc' | 'pending' | 'knownConceptKeys' | 'active' | 'onManualWrite'
  >
}

/**
 * Whether hidden panes re-render with the store.
 *
 * React does not know display:none: without freezing, every store change in the study area
 * (message sent, agent writing character by character, annotation saved, clock tick) would
 * re-render all N bodies together — that trades 'switch card' for 'always card', worse than the
 * original. So:
 * - the visible pane **always** re-renders (pending hint, annotations, link appearance may just
 *   have changed);
 * - hidden panes re-render only on 'the tab pane changed' or 'the body actually changed'. Action
 *   callback identity is excluded: they are closures rebuilt by the parent each render, and they
 *   always read latest data via getLatest() (see useLearnStore); freezing an old closure does not
 *   read stale data.
 */
function samePane(prev: DocPaneProps, next: DocPaneProps): boolean {
  if (prev.active !== next.active || prev.tabId !== next.tabId) return false
  if (next.active) return false
  return (
    prev.source.content === next.source.content &&
    prev.node === next.node &&
    prev.goalKnowledge === next.goalKnowledge
  )
}

export const DocPane = memo(function DocPane({
  tabId,
  active,
  node,
  source,
  pending,
  agentRunning,
  onGenerateDoc,
  onManualWrite,
  knownConceptKeys,
  goalKnowledge,
  outlineSlot,
  scrollTop,
  onScrollTop,
  note,
}: DocPaneProps) {
  // memo (samePane) blocks unrelated re-renders: the UI language change must be subscribed to separately to follow.
  useLocale()
  // Register 'this pane is in use': resident slots are arranged by it (see learn/resident).
  // It goes in an effect because it is external state, not a render result; it is only recorded when actually shown.
  useEffect(() => {
    if (active) {
      touchRecent(tabId)
    }
  }, [active, tabId])

  return (
    /*
          Hidden does not use display:none but content-visibility:hidden:
          both skip the current paint, but the latter keeps the already laid-out layout/style state, so
          switching back does not re-layout the whole study doc from scratch (the trace showed this
          re-layout at 1.84s). Hidden panes still occupy an absolute layer, pointer-events off, and do
          not change the visible pane in the flex.
        */
    <div
      data-doc-pane={active ? 'active' : 'idle'}
      className={
        active
          ? 'print-flat relative flex min-h-0 flex-1 flex-col moji-tab-transition'
          : 'doc-pane-idle pointer-events-none absolute inset-0'
      }
    >
      <NodeNote
        // Key binds 'node + document': either change unmounts and remounts, so annotation windows, selection menus and other
        // overlay state clear naturally — after switching to another document, the old selection is no longer in view.
        key={tabId + ':' + source.kind + ':' + (source.note ?? '')}
        active={active}
        annotScope={tabId}
        node={node}
        doc={source}
        pending={pending}
        agentRunning={agentRunning}
        onGenerateDoc={onGenerateDoc}
        onManualWrite={onManualWrite}
        knownConceptKeys={knownConceptKeys}
        goalKnowledge={goalKnowledge}
        outlineSlot={outlineSlot}
        scrollTop={scrollTop}
        onScrollTop={onScrollTop}
        {...note}
      />
    </div>
  )
}, samePane)
