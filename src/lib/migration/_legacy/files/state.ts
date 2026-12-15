// @ts-nocheck
/** What this file owns: the shape and serialization of UI state (state.json) — 'last seen where', tabs, drafts, and the local-file copy. */

import type { Drafts } from '../drafts'
import { DEFAULT_SCHEDULE_SOUND } from '../schedule'
import type { DocKind, DocScroll, FavoriteItem, FixSideState, LearnStore, LearnTab, LocalFile, MemoryItem, WorkflowEntry } from '../types'

/**
 * UI state (state.json relative to the user directory).
 *
 * It holds 'last seen where': current target / node / conversation, **which tabs are open**,
 * and which local files were dragged in. Stored separately from teaching docs: these are not
 * learning data; losing them does not affect what was learned, but it should not restart
 * from scratch every launch — reopening the app, the docs last open should still be there;
 * that is what tabs are for.
 *
 * Everything stored is raw values; validation goes through the store's
 * normalizeLearnStore: a hand-edited state.json pointing to a deleted node must have a
 * fallback (otherwise the app whitescreens on launch).
 */
export interface LearnState {
  activeGoalId: string | null
  activeNodeId: string | null
  activeConversationId: string | null
  /** Document area: groups + split (see DocWorkspace in learn/groups) */
  docArea?: unknown
  /** Legacy field: flat list when the document area has only one row of tabs. Kept only to read old files (not written out) */
  tabs?: LearnTab[]
  /** Legacy field: the active one in that row of tabs. Same reason */
  activeTab?: string | null
  /** Drafts: edited but unsaved body, keyed by tab id (see learn/drafts) */
  drafts?: Drafts
  /** How far each document was read (key = tab id; see DocScroll in learn/types) */
  docScroll?: DocScroll
  /** Recently opened local files */
  localFiles?: LocalFile[]
  /** Favorites: docs and web pages (see learn/favorites) */
  favorites?: FavoriteItem[]
  /** Registry of favorite groups (empty groups must exist; see the groups section in learn/favorites) */
  favGroups?: string[]
  /**
   * Global workflows (cross-target, follow the user; target-level ones live in each directory's
   * workflow.json). It once also stored each workflow's effort level (efforts); removed
   * 2026-10-25: there is only one global slider per app. The efforts key in old files is
   * ignored on read (see parseDocs).
   */
  workflows?: { global?: WorkflowEntry[] }
  /**
   * The **long-term** half of the memory store (see learn/memory).
   *
   * Long-term memory is cross-target and follows the user, so it does not belong to any target
   * directory and lives here like global workflows; working memory lands in each target's
   * mind.json (see buildDocs).
   */
  memory?: { long?: MemoryItem[] }
  /**
   * Video resources (see VideoResource in learn/types): user-level, stored whole here. Adding
   * a new field to state.json requires changing three places at once: buildState (write) /
   * parseDocs (move) / normalize (read); missing any one means 'written but cannot be read
   * back' — videos is what slipped through the middle layer.
   */
  videos?: unknown
  /**
   * Schedule (see learn/schedule): reminder list + chime settings. Also stored **whole** here
   * — it is user-level data (not tied to a target); missing a field equals 'written but
   * cannot be read back'.
   */
  schedule?: unknown
  /** Legacy field: before tabs, 'whether the document area shows teaching docs or notes'. Kept only to read old files */
  activeDoc?: DocKind
  /** Agent bar tabs (see learn/agentTabs). Persisted verbatim, validation via normalizeLearnStore */
  agentTabs?: unknown
  /** Agent bar's currently active tab (result of agentTabKey) */
  agentActiveTab?: unknown
  /** Vim `:fixside` side bar state (persisted verbatim, validation via normalizeLearnStore) */
  fixSide?: FixSideState
}

export function buildState(store: LearnStore): Record<string, unknown> {
  return {
    version: 1,
    activeGoalId: store.activeGoalId,
    activeNodeId: store.activeNodeId,
    activeConversationId: store.activeConversationId,
    // Document area (groups + split, see learn/groups). The old version had flat tabs / activeTab here,
    // the written shape is always the new structure; old files are folded into a single group on the read-back path by groups' normalizeDocs
    docArea: store.docArea,
    drafts: store.drafts,
    // Read progress: empty table is not written (same rule as focus — an empty field only makes readers think something was stored here)
    ...(Object.keys(store.docScroll ?? {}).length ? { docScroll: store.docScroll } : {}),
    localFiles: store.localFiles,
    // Favorites are written only when non-empty: an empty list only suggests something was favorited (same rule as workflows)
    ...(store.favorites?.length ? { favorites: store.favorites } : {}),
    // Group registry written only when there are real groups (same rule as favorites)
    ...(store.favGroups?.length ? { favGroups: store.favGroups } : {}),
    // Global workflows omitted when none: an empty list only suggests something was registered (same rule as mind.json / method.json).
    ...(store.workflows?.global?.length ? { workflows: { global: store.workflows.global } } : {}),
    /*
     * Long-term memory: written only when there are real entries (same rule as workflows — an
     * empty list only suggests something was stored). Working memory is not here: it goes per
     * target into each directory's mind.json (see buildDocs).
     */
    ...(store.memory?.long?.length ? { memory: { long: store.memory.long } } : {}),
    // Schedule: write only when there are entries, or the chime was changed (the default chime does not deserve a field; a change must be remembered)
    ...(hasSchedule(store.schedule) ? { schedule: store.schedule } : {}),
    /*
     * Video resources (see VideoResource in learn/types): same rule as schedule — write only
     * when present. **This line was once missed**: resources lived only in memory and were
     * gone on persist (users reported 'selection and progress do not take effect'). When adding
     * a new field to LearnStore, remember to add it here; the normalize side is in
     * normalize/index.
     */
    ...(store.videos?.length ? { videos: store.videos } : {}),
    /*
     * Agent bar tabs: written only when there are real tabs (same rule as favorites). The active
     * entry follows the tabs — the null when there are no tabs is a default, not worth a field.
     */
    ...(store.agentTabs?.length ? { agentTabs: store.agentTabs } : {}),
    ...(store.agentActiveTab ? { agentActiveTab: store.agentActiveTab } : {}),
    ...(store.fixSide ? { fixSide: store.fixSide } : {}),
    // Note-editor window position and size: written once dragged (no drag = default, no field)
  }
}

/**
 * Whether to write schedule into state.json: there are entries, or the chime is not the
 * default.
 *
 * Same rule as above (empty structure omitted), with one extra condition: the schedule list
 * may be empty, but 'I changed the chime to the bell' must be remembered — it lives only in
 * this file.
 */
const hasSchedule = (s?: { items: unknown[]; sound?: { preset?: string; volume?: number } }): boolean =>
  !!s &&
  (s.items.length > 0 ||
    (s.sound?.preset !== undefined && s.sound.preset !== DEFAULT_SCHEDULE_SOUND.preset) ||
    (s.sound?.volume !== undefined && s.sound.volume !== DEFAULT_SCHEDULE_SOUND.volume))

