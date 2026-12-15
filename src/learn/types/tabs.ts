/**
 * Tab domain types (purely moved from learn/types.ts; still re-exported under the
 * original name by the learn/types facade): free tabs (TabRef), agent-bar tabs
 * (AgentTabRef), document view (DocView), live web-tab info (WebTabMeta), open tabs
 * (LearnTab), local files (LocalFile) and favorites (FavoriteRef / FavoriteItem).
 * This file depends on no other types/ submodule.
 */
import type { AgentProfileId } from '../../agent/agentProfile'
import type { PromptFileLayer } from '../../agent/promptFiles'

/* ---------- Free tabs (like vscode) ---------- */

/**
 * What one tab points to.
 *
 * Three sources sit side by side on one tab bar: a node's teaching doc, a node's
 * note, and any external file on disk (dragged in or opened from the local file
 * list). 'Tab' is a **view** concept, with no subordination to the knowledge tree —
 * closing a teaching-doc tab leaves the node itself in the tree.
 */
export type ShellKind = 'powershell' | 'cmd' | 'bash'

export type TabRef =
  /** A node's teaching doc */
  | { kind: 'teach'; nodeId: string }
  /** Note tab: nodeId is the note node's own UUID (name taken live from the node title; note no longer stored) */
  | { kind: 'note'; nodeId: string }
  /** Superdoc tab: nodeId is the superdoc node's own UUID (name taken live from the node title; name no longer stored) */
  | { kind: 'super'; nodeId: string }
  /**
   * Read-only copy of one exam attempt: nodeId is the paper node UUID, attemptId
   * picks that answer; the host doc is derived via `getParent(store, nodeId)`.
   */
  | { kind: 'exam'; nodeId: string; attemptId?: string }
  /**
   * Structure tab (topology canvas): `nodeId` is the page anchor (goal id or any node
   * within the goal); it is not a document view — the render layer routes to the
   * topology canvas when it sees this. The internal kind still uses `outline`, only
   * to stay compatible with saved tabs; it is unrelated to outline nodes now.
   */
  | { kind: 'outline'; nodeId: string; goalId?: string }
  /**
   * External file on disk (absolute path). `fileNodeId` + `goalId` appear only when
   * 'this tab IS the node tab' (opened from the file card, or the one swapped in
   * after right-click generated a node): annotations / OCR cache write back to the
   * node, and dedup recognizes it; omitted means this is a plain external-file
   * browsing tab not yet bound to a node.
   */
  | { kind: 'local'; path: string; title?: string; fileNodeId?: string; goalId?: string }
  /**
   * **Internal file** in the workspace (project): nodeId is the node this workspace
   * belongs to (the goal root node is `docs/{goal}/workspace/`), seg is the path
   * **relative to that workspace directory** (e.g. `ProjectA/README.md`).
   *
   * Why store a relative segment rather than the full disk path: the node directory
   * moves along when the title is renamed (see learn/workspace) — with a relative
   * segment it still points correctly however the name changes. Its essential
   * difference from local is **ownership**: an internal file belongs to that node's
   * goal (see refOwner in groups/goals); on open it first passes through its group
   * (openGroupedDoc), collapses / rejoins along with goal switching; an external
   * file belongs to no goal and does not enter the 'local files' ledger.
   */
  | { kind: 'ws'; nodeId: string; seg: string }
  /**
   * Web tab of the built-in browser (<webview>, see electron/app/webSession and
   * components/learn/web). url is the **current** address — written back on every
   * main-frame navigation, restarting returns to the page left at; key is the unique
   * identity generated when the tab opens (learn/tabs's newWebKey), unchanged by
   * navigation: the same URL may open two tabs, and an empty address (start page,
   * url === '') may also open several at once.
   *
   * `owner` is this tab's **ownership**: omitted / `'user'` = a plain web page the
   * user opened from the address bar or a link; `'agent'` = a browser tab the agent
   * opened via `api.browser.open`, `agentId` its scope identifier (webview uses
   * `persist:agent-{agentId}`, see shared/agentWebScope). Both use the same tab
   * component and the same WebTabLayer, differing only in ownership: user tabs
   * belong to the user, agent tabs to that agent (the user can still view, click,
   * close), and browser.* recognizes only the batch in its own scope.
   *
   * `fileNodeId` and `cacheNodeId` both record 'which file card stands behind this
   * tab', differing in **identity**:
   * - `fileNodeId`: this tab **IS** the node's page (opened when the node was opened
   *   from the canvas; tabKey recognizes it; one card always has one tab) — pure
   *   reading, whitelist/blacklist are also governed by the node data;
   * - `cacheNodeId`: a plain web tab that **incidentally** writes the body snapshot
   *   into some node (after right-click 'generate node'). It does not enter tabKey:
   *   the tab stays the same one (identity unchanged, webMeta kept, webview not
   *   re-attached); it just refreshes the node's cache on successful load, and
   *   falls back to the node's cache on load failure.
   */
  | {
      kind: 'web'
      url: string
      key: string
      fileNodeId?: string
      cacheNodeId?: string
      goalId?: string
      owner?: 'user' | 'agent'
      agentId?: string
    }
  /**
   * Video tab (see components/video/VideoStudyTab). Two forms:
   * - with nodeId: **bound** to a video node (node UUID); the page has no input
   *   component, resolves automatically on open;
   * - videoId only: opens a resource not yet bound in the video library (creation
   *   state).
   * goalId (optional): when this video is bound by some video node under that goal,
   * the tab joins that goal's tab group (see refOwner in groups/goals).
   */
  | { kind: 'video'; nodeId?: string; videoId?: string; goalId?: string }
  /** Sponsors list tab: shows the sponsors thank-you list and sponsorship ways (see components/sponsor/SponsorsDoc) */
  | { kind: 'sponsors' }
  /** Vim command cheat-sheet tab: full key/command quick-reference doc (see components/learn/vim/VimCheatSheetView) */
  | { kind: 'vim' }
  /**
   * Settings panel: one tab in the document area (no longer a dialog). Globally one
   * copy (tabKey constant); opening from any entry switches to it; the panel itself
   * see components/settings/SettingsPanel. It persists with docArea — still open
   * there after restart, same sentence as 'which tabs were open last time'.
   */
  | { kind: 'settings' }
  /**
   * Plugin config page: rendered entirely by the plugin's own registered React
   * component (see registerSettingsPage in lib/plugins and
   * components/plugins/PluginPage). pluginId is the plugin directory uuid; pageId
   * is the in-plugin page id (omittable when a plugin has one page only).
   */
  | { kind: 'pluginPage'; pluginId: string; pageId?: string }
  /**
   * User center tab: switch user / create user / delete user / edit user profile /
   * sign out
   */
  | { kind: 'user' }
  /**
   * Terminal console tab: command-line terminal and process executor, independent of
   * any goal tab group
   */
  | { kind: 'terminal'; termId?: string; shell?: ShellKind; title?: string }
  /**
   * Classroom tab: nodeId is the classroom node UUID; classroomId and nodeId are no
   * longer distinguished.
   */
  | { kind: 'classroom'; nodeId: string; goalId?: string }
  /**
   * Usage stats page: likewise one global tab (entry in the top-bar user menu). It
   * reads the **ledger** (ai/usageLog) rather than config, so it does not go
   * through settings; the page subscribes to the ledger and re-renders itself.
   */
  | { kind: 'usage' }
  /**
   * Schedule page: likewise one global tab (entry in the top-bar calendar button's
   * hover tip and the reminder popover). Data is the user-level schedule
   * (state.json, see learn/schedule), attached to no node; it persists with docArea —
   * still open there after restart, same sentence as 'which tabs were open last
   * time'.
   */
  | { kind: 'schedule' }
  /**
   * Memory management page: view and edit the memory the tutor wrote (store.memory in
   * learn/memory); entry in the agent-bar input box's '+' menu. **The tab is also
   * one per goal** (tabKey = 'm:' + goalId): on open it filters by default to that
   * goal's working memory; long-term memory crosses goals and is visible on this page
   * too. When the goal is deleted its memory tab closes along. The kind is still
   * called 'mind' — renaming would make this tab open by legacy users vanish out of
   * nowhere after upgrade, and it carries UI state only, not worth paying that
   * price for the name.
   */
  | { kind: 'mind'; goalId: string }
  /**
   * **One agent's own settings page**: one tab per agent (tabKey = `ap:` +
   * agentId), seven pages being identity / model / policy / memory / Execute API /
   * workflow / prompt (see components/learn/agent-team/AgentSettingsView).
   *
   * It and the 'global agent' page in the settings
   * (components/AgentSettingsPanel) are **two datasets, two pages** — do not wire
   * them together (the user reported 2026-12-02: clicking the avatar opened the
   * global one):
   * - here asks '**who it itself is, what it runs on**' — data is profiles[agentId]
   *   in agent/settings;
   * - there asks 'cross-agent mechanisms' — native file permissions, prompt file
   *   library, whole-team memory overview.
   *
   * The entry is therefore split two places: roster avatar / context menu / policy
   * entry in chat open here; the top-bar gear and the roster header gear open the
   * settings page.
   */
  | { kind: 'agentProfile'; agentId: AgentProfileId }
  /**
   * Built-in prompt file tab (read-only): opened when some built-in prompt section
   * in the settings page is clicked. External prompts are not here — they are plain
   * md under prompts/, edited directly with a local tab. title participates in
   * display but not identity (tabKey looks only at agent/layer/fileId).
   */
  | {
      kind: 'prompt'
      agentId: AgentProfileId
      layer: PromptFileLayer
      fileId: string
      title: string
    }
  /** Knowledge base page: statistics and list of all annotations / marks in the current goal (one global tab) */
  | { kind: 'knowledge' }
  /**
   * Agent team tab: multi-agent collaboration center, split left/right (group/
   * private chat on the left, goal agent list and collaboration hall on the right)
   */
  | { kind: 'agentTeam'; goalId?: string }
  /** Blank tab (back page): shows the no-tab guidance card; used for quick new creation or as a fallback tab */
  | { kind: 'blank'; key: string }
  /**
   * **New file** tab: a temporary editing page obtained by clicking 'new file' on
   * the blank tab.
   *
   * It **has no type yet and no landing** — that click on the blank page only says
   * 'I want to write something'; at this moment it cannot answer 'save as what'.
   * The answer comes at the save step: pick path + file name + suffix (default
   * `.txt`); once the suffix is fixed, it swaps on the spot into a `local` tab
   * pointing at that file (see the draft branch in useDocSaveFlow), so 'what type' is
   * spoken by the suffix, not preset here.
   *
   * The body lives in the **drafts area** (learn/drafts, the key is the tab id),
   * baseline empty string: changing one character shows the 'unsaved' dot; saving
   * is one explicit action (Ctrl+S -> save-as dialog). It lands on disk together
   * with state.json, so after closing and reopening the app, the half-written piece
   * is still there.
   */
  | { kind: 'draft'; key: string }

/**
 * What an agent-bar tab points to (see learn/agentTabs and
 * components/agent/AgentTabStrip).
 *
 * Goal-level role: one tab per goal — context isolated by goal
 * (graph/conversations); the tab may switch between that goal's conversations
 * (conversationId records the **currently shown** segment; null means no
 * conversation yet, created on activation). work session: the tab may close anytime
 * (work keeps running in the background, see agent/work/manager), so both
 * conversationId + workId are stored — work's render data lives on the role
 * conversation it belongs to.
 */
export type AgentTabRef =
  | { kind: 'goal'; goalId: string; conversationId: string | null }
  | { kind: 'work'; conversationId: string; workId: string }

/** Document-area view: source (editable), preview (rendered), and media preview (local files of image / audio / video) */
export type DocView = 'source' | 'preview' | 'media'

/**
 * **Live info** of a web tab: lives only in the session, not persisted (buildState
 * in learn/state does not pick it). Title and icon come only when page events
 * arrive; the tab bar first tops up with the domain from tabTitle (see
 * learn/tabs).
 */
export interface WebTabMeta {
  url: string
  /**
   * DOM element filter selector (e.g. 'article, main, .post-content'). Once set,
   * pure reading mode keeps only that element visible, removing surrounding noise.
   */
  domFilter?: string
  /**
   * Whitelist selector list (in pure mode, keep only elements matching these
   * selectors visible)
   */
  whitelist?: string[]
  /**
   * Blacklist selector list (hide elements matching these selectors on the page,
   * e.g. ads, sidebars, headers)
   */
  blacklist?: string[]
  /**
   * Whether pure reading mode is enabled (default true; keeps a switch back to the
   * original page reading)
   */
  pureMode?: boolean
  /**
   * Auto-cached page Markdown / plain-text content
   */
  cachedContent?: string
  /**
   * Cache generation timestamp
   */
  cachedAt?: number

  title?: string
  favicon?: string
  loading: boolean
  canBack: boolean
  canFwd: boolean
  error: string | null
}

/**
 * One open tab.
 *
 * id is computed from tabKey(ref) (see learn/tabs), so 'the same goal' can appear
 * in the list only once — reopening just activates it, no extra tab.
 */
export interface LearnTab {
  /** Stable key (result of tabKey); the tab list and active state both compare by it */
  id: string
  ref: TabRef
  /**
   * Which view this document page currently rests on (read = preview, edit =
   * source). Omitted = default by file type (teaching doc/superdoc default read;
   * notes, markdown and html default edit, see viewOf). Stored on the tab rather
   * than one global switch: the same document has one tab only (read and edit are
   * **two modes in the same page**, toggled by the left button group); switching
   * to read on a.md must not make b.md follow.
   */
  view?: DocView
  /**
   * Active tab (preview tab): opened with a single click in the explorer, not yet
   * confirmed to stay by the user. A new active tab displaces the old active tab in
   * the same pane; promoted by double-clicking the tab title, or after interaction
   * happens in the document.
   */
  activity?: boolean
  createdAt: number
  /** Whether the tab is pinned: a pinned tab always shows at the front, unaffected by bar scrolling and non-direct close */
  pinned?: boolean
}

/**
 * One entry in the local file list: an external file dragged in and browsed
 * through.
 *
 * Records only the path and 'last opened time', **does not copy file content**: a
 * dragged-in file still lives in its original place; normalization only opens it
 * for a look, editing it when needed (source view). Copying it into the data
 * directory makes two copies of the content evolve separately, and what the user
 * changes next time in the original file never matches up again.
 */
export interface LocalFile {
  /** Absolute path: this file's unique identity */
  path: string
  /** File name (with extension); the list shows it */
  name: string
  /** Last opened time; the list sorts by it descending */
  openedAt: number
}

/**
 * What one entry in the favorites points to (see learn/favorites).
 *
 * Isomorphic to TabRef, only the web differs: a favorite recognizes the **URL**
 * not the key at open time — what is favorited is 'this page'; however many tabs
 * of the same URL, close and reopen, it is the same favorite entry.
 */
export type FavoriteRef =
  /** A node's teaching doc */
  | { kind: 'teach'; nodeId: string }
  /** Note node (nodeId is the note's own UUID, title taken live) */
  | { kind: 'note'; nodeId: string }
  /** Superdoc node (nodeId is the superdoc's own UUID, title taken live) */
  | { kind: 'super'; nodeId: string }
  /** Paper node + one attempt (nodeId is the paper UUID) */
  | { kind: 'exam'; nodeId: string; attemptId?: string }
  /** Some goal's structure page (topology canvas) */
  | { kind: 'outline'; nodeId: string; goalId?: string }
  /** External file on disk (absolute path) */
  | { kind: 'local'; path: string; title?: string }
  /**
   * One web page (built-in browser; recognized by URL). At favorite time the
   * page's **title and favicon** are recorded along — the web title has no live
   * data source to query (a doc rename has a node to query; a page title is known
   * only when opened), so to display them in the favorites it can only be stored
   * (see learn/favorites). If missing (favorited before the page finished loading),
   * fall back to the domain; neither participates in identity (favoriteKey compares
   * URL only).
   */
  | { kind: 'web'; url: string; title?: string; icon?: string }

/**
 * One favorite: what it points to + when it was favorited (list ordered by
 * favoriting order). group is the **folder group** name (used for managing web
 * favorites, see learn/favorites): omitted = no group, lying at the top level of
 * the favorites area. It does not participate in identity (favoriteKey compares
 * the pointer only); renaming the group just swaps the string in place.
 */
export type FavoriteItem = FavoriteRef & { at: number; group?: string }
