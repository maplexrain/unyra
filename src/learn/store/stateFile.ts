/** This file owns: the shape and write-out of UI state (state.json) — 'where last seen', tabs, draft area, and the local-files copy. */

import type { Drafts } from '../drafts'
import { DEFAULT_SCHEDULE_SOUND } from '../schedule'
import type { DocKind, DocScroll, FavoriteItem, LearnStore, LearnTab, LocalFile, MemoryItem, WorkflowEntry } from '../types'

/** state.json stores only each Agent entity's long-term memory; working memory goes per goal into mind.json */
function memoryForState(store: LearnStore): Record<string, unknown> | null {
  const m = store.memory
  if (!m) return null
  const personal: Record<string, { long: MemoryItem[] }> = {}
  for (const [agentId, p] of Object.entries(m.personal)) {
    if (p.long.length) personal[agentId] = { long: p.long }
  }
  if (!Object.keys(personal).length) return null
  return { personal }
}

/**
 * UI state (state.json relative to the user directory).
 *
 * It holds 'where last seen': current goal / node / conversation, **which tabs are
 * open**, which local files were dragged in. Stored separately from teaching docs:
 * these are not learning data; losing them does not affect what was learned, but it
 * should not start over every launch — reopen the app, the documents you had open are
 * still there; that is the point of tabs.
 *
 * What is stored is always raw values; validation is delegated to the store's
 * normalizeLearnStore: a hand-edited state.json pointing at a deleted node must have
 * a fallback (otherwise the launch goes white-screen).
 */
export interface LearnState {
  activeGoalId: string | null
  activeNodeId: string | null
  activeConversationId: string | null
  /** Document area: groups + splits (see learn/groups's DocWorkspace) */
  docArea?: unknown
  /** Legacy field: flat list when the document area had one row of tabs. Kept only to read back legacy files (not written out) */
  tabs?: LearnTab[]
  /** Legacy field: the one active tab in that row. Same reason as above */
  activeTab?: string | null
  /** Draft area: body changed but unsaved, keyed by tab id (see learn/drafts) */
  drafts?: Drafts
  /** Where each document was read to (key = tab id; see learn/types's DocScroll) */
  docScroll?: DocScroll
  /** Recently opened local files */
  localFiles?: LocalFile[]
  /** Favorites: documents and web pages (see learn/favorites) */
  favorites?: FavoriteItem[]
  /** Registry of favorite groups (empty groups must be able to exist; see learn/favorites's group section) */
  favGroups?: string[]
  /**
   * Global workflows (cross-goal, travel with the user; goal-level ones live in each
   * directory's workflow.json). It once also stored each workflow's reasoning tier
   * (efforts), removed 2026-10-25: the whole app has only the global slider for the
   * tier. The efforts key in legacy files is ignored on read-back (see parseDocs).
   */
  workflows?: { global?: WorkflowEntry[] }
  /**
   * The **long-term** half of the memory store (see learn/memory), stored separately
   * per Agent entity.
   *
   * Long-term memory crosses goals and travels with the user, not belonging to any
   * goal's directory, so like global workflows it lives here; working memory goes per
   * goal into each directory's mind.json (see buildDocs). A legacy file's top-level
   * `long` is still merged into the tutor's long-term memory by
   * normalizeMemoryStore.
   */
  memory?: { personal?: Record<string, { long?: MemoryItem[] }>; long?: MemoryItem[] }
  /**
   * Video resources (see learn/types's VideoResource): user-level, stored as a whole
   * here. Adding a field to state.json means changing three places at once: buildState
   * (write) / parseDocs (carry over) / normalize (read); missing any one is 'written
   * but cannot be read back' — videos leaked through the middle layer.
   */
  videos?: unknown
  /**
   * Schedule (see learn/schedule): reminder list + ringtone setting. Likewise stored
   * **as a whole** here — it is user-level data (not goal-bound); missing one field is
   * the same 'written but cannot be read back'.
   */
  schedule?: unknown
  /** Legacy field: before tabs, 'whether the document area viewed a teaching doc or a note'. Kept only to read back legacy files */
  activeDoc?: DocKind
  /** Agent-bar tabs (see learn/agentTabs). Persisted verbatim; validation delegated to normalizeLearnStore */
  agentTabs?: unknown
  /** Currently active agent-bar tab (result of agentTabKey) */
  agentActiveTab?: unknown
  /** Most recently opened group chat; topology opens on its goal when bound */
  lastGroupChatId?: string | null
}

export function buildState(store: LearnStore): Record<string, unknown> {
  return {
    version: 1,
    activeGoalId: store.activeGoalId,
    activeNodeId: store.activeNodeId,
    activeConversationId: store.activeConversationId,
    // Document area (groups + splits, see learn/groups). The legacy version here was flat tabs / activeTab,
    // writes are always the new structure; legacy files are folded into a single group on the read-back path by groups's normalizeDocs
    docArea: store.docArea,
    drafts: store.drafts,
    // Where read to: empty table not written (same discipline as focus — an empty field only makes readers think something was stored here)
    ...(Object.keys(store.docScroll ?? {}).length ? { docScroll: store.docScroll } : {}),
    localFiles: store.localFiles,
    // Favorites written only when there is really something: an empty list only makes people think something was favorited (same discipline as workflows)
    ...(store.favorites?.length ? { favorites: store.favorites } : {}),
    // Group registry written only when there are really groups (same discipline as favorites)
    ...(store.favGroups?.length ? { favGroups: store.favGroups } : {}),
    // Global workflows omitted when empty: an empty list only makes people think something was registered (same discipline as mind.json / method.json).
    ...(store.workflows?.global?.length ? { workflows: { global: store.workflows.global } } : {}),
    /*
     * Long-term memory: written only when there are really entries (same discipline
     * as workflows — an empty list only makes people think something was stored).
     * Working memory is not here: it is written per goal into each directory's
     * mind.json (see buildDocs).
     */
    ...(memoryForState(store) ? { memory: memoryForState(store) } : {}),
    // Schedule: written when there are entries, or the ringtone was changed (the default ringtone is not worth a field; once changed it must be remembered)
    ...(hasSchedule(store.schedule) ? { schedule: store.schedule } : {}),
    /*
     * Video resources (see learn/types's VideoResource): same discipline as schedule
     * — write only when present. **This row once leaked**: resources were in memory
     * only and gone on persistence (user reported 'selections and progress do not
     * take effect'). When adding a field to LearnStore remember to add it here too;
     * the normalize side is in normalize/index.
     */
    ...(store.videos?.length ? { videos: store.videos } : {}),
    /*
     * Agent-bar tabs: written only when there really are tabs (same discipline as
     * favorites). The active entry follows the tabs — the null with no tabs is the
     * default, not worth a field.
     */
    ...(store.agentTabs?.length ? { agentTabs: store.agentTabs } : {}),
    ...(store.agentActiveTab ? { agentActiveTab: store.agentActiveTab } : {}),
    ...(store.lastGroupChatId ? { lastGroupChatId: store.lastGroupChatId } : {}),
    // Note window position and size: written only after dragged once (never dragged = default, no field)
  }
}

/**
 * Whether to write the schedule into state.json: there are entries, or the ringtone
 * is not the default tier.
 *
 * Same discipline as above (no empty structure written), but one more condition
 * recognized: the schedule table may be empty, while 'I changed the ringtone to the
 * bell' must be remembered — it lives only in this file.
 */
const hasSchedule = (s?: { items: unknown[]; sound?: { preset?: string; volume?: number } }): boolean =>
  !!s &&
  (s.items.length > 0 ||
    (s.sound?.preset !== undefined && s.sound.preset !== DEFAULT_SCHEDULE_SOUND.preset) ||
    (s.sound?.volume !== undefined && s.sound.volume !== DEFAULT_SCHEDULE_SOUND.volume))
