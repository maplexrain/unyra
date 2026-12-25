import { memo, useState, useEffect, useRef } from 'react'
import type { DocView, LearnStore, LearnTab, TabRef } from '../../../learn/types'
import { newDraftKey } from '../../../learn/tabs'
import { draftOf } from '../../../learn/drafts'
import { sameEditorText } from '../../../lib/editorText'
import { getNode } from '../../../learn/v4/selectors'
import { nodeDocPath } from '../../../learn/store/assets'
import { createNodeDocImageResolver, type LocalImageResolver } from '../../../lib/docImages'
import { nodeRevealKey } from '../../../lib/docReveal'
import SourceEditor from '../SourceEditor'
import LiveSplitPreview from '../editor/LiveSplitPreview'
import { toggleEditorPreview } from '../editor/previewBus'
import { paneOf, savedContentOfPane } from './panes'
import { SRC_SCROLL_SUFFIX } from './constants'
import { t } from '../../../i18n'

/**
 * The **resident edit layer** (keepalive) for study docs / notes / super docs:
 *
 * After tabs merged (one tab per document; reading and editing are two modes in the page), the
 * editor stays resident under the same rules as FileTabLayer / DocPane: as long as the tab is open
 * in this slot, LiveSplitPreview + SourceEditor stay in the DOM, and switching mode / tab only
 * flips hidden — CodeMirror instance, caret, undo stack, split-pane open/close and ratio all
 * survive; there is no 'rebuild on switch back'.
 *
 * Reading-state residency lives in DocPane (see residentPanes in panes.ts); the two layers
 * together are a complete page.
 */

export interface EditorTabLayerProps {
  groupId: string
  /** The study-doc / note tabs in this slot (the editor recognizes only these two; super docs and classrooms use their own viewers and open source files as local tabs). */
  tabs: LearnTab[]
  /** Id of the tab in edit mode in the current slot (activeTab's view is source, otherwise no value); null = no edit state. */
  activeSourceTabId: string | null
  store: LearnStore
  editorScale: number
  docSaving: boolean
  editDocSource: (tabId: string, text: string) => void
  closeTab: (
    groupId: string,
    tabId: string,
    target: 'self' | 'others' | 'right' | 'all',
    opts?: { confirm?: boolean; skipDirty?: boolean },
  ) => void
  openTab: (ref: TabRef, preferredView?: DocView) => void
  rememberScroll: (key: string, top: number) => void
}

export function EditorTabLayer({
  groupId,
  tabs,
  activeSourceTabId,
  store,
  editorScale,
  docSaving,
  editDocSource,
  closeTab,
  openTab,
  rememberScroll,
}: EditorTabLayerProps) {
  // Cold-tab virtualization: mount at most the 4 editor instances currently in edit mode or edited most recently; other background tabs do not keep a CodeMirror resident.
  const [mountedIds, setMountedIds] = useState<string[]>(() =>
    activeSourceTabId ? [activeSourceTabId] : [],
  )

  /**
   * Recognize only changes to the 'set / order of tab ids', not the tabs array reference.
   *
   * One body edit swaps the store, and GroupBody builds a new tabs array every round; if the effect
   * depended on tabs directly and setMountedIds a new array each round, it would form the
   * 'render → effect → setState → render' self-trigger (React reports Maximum update depth). Here
   * tabs go into a ref, the dep becomes a stable id string; no set when the returned array matches
   * the old one.
   */
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const mountedRef = useRef(mountedIds)
  mountedRef.current = mountedIds
  const tabIdsKey = tabs.map((t) => t.id).join('\n')

  /*
   * In-place image resolver for node docs: same rule as the reading state's createNodeDocImageResolver,
   * just wiring the 'read current directory' closure to the current store. The resolver is cached by
   * node/kind/note; otherwise every store update would swap the resolver and rerun MarkdownView's
   * hydration wholesale.
   */
  const storeRef = useRef(store)
  storeRef.current = store
  const imageResolverCacheRef = useRef(new Map<string, LocalImageResolver>())
  const imageResolverOf = (nodeId: string, kind: 'teaching' | 'note', note?: string) => {
    const key = `${nodeId}:${kind}:${note ?? ''}`
    let resolver = imageResolverCacheRef.current.get(key)
    if (!resolver) {
      resolver = createNodeDocImageResolver({
        dirRel: () => {
          const p = nodeDocPath(storeRef.current, nodeId, { kind, note })
          return p ? p.replace(/\/[^/]*$/, '') : null
        },
      })
      imageResolverCacheRef.current.set(key, resolver)
    }
    return resolver
  }

  useEffect(() => {
    if (!activeSourceTabId) return
    const prev = mountedRef.current
    const live = new Set(tabsRef.current.map((t) => t.id))
    const filtered = prev.filter((id) => id !== activeSourceTabId && live.has(id))
    const next = [activeSourceTabId, ...filtered].slice(0, 4)
    if (next.length === prev.length && next.every((id, i) => id === prev[i])) return
    mountedRef.current = next
    setMountedIds(next)
  }, [activeSourceTabId, tabIdsKey])

  return (
    <>
      {tabs.map((tab) => {
        const isMounted = tab.id === activeSourceTabId || mountedIds.includes(tab.id)
        if (!isMounted) return null

        /** Study-doc and note body (the draft-store copy wins); super docs / classroom now use a file viewer and are not edited here. */
        const pane = tab.ref.kind === 'teach' || tab.ref.kind === 'note' ? paneOf(store, tab) : null
        const tabNode = getNode(store, tab.ref.kind === 'teach' || tab.ref.kind === 'note' ? tab.ref.nodeId : null)
        if (!pane) {
          if (tab.id !== activeSourceTabId) return null
          return (
            <div key={tab.id} className="flex min-h-0 flex-1 items-center justify-center text-[12.5px] text-ink-faint">
              {t('This document no longer exists')}
            </div>
          )
        }
        const draft = draftOf(store.drafts, tab.id)
        /*
         * Here it must be **the saved copy**, not pane.source.content:
         * sourceOf's semantics are 'use the draft if one exists', so the draft is identical to it,
         * and the 'fake-draft cleanup' in EditorPane calls onChange(draft) on every turn;
         * editDocSource then sets a fresh store each time, pushing rendering into self-oscillation.
         */
        const savedValue = savedContentOfPane(store, tab, pane.node)
        const value = draft ?? savedValue
        const noteExt =
          pane.source.format === 'typst'
            ? '.typ'
            : pane.source.format === 'html'
              ? '.html'
              : pane.source.format === 'text'
                ? '.txt'
                : '.md'
        const ext = noteExt
        const label = tab.ref.kind === 'note' ? (tabNode?.title ?? '') : pane.node.title
        const revealKey = pane ? nodeRevealKey(pane.node.id, pane.source.kind, pane.source.note) : undefined
        return (
          <EditorPane
            key={tab.id}
            tabId={tab.id}
            active={tab.id === activeSourceTabId}
            // Teaching-doc rule: auto-expand the split preview when switching into edit mode (default expansion for notes / md / html
            // Handled by LiveSplitPreview's default state; after the user closes it, respect their choice and do not force it open here.)
            autoOpenPreview={tab.ref.kind === 'teach'}
            value={value}
            savedValue={savedValue}
            draft={draft}
            ext={ext}
            storageKey={'note:' + tab.id}
            resolveLocalImage={
              pane ? imageResolverOf(pane.node.id, pane.source.kind, pane.source.note) : undefined
            }
            state={docSaving ? 'saving' : draft === undefined ? 'saved' : 'dirty'}
            label={label}
            historyKey={tab.id}
            scale={editorScale}
            revealKey={revealKey}
            scrollTop={store.docScroll[tab.id + SRC_SCROLL_SUFFIX]}
            onScrollTop={(top) => rememberScroll(tab.id + SRC_SCROLL_SUFFIX, top)}
            onChange={(text) => editDocSource(tab.id, text)}
            onCloseTab={(force) => closeTab(groupId, tab.id, 'self', { confirm: !force })}
            onCloseOtherTabs={(force, opts) =>
              closeTab(groupId, tab.id, 'others', { confirm: !force, skipDirty: opts?.skipDirty })
            }
            onNewTab={() => openTab({ kind: 'draft', key: newDraftKey() })}
          />
        )
      })}
    </>
  )
}

export interface EditorPaneProps {
  tabId: string
  /** Is the edit state in view (= this tab is the current tab and view is source). Not equal to 'current tab'. */
  active: boolean
  /** Auto-expand the split preview when a study doc switches into edit mode (see the viewOf rule in tabs). */
  autoOpenPreview?: boolean
  value: string
  /** The saved copy: used to recognize the old fake draft that differs only in line-break style. */
  savedValue: string
  /** Current draft; undefined = untouched. */
  draft?: string
  ext: string
  storageKey: string
  /** In-place image resolver (see lib/docImages): edit-state split preview and reading state share one document-directory rule. */
  resolveLocalImage?: LocalImageResolver
  state: 'saving' | 'saved' | 'dirty'
  label: string
  historyKey: string
  scale: number
  revealKey?: string
  scrollTop?: number
  onScrollTop: (top: number) => void
  onChange: (text: string) => void
  onCloseTab: (force?: boolean) => void
  onCloseOtherTabs: (force?: boolean, opts?: { skipDirty?: boolean }) => void
  onNewTab: () => void
}

/**
 * Whether hidden editors re-render with the store — same rule as DocPane's samePane: the visible
 * one always re-renders; hidden ones move only on 'the pane changed' or 'the body actually changed',
 * otherwise every store change in the study area would re-render all N CodeMirrors together.
 */
function sameEditor(prev: EditorPaneProps, next: EditorPaneProps): boolean {
  if (prev.active !== next.active || prev.tabId !== next.tabId) return false
  if (next.active) return false
  return (
    prev.value === next.value &&
    prev.savedValue === next.savedValue &&
    prev.draft === next.draft &&
    prev.state === next.state &&
    prev.revealKey === next.revealKey
  )
}

const EditorPane = memo(function EditorPane({
  active,
  autoOpenPreview,
  value,
  savedValue,
  draft,
  ext,
  storageKey,
  resolveLocalImage,
  state,
  label,
  historyKey,
  scale,
  revealKey,
  scrollTop,
  onScrollTop,
  onChange,
  onCloseTab,
  onCloseOtherTabs,
  onNewTab,
}: EditorPaneProps) {
  /**
   * Study-doc rule (tabs' viewOf): auto-expand the split preview when switching into edit mode.
   * Fired only on the beat 'switching in from another mode/tab' (active false→true); on restart
   * restore the edit state already exists, which is not a 'switch', and the split open/close keeps
   * the last saved choice. Addressed broadcast: only this doc's split expands, do not flip the
   * split state the user collapsed in other tabs.
   */
  const wasActiveRef = useRef(active)
  const containerRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (autoOpenPreview && active && !wasActiveRef.current) {
      toggleEditorPreview(true, storageKey)
    }
    wasActiveRef.current = active
  }, [active, autoOpenPreview, storageKey])

  /*
   * Older versions may have mis-recorded 'editor normalizes CRLF to LF' as user input, leaving in
   * the draft a fake draft differing only in line-break style. Node docs do not have LocalDoc's read
   * chain, so cleanup goes here: as long as the draft and saved body are equal under editor
   * semantics, hand it back to stageDraft and drop it.
   *
   * onChange goes through a ref: it is an arrow function rebuilt each round in EditorTabLayer;
   * writing it into deps would run this effect every round. Combined with the earlier wrong rule
   * (savedValue taken from the draft), that would call onChange every round and self-trigger.
   */
  const changeRef = useRef(onChange)
  useEffect(() => {
    changeRef.current = onChange
  }, [onChange])
  useEffect(() => {
    if (draft === undefined || !sameEditorText(draft, savedValue)) return
    changeRef.current(draft)
  }, [draft, savedValue])

  useEffect(() => {
    if (active) {
      // When switching to edit mode, give the editor focus automatically.
      const tryFocus = () => {
        const cm = containerRef.current?.querySelector<HTMLElement>('.cm-content')
        if (cm && document.activeElement !== cm) {
          cm.focus()
          return true
        }
        return false
      }
      if (!tryFocus()) {
        const id1 = requestAnimationFrame(() => {
          if (!tryFocus()) {
            setTimeout(tryFocus, 60)
          }
        })
        return () => cancelAnimationFrame(id1)
      }
    }
  }, [active])

  return (
    /*
          Hidden uses the hidden attribute (display:none): the editor leaves the layout tree entirely,
          skipping style recalc and paint, same keepalive approach as DocPane / FileTabLayer.
        */
    <div
      ref={containerRef}
      data-editor-pane={active ? 'active' : 'idle'}
      className={active ? 'relative flex min-h-0 flex-1 flex-col' : 'hidden'}
      {...(!active ? { hidden: true } : {})}
    >
      <LiveSplitPreview value={value} ext={ext} storageKey={storageKey} resolveLocalImage={resolveLocalImage}>
        <SourceEditor
          value={value}
          onChange={onChange}
          state={state}
          label={label}
          historyKey={historyKey}
          scale={scale}
          ext={ext}
          // One-shot request dropped by 'reveal source': taken and selected on mount by this identity (see lib/docReveal).
          revealKey={revealKey}
          scrollTop={scrollTop}
          onScrollTop={onScrollTop}
          onCloseTab={onCloseTab}
          onCloseOtherTabs={onCloseOtherTabs}
          onNewTab={onNewTab}
          onSplitView={() => toggleEditorPreview(true, storageKey)}
        />
      </LiveSplitPreview>
    </div>
  )
}, sameEditor)
