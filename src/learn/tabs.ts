import type { DocView, LearnTab, TabRef } from './types'
import { t } from '../i18n'
import { pluginPageTitle } from '../lib/plugins'
import { agentNameOf, profileOf } from '../agent/agentProfile'
import { loadAgentSettings } from '../agent/settings'
import { typeOfExt } from './static/ext'

/**
 * Pure logic for free tabs: how a tab's identity is computed, what opening and closing
 * left/right each leave behind, and the default view.
 *
 * Split into its own module (rather than in LearnWorkspace) for two reasons:
 * 1. These judgments are all pure functions, pinned down by unit tests — once an operation like
 *    "close right" is computed wrong, the user sees "I closed the right one, it closed the left
 *    one too", which is hard to spot on the UI;
 * 2. Other entry points will open tabs later (outline links, agent, search results); the
 *    logic should exist in only one place.
 */

/**
 * Extensions that can render a preview: markdown, html, typst, and LaTeX source. Other text
 * types can only show source (see viewOf) — putting a "preview" wrapper on plain text is
 * misleading.
 */
const PREVIEW_EXTS = ['.md', '.markdown', '.html', '.htm', '.typ', '.typst', '.tex']

/** Built-in DOCX editor tab: Office Open XML documents are not read as text; they go through the dedicated editor */
const DOCX_EXTS = new Set(['.docx'])

/** Built-in EPUB browser tab: ebooks are archives opened in the dedicated reader */
const EPUB_EXTS = new Set(['.epub'])

/** Built-in PPTX browser: OOXML decks render read-only slide by slide */
const PPTX_EXTS = new Set(['.pptx'])

/** **Media preview** extensions for local files: image / audio / video (what is viewed is the content itself, not text) */
const MEDIA_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif',
  '.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.opus',
  '.mp4', '.webm', '.mkv', '.mov', '.m4v',
  '.pdf',
])

/** File name in a path (both separators recognized: local files come from Windows, links may use forward slashes) */
export function fileNameOf(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return i >= 0 ? p.slice(i + 1) : p
}

/** Extension (with dot, lowercased); empty string when there is none. Dot-leading names (.gitignore) do not count as an extension */
export function extOf(name: string): string {
  const base = fileNameOf(name)
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i).toLowerCase() : ''
}

/** Whether this file can be previewed (md / html / typst / tex) */
export function isPreviewable(name: string): boolean {
  return PREVIEW_EXTS.includes(extOf(name))
}

/**
 * Whether this is a file that can be read and written as text.
 *
 * Do not infer it from "not media, not a dedicated document": binaries like zip / exe also
 * fail those two conditions; dropping them into a source editor only reads garbage, with the
 * risk of overwriting the whole file. The extension list is shared with the resource library
 * (see TEXT_EXTS in learn/static/ext), so the two sides do not gradually recognize different
 * file types.
 */
export function isTextFile(name: string): boolean {
  return typeOfExt(extOf(name).slice(1)) === 'text'
}

/** Whether this is a DOCX file: opens in the built-in editor rather than the source editor */
export function isDocxFile(name: string): boolean {
  return DOCX_EXTS.has(extOf(name))
}

/** Whether this is an EPUB file: opens in the built-in ebook browser rather than the source editor */
export function isEpubFile(name: string): boolean {
  return EPUB_EXTS.has(extOf(name))
}

/** Whether this is a PPTX deck: opens in the dedicated read-only browser */
export function isPptxFile(name: string): boolean {
  return PPTX_EXTS.has(extOf(name))
}

/**
 * This batch of files has a **dedicated view** (DOCX editor / EPUB browser / PPTX browser).
 * None should land in the source editor, and DocFloat should not draw a read/edit switch for
 * them.
 */
export function hasDedicatedFileView(name: string): boolean {
  return isDocxFile(name) || isEpubFile(name) || isPptxFile(name)
}

/** Whether this file goes through **media preview** (image / audio / video) */
export function isPdfFile(name: string): boolean {
  return extOf(name) === '.pdf'
}

export function isMediaFile(name: string): boolean {
  return MEDIA_EXTS.has(extOf(name))
}

/**
 * Tab identity. Various sources share one namespace, prefixes separate them: a node's
 * teaching document is `t:`, a note is `n:`, a superdoc is `s:`, a read-only exam copy is
 * `e:`, a goal's outline page is `o:`, a local file is `l:`, a web tab is `w:` (the key is
 * the random identity generated when the tab opens, see newWebKey), and a single-agent
 * settings page is `ap:` (one per agent). So "open the same thing only once" only needs string
 * comparison — the same value is replaced on note rename (see replaceTabRef).
 *
 * Exam copies open a tab per **attempt** (not per exam): the same exam taken twice is two
 * different copies, each with its own attempt, grading, and wrong-question explanation.
 */
/** Tab id of the global settings page: it stays resident under any goal, always owned by the public pool */
export const SETTINGS_TAB_ID = 'set:settings'
/** Tab id of the global knowledge page: the current goal is only its data source, the tab itself is publicly owned */
export const KNOWLEDGE_TAB_ID = 'kb:knowledge'

export function tabKey(ref: TabRef): string {
  if (ref.kind === 'teach') return 't:' + ref.nodeId
  if (ref.kind === 'note') return 'n:' + ref.nodeId
  if (ref.kind === 'super') return 's:' + ref.nodeId
  if (ref.kind === 'exam') return 'e:' + ref.nodeId + ':' + (ref.attemptId ?? '')
  if (ref.kind === 'outline') return 'o:' + ref.nodeId
  // Workspace-internal file: node + the path segment relative to the workspace directory (renaming a directory does not affect it; see the ws branch in types)
  if (ref.kind === 'ws') return 'ws:' + ref.nodeId + ':' + ref.seg
  // Web tabs identify by the **key generated when opened** (not the URL): the same URL can
  // open two tabs, and the start page does not clash. The agent browser tab writes its scope into
  // the id: one agent's tabs own a namespace and do not collide with user tabs.
  if (ref.kind === 'web') {
    if (ref.fileNodeId) return 'w:fn:' + ref.fileNodeId
    if (ref.owner === 'agent' && ref.agentId) return 'w:a:' + ref.agentId + ':' + ref.key
    return 'w:' + ref.key
  }
  // Video learning (experiment) is also global and singular: no matter how many times the top-bar
  // button is clicked, it switches back to the same tab, and the last resolved video stays in it.
  if (ref.kind === 'video') return ref.nodeId ? 'vn:' + ref.nodeId : ref.videoId ? 'v:' + ref.videoId : 'v:new'
  if (ref.kind === 'sponsors') return 'p:sponsors'
  // Vim learning and command reference: one global copy
  if (ref.kind === 'vim') return 'v:vim'
  // Settings and usage pages are likewise global and singular: opening from any entry switches to it, no second tab opens
  if (ref.kind === 'settings') return SETTINGS_TAB_ID
  // Plugin config page: one tab per plugin page; pageId participates in the identity, enough for future multi-page plugin expansion
  if (ref.kind === 'pluginPage') return 'pp:' + ref.pluginId + ':' + (ref.pageId ?? '')
  if (ref.kind === 'user') return 'usr:user'
  if (ref.kind === 'terminal') return ref.termId ? 'term:' + ref.termId : 'term:terminal'
  if (ref.kind === 'classroom') return 'c:' + ref.nodeId
  if (ref.kind === 'usage') return 'u:usage'
  // Schedule is global and singular: opened from the top-bar tip, the reminder popup, or settings, it switches to the same tab
  if (ref.kind === 'schedule') return 'sc:schedule'
  // Super tutor settings: one global copy; memory is archived per goal, one tab per goal
  if (ref.kind === 'mind') return 'm:' + ref.goalId
  // **Single-agent settings**: one per agent; opening the same spot a second time only switches back to the same tab (no second copy)
  if (ref.kind === 'agentProfile') return 'ap:' + ref.agentId
  // Built-in prompt tab: one per agent, layer, and file (external ones are local tabs and are not counted here)
  if (ref.kind === 'prompt') return `pm:${ref.agentId}:${ref.layer}:${ref.fileId}`
  if (ref.kind === 'agentTeam') return ref.goalId ? 'team:' + ref.goalId : 'team:all'
  if (ref.kind === 'knowledge') return KNOWLEDGE_TAB_ID
  if (ref.kind === 'blank') return 'b:' + ref.key
  // New file tab: has no landing point yet; the identity can only be the random suffix generated at open time
  if (ref.kind === 'draft') return 'd:' + ref.key
  // File node tabs identify by node identity (one tab per file card); ordinary external file browsing tabs still identify by path
  if (ref.kind === 'local' && ref.fileNodeId) return 'l:fn:' + ref.fileNodeId
  return 'l:' + ref.path
}

/**
 * Outline tabs (outline), agent team tabs (agentTeam), knowledge tabs (knowledge), and the
 * global settings page (settings) are always pinned and cannot be unpinned. They are all
 * application-level pages that do not participate in the active/close semantics of ordinary
 * document tabs; the settings page also stays resident across goals.
 */
export function isAlwaysPinnedRef(ref: TabRef): boolean {
  return (
    ref.kind === 'outline' ||
    ref.kind === 'agentTeam' ||
    ref.kind === 'knowledge' ||
    ref.kind === 'settings'
  )
}

/**
 * Display order of system-pinned tabs: settings → agent team → knowledge → outline. Newly
 * opened pinned tabs are appended in open order; this corrects them all once.
 */
export function orderSystemPinnedTabs<T>(tabs: T[], kindOf: (t: T) => TabRef['kind'] | undefined): T[] {
  let out = [...tabs]
  // Settings always stays leftmost: it is a global resident page, not part of any goal
  const settingsIdx = out.findIndex((t) => kindOf(t) === 'settings')
  if (settingsIdx > 0) {
    const [settings] = out.splice(settingsIdx, 1)
    if (settings) out.unshift(settings)
  }
  // Agent team goes before the outline page
  const teamIdx = out.findIndex((t) => kindOf(t) === 'agentTeam')
  const outlineIdx = out.findIndex((t) => kindOf(t) === 'outline')
  if (teamIdx >= 0 && outlineIdx >= 0 && teamIdx > outlineIdx) {
    const [team] = out.splice(teamIdx, 1)
    if (team) out.splice(outlineIdx, 0, team)
  }
  // Knowledge is also a pinned app page: after agent team, before outline
  const knowledgeIdx = out.findIndex((t) => kindOf(t) === 'knowledge')
  if (knowledgeIdx >= 0) {
    const [knowledge] = out.splice(knowledgeIdx, 1)
    const nextTeamIdx = out.findIndex((t) => kindOf(t) === 'agentTeam')
    const nextOutlineIdx = out.findIndex((t) => kindOf(t) === 'outline')
    const insertAt = nextTeamIdx >= 0 ? nextTeamIdx + 1 : nextOutlineIdx >= 0 ? nextOutlineIdx : out.length
    out.splice(insertAt, 0, knowledge)
  }
  return out
}

/** Whether a tab is pinned: outline and agent team are always pinned; other tabs follow the explicit pinned flag */
export function isTabPinned(tab: LearnTab): boolean {
  return isAlwaysPinnedRef(tab.ref) || (tab.pinned ?? false)
}

export function makeTab(ref: TabRef, at: number, view?: DocView): LearnTab {
  // The view lives only on the tab (LearnTab.view), not in ref or identity: one document always
  // has one tab; read/edit are two in-page modes (see the view note in types/tabs)
  const v = view === 'source' || view === 'preview' ? view : undefined
  return {
    id: tabKey(ref),
    ref,
    ...(v ? { view: v } : {}),
    createdAt: at,
  }
}

/** Identity suffix for a blank tab: generated at open time */
export function newBlankKey(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

/** Construct one blank tab (base page) */
export function makeBlankTab(at = Date.now()): LearnTab {
  return makeTab({ kind: 'blank', key: newBlankKey() }, at)
}

/**
 * Identity suffix for a new-file tab: generated at open time.
 *
 * Same random suffix kind as the blank tab (neither points at anything existing, so no other
 * identity is available), but a different prefix (`d:` vs `b:`), so the "one new tab per
 * strip" rule does not count the new-file tab — the user may open several unsaved drafts at
 * once.
 */
export function newDraftKey(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

/** Construct one new-file tab (temporary edit page) */
export function makeDraftTab(at = Date.now()): LearnTab {
  return makeTab({ kind: 'draft', key: newDraftKey() }, at)
}

/** Default file-name extension for new files: the spec calls for txt */
export const DRAFT_DEFAULT_EXT = '.txt'

/** Default file name in the save dialog for a new file (if the user changes it, that is their choice) */
export function draftFileName(ext: string = DRAFT_DEFAULT_EXT): string {
  return t('未命名') + ext
}

/** Whether this is a "new tab" (blank base page); new-file tabs do not count */
export function isBlankTab(tab: LearnTab): boolean {
  return tab.ref.kind === 'blank'
}

/** Which node a tab hangs on; local files, web, guards, reports, settings, and usage pages belong to no node (workspace-internal files hang on their node) */
export function tabNodeId(ref: TabRef): string | null {
  // The outline tab hangs on its anchor node
  if (ref.kind === 'outline') return ref.nodeId
  // The video node tab follows the node; a video-library resource with only a videoId hangs on no node
  if (ref.kind === 'video') return ref.nodeId ?? null
  // The classroom tab follows the classroom node
  if (ref.kind === 'classroom') return ref.nodeId
  return ref.kind === 'local' ||
    ref.kind === 'web' ||
    ref.kind === 'sponsors' ||
    ref.kind === 'vim' ||
    ref.kind === 'settings' ||
    ref.kind === 'pluginPage' ||
    ref.kind === 'user' ||
    ref.kind === 'terminal' ||
    ref.kind === 'usage' ||
    ref.kind === 'schedule' ||
    ref.kind === 'knowledge' ||
    ref.kind === 'mind' ||
    ref.kind === 'agentProfile' ||
    ref.kind === 'prompt' ||
    ref.kind === 'agentTeam' ||
    ref.kind === 'blank' ||
    // A new-file tab has no landing place yet: where it belongs is only known at save time (see the draft branch in types)
    ref.kind === 'draft'
    ? null
    : ref.nodeId
}

/**
 * Reverse-resolve which node a tab hangs on from its tab id (local files return null).
 *
 * Paired with tabKey; a format change must touch both (see normalizeDrafts in learn/drafts:
 * the read-back draft area uses it to judge "whether the node this tab points to still
 * exists").
 */
export function tabIdNodeId(id: string): string | null {
  // An exam copy starting with e: carries no nodeId (ownership is decided by examId), so this
  // also returns null — the draft area uses it to judge "whether the node this tab points to
  // still exists", and exam copies have no staging to begin with.
  if (
    !id.startsWith('t:') &&
    !id.startsWith('n:') &&
    !id.startsWith('s:') &&
    !id.startsWith('o:') &&
    !id.startsWith('g:') &&
    !id.startsWith('ws:')
  )
    return null
  const rest = id.slice(id.startsWith('ws:') ? 3 : 2)
  const cut = rest.indexOf(':')
  return cut < 0 ? rest : rest.slice(0, cut)
}

/** Identity suffix for a web tab: generated at open time, stable across navigation (see the web branch of TabRef and tabKey) */
export function newWebKey(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

/**
 * Name shown on the tab: teaching documents use the node name; notes and superdocs use their
 * own names.
 *
 * An exam copy's name requires a data lookup ("《Limits Quiz》8/12 · 09-20"), so the caller
 * supplies a lookup function — the tab layer does not know the store.
 */
function rawTabTitle(
  ref: TabRef,
  nodeTitle: (nodeId: string) => string | undefined,
  examTitle?: (examId: string, attemptId: string) => string | undefined,
  videoTitle?: (videoId: string) => string | undefined,
  goalTitle?: (goalId: string) => string | undefined,
): string {
  if (ref.kind === 'teach') return nodeTitle(ref.nodeId) ?? t('已删除的节点')
  if (ref.kind === 'note') return nodeTitle(ref.nodeId) ?? t('已删除的笔记')
  if (ref.kind === 'super') return nodeTitle(ref.nodeId) ?? t('已删除的超级文档')
  if (ref.kind === 'exam') return examTitle?.(ref.nodeId, ref.attemptId ?? '') ?? t('试卷副本')
  if (ref.kind === 'outline') return (nodeTitle(ref.nodeId) ?? goalTitle?.(ref.nodeId) ?? t('已删除的节点')) + t(' · 结构')
  if (ref.kind === 'web') {
    /*
     * The page opened from a web card (fileNodeId) identifies by node name first: the card's
     * title is this page's title, so it can say who it is even offline / before load finishes.
     * Other tabs still fall back to the domain; the start page has no domain.
     */
    const bound = ref.fileNodeId ? nodeTitle(ref.fileNodeId) : undefined
    if (bound) return bound
    // The page's real title is live info (see WebTabMeta in types); here only a domain fallback is possible, and the start page has none
    if (!ref.url) return t('新网页页签')
    try {
      return new URL(ref.url).host
    } catch {
      return ref.url
    }
  }
  // Video learning (experiment) tab: the resolved video title lives in the tab content, and the strip uses this one name uniformly
  if (ref.kind === 'video') {
    if (ref.nodeId && videoTitle) {
      const tVal = videoTitle(ref.nodeId)
      if (tVal) return tVal
    }
    return ref.videoId ? (videoTitle?.(ref.videoId) ?? t('视频学习')) : t('视频学习')
  }
  if (ref.kind === 'sponsors') return t('赞助者名单')
  if (ref.kind === 'vim') return t('Vim 命令大全')
  if (ref.kind === 'settings') return t('设置')
  if (ref.kind === 'pluginPage') return pluginPageTitle(ref.pluginId, ref.pageId)
  if (ref.kind === 'user') return t('用户中心')
  if (ref.kind === 'terminal') {
    if (ref.title) return ref.title
    if (!ref.termId && !ref.shell) return t('终端')
    const shell = ref.shell ? (ref.shell === 'powershell' ? 'pwsh' : ref.shell) : 'pwsh'
    const idStr = ref.termId ? `${ref.termId}` : '1'
    return `${idStr}: ${shell}`
  }
  if (ref.kind === 'usage') return t('用量统计')
  if (ref.kind === 'knowledge') return t('释义')
  if (ref.kind === 'schedule') return t('日程安排')
  if (ref.kind === 'classroom') return t('课堂')
  if (ref.kind === 'mind') return t('记忆管理')
  /*
   * The single-agent settings tab's name **carries that agent's display name** ("Tutor Turtle
   * · Agent Settings"): when two or three are open at once, only "who it is about" tells them
   * apart. The name comes from the profile, and the strip follows a rename immediately. This
   * keeps it visually separate from the settings page's "global agents" section (titled
   * "Settings") — two datasets, two pages.
   */
  if (ref.kind === 'agentProfile')
    return agentNameOf(profileOf(loadAgentSettings(), ref.agentId), ref.agentId) + t(' · 智能体设置')
  if (ref.kind === 'prompt') return t(ref.title)
  // The tab is just called "agent": goal ownership is expressed by the tab group itself (each
  // goal's own group has one); the goal name is no longer spliced into the title (for cross-group
  // name collisions, trail gives it no suffix either, see tabTrail).
  if (ref.kind === 'agentTeam') return t('智能体')
  if (ref.kind === 'blank') return t('新页签')
  // New-file tab: has no file name yet, called "untitled" — after saving it becomes a local tab showing the real file name
  if (ref.kind === 'draft') return t('未命名')
  // Workspace-internal file: show the file name (the relative segment may carry several directory levels)
  if (ref.kind === 'ws') return fileNameOf(ref.seg)
  return (ref.title ? fileNameOf(ref.title) : '') || fileNameOf(ref.path)
}

export function tabTitle(
  ref: TabRef,
  nodeTitle: (nodeId: string) => string | undefined,
  examTitle?: (examId: string, attemptId: string) => string | undefined,
  videoTitle?: (videoId: string) => string | undefined,
  goalTitle?: (goalId: string) => string | undefined,
): string {
  // The view suffix is gone: read/edit are two modes in one tab (no longer two paired tabs), so the name needs no distinction
  return rawTabTitle(ref, nodeTitle, examTitle, videoTitle, goalTitle)
}

/**
 * The tab's **path suffix**: same-name tabs are distinguished by it (two nodes each with a
 * "mistake notebook", two directories each with a notes.md). The upper layer shows it only
 * on real name collisions; see tabTrails in LearnWorkspace.
 *
 * Says "where it lives": node tabs take the node-to-goal path ("limits/squeeze theorem"), local
 * files take their directory, and memory tabs take **the goal itself** (it hangs on no node;
 * goalLabel is resolved by the caller). Exam copies do not participate — their name already
 * carries the exam time.
 */
export function tabTrail(
  ref: TabRef,
  nodePath: (nodeId: string) => string,
  /** Suffix resolution for memory tabs (goal wording); without it, memory tabs have no suffix */
  goalLabel?: (goalId: string) => string,
): string {
  if (ref.kind === 'exam') return ''
  if (ref.kind === 'web') return ''
  // System pages (settings/usage/tutor settings/new goal/blank tab) hang on no node and have no
  // "where they live"; the new-file tab likewise has no landing point — after saving it switches
  // to local, and the suffix appears.
  if (
    ref.kind === 'video' ||
    ref.kind === 'sponsors' ||
    ref.kind === 'vim' ||
    ref.kind === 'settings' ||
    ref.kind === 'pluginPage' ||
    ref.kind === 'user' ||
    ref.kind === 'classroom' ||
    ref.kind === 'terminal' ||
    ref.kind === 'usage' ||
    ref.kind === 'schedule' ||
    ref.kind === 'knowledge' ||
    // Single-agent settings page: the name already carries "who it is"; no extra path segment needs to be appended
    ref.kind === 'agentProfile' ||
    ref.kind === 'prompt' ||
    ref.kind === 'blank' ||
    ref.kind === 'draft'
  )
    return ''

  if (ref.kind === 'mind') return goalLabel ? goalLabel(ref.goalId) : ''
  // Agent tabs get no suffix: they are just called "agent", and goal ownership is expressed by
  // the tab group (multiple goals each open one, also called agent — the strip shows only the
  // current goal's set; an identical name when splitting two goals side by side is an accepted
  // trade-off).
  if (ref.kind === 'agentTeam') return ''
  if (ref.kind === 'local') {
    const i = Math.max(ref.path.lastIndexOf('/'), ref.path.lastIndexOf('\\'))
    return i > 0 ? ref.path.slice(0, i) : ''
  }
  // Workspace-internal file: the suffix is its directory in the workspace (`projectA/src`) — used to distinguish when two projects each have a README.md
  if (ref.kind === 'ws') {
    const i = ref.seg.lastIndexOf('/')
    return i > 0 ? ref.seg.slice(0, i) : ''
  }
  return nodePath(ref.nodeId)
}

/**
 * Which mode this document page should use right now (read preview / edit source).
 *
 * Defaults follow the document type (user's spec: **one page, mode switched by a left-side
 * button**):
 * - teaching documents, notes, and superdocs default to **read**; switching to edit mode
 *   expands the split-column preview automatically;
 * - local / workspace files: markdown, html, typst, tex have a real rendered reading view,
 *   default preview; DOCX/EPUB/PPTX go to their dedicated browsers; image / audio-video /
 *   PDF enter media preview; **other text files (txt / json / py / xml / csv etc.) default
 *   to the read-only browse-layer source view too**, so every plain-text file is annotated
 *   through the same browse selection path (switch to edit to modify the body);
 * - media (image / audio-video / PDF) enter media preview, with no source mode.
 *
 * empty = this body is empty right now (see emptyNote in LearnWorkspace): an empty note's
 * preview is blank, and the user opened it to write, so it defaults to the edit view, and the
 * preview button is grayed out as well. If the user has chosen a mode themselves (tab.view),
 * respect that — they just clicked read on an empty note, that was their choice.
 */
export function viewOf(tab: LearnTab, empty = false): DocView {
  // Super docs and classrooms are file-backed viewers; source editing always happens in the
  // underlying local file tab, so their viewer tab stays in preview even if an old state stored source.
  if (tab?.ref?.kind === 'super' || tab?.ref?.kind === 'classroom') return 'preview'
  if (tab.view) return tab.view
  // The new-file tab has no type yet: it is just a sheet of paper to write on, always entering the edit view
  if (tab.ref.kind === 'draft') return 'source'
  if (empty) return 'source'
  // Notes and teaching documents default to read: opening is for reading, switch to edit manually when needed (tab.view remembers the manual choice)
  if (tab.ref.kind === 'note') return 'preview'
  // Local and workspace files share one set of defaults: media enters media preview; the
  // DOCX/EPUB/PPTX dedicated pages each do read-only browsing in their own component; other
  // text (including txt/json/py/xml/csv without a renderer) opens the browse-layer source view
  // so it can be selected and annotated immediately.
  if (tab.ref.kind === 'local' || tab.ref.kind === 'ws') {
    const name = tab.ref.kind === 'local' ? tab.ref.path : tab.ref.seg
    if (isMediaFile(name)) return 'media'
    // DOCX opens editable: the user reported 2026-12-15 "it opens read-only, cannot edit".
    // "read-only first, then click the top-right once to enter edit" neither matches other
    // document tabs (txt goes straight to edit) in a dedicated editor, and easily collides with
    // the editor's own top bar (that button sits right under it).
    if (isDocxFile(name)) return 'source'
    // Other dedicated tabs (epub / pptx) are not LocalDoc's responsibility; still given preview so FileTabLayer can route them.
    if (hasDedicatedFileView(name)) return 'preview'
    // Markdown/html/typ/tex render normally; plain text renders verbatim in the browse layer.
    return 'preview'
  }
  return 'preview'
}

/** Open a tab: return as-is if it already exists (the caller handles activation), no duplicate, no order change */
export function openTab(tabs: LearnTab[], ref: TabRef, at: number): LearnTab[] {
  const id = tabKey(ref)
  return tabs.some((t) => t.id === id) ? tabs : [...tabs, makeTab(ref, at)]
}

/** Replace what a tab points to (note rename goes through it), keeping the view choice and creation time */
export function replaceTabRef(tabs: LearnTab[], from: TabRef, to: TabRef): LearnTab[] {
  const fromId = tabKey(from)
  const toId = tabKey(to)
  if (fromId === toId) return tabs
  let hit = false
  const next = tabs.map((t) => {
    if (t.id !== fromId) return t
    hit = true
    return { ...t, id: toId, ref: to }
  })
  return hit ? next : tabs
}

/** Ids of all tabs for one node (used when deleting a node or closing a teaching document) */
export function tabIdsOfNode(tabs: LearnTab[], nodeId: string): string[] {
  return tabs.filter((t) => tabNodeId(t.ref) === nodeId).map((t) => t.id)
}

/** Whether a tab is a real document (teaching document, note, superdoc, external file, and workspace-internal file) */
export function isDocumentTab(ref: TabRef): boolean {
  return (
    ref.kind === 'teach' ||
    ref.kind === 'note' ||
    ref.kind === 'super' ||
    ref.kind === 'local' ||
    ref.kind === 'ws' ||
    // A new-file tab counts as a document: it holds what the user is writing, so "close non-documents" should not sweep it away
    ref.kind === 'draft'
  )
}

/**
 * Whether a tab may switch to source edit mode: teaching documents, notes, superdocs, new
 * drafts, and non-media, non-PDF external files and workspace files are editable; other system
 * pages (settings, user center, usage, schedule, reading guide, mind map, exam copy, web, video,
 * plugin docs, sponsors list, etc.) are not editable.
 */
export function canTabSwitchToEdit(tab?: LearnTab | null): boolean {
  if (!tab) return false
  const ref = tab.ref as any
  const kind = ref?.kind ?? (tab as any).kind
  if (!kind) return false
  if (kind === 'teach' || kind === 'note' || kind === 'super' || kind === 'draft') {
    return true
  }
  if (kind === 'local') {
    const p = String(ref?.path ?? (tab as any).path ?? '').toLowerCase()
    return !isMediaFile(p) && !p.endsWith('.pdf') && !hasDedicatedFileView(p)
  }
  if (kind === 'ws') {
    const seg = String(ref?.seg ?? (tab as any).seg ?? '').toLowerCase()
    return !isMediaFile(seg) && !seg.endsWith('.pdf') && !hasDedicatedFileView(seg)
  }
  return false
}

/** Close mode in the context menu */
export type TabCloseMode =
  | 'self'
  | 'left'
  | 'right'
  | 'others'
  | 'all'
  | 'unrelated'
  | 'children'
  | 'parents'
  | 'nonDocs'
  | 'force'
  | 'forceOthers'

/**
 * Context-menu labels.
 */
export const TAB_CLOSE_LABEL: Record<TabCloseMode, string> = {
  self: '关闭',
  left: '关闭左侧',
  right: '关闭右侧',
  others: '关闭其他',
  all: '全部关闭',
  unrelated: '关闭无关联',
  children: '关闭子级',
  parents: '关闭父级',
  nonDocs: '关闭非文档',
  force: '关闭（强制）',
  forceOthers: '关闭其他（强制）',
}

/**
 * Close a batch of tabs and decide which one to activate afterward.
 *
 * Landing rules match vscode: look **right** first for the nearest surviving tab, left only
 * when nothing remains on the right. "Close all" naturally lands on null (none left). When the
 * closed batch does not include the current tab, it stays unchanged — closing others must not
 * swap the one being read.
 *
 * `preferVisible` is a correction from the goal's tab group (see visibleTabs in groups/goals):
 * tab entities all live in the groups, but the strip only draws the "public + current goal"
 * set — the physical order therefore holds many **tabs invisible on the strip**. If the landing
 * were picked by physical order, it would land on a tab absent from the strip; the upper layer
 * retargeting after it would turn the current goal away, and the whole strip's tabs would swap
 * to another set at once, looking like "the whole group was closed". With it passed, the landing
 * is first picked among the visible batch by the same right-left rule; when the whole group is
 * invisible, it **does not land on any hidden tab** — a blank tab is added as the landing point
 * (see below). Without it, pure physical behavior is kept (programmatic close and similar cases).
 */
export function closeTabs(
  tabs: LearnTab[],
  id: string,
  mode: TabCloseMode,
  active: string | null,
  closingIds?: string[],
  preferVisible?: (t: LearnTab) => boolean,
): { tabs: LearnTab[]; active: string | null } {
  const idx = tabs.findIndex((t) => t.id === id)
  if (idx < 0) return { tabs, active }
  const closing = new Set<string>()
  if (closingIds && closingIds.length > 0) {
    for (const cid of closingIds) closing.add(cid)
  } else if (mode === 'all') {
    for (const t of tabs) closing.add(t.id)
  } else if (mode === 'self' || mode === 'force') {
    closing.add(tabs[idx].id)
  } else if (mode === 'left') {
    for (let i = 0; i < idx; i++) closing.add(tabs[i].id)
  } else if (mode === 'right') {
    for (let i = idx + 1; i < tabs.length; i++) closing.add(tabs[i].id)
  } else if (mode === 'nonDocs') {
    for (const t of tabs) if (!isDocumentTab(t.ref)) closing.add(t.id)
  } else {
    for (const t of tabs) if (t.id !== id) closing.add(t.id)
  }
  // Rule 1: a pinned tab can only be closed directly by itself (its own close button / its own
  // context-menu "close"); indirect close modes do not affect it.
  // Rule 2: close others (:tabo / mode === 'others') does not close the topology outline tab
  // (the outline is the resident group anchor structure; tabo does not act on / close it).
  for (const t of tabs) {
    // Settings and knowledge are global resident app pages: no close mode (self, force, all) may take them away
    if (t.ref.kind === 'settings' || t.ref.kind === 'knowledge') {
      closing.delete(t.id)
      continue
    }
    if (isTabPinned(t) && ((mode !== 'self' && mode !== 'force') || t.id !== id)) {
      closing.delete(t.id)
    }
    if (mode === 'others' && t.ref.kind === 'outline' && t.id !== id) {
      closing.delete(t.id)
    }
  }
  const keep = tabs.filter((t) => !closing.has(t.id))
  if (active && keep.some((t) => t.id === active)) return { tabs: keep, active }
  const anchor = mode === 'all' ? 0 : idx
  const rest = tabs.map((t, i) => ({ t, i })).filter((x) => !closing.has(x.t.id))
  // Pick the landing among the "visible" batch first: right if visible there, left only when the right has none.
  let landing: { t: LearnTab; i: number } | undefined
  if (preferVisible) {
    const shown = rest.filter((x) => preferVisible(x.t))
    landing = shown.find((x) => x.i >= anchor) ?? shown.filter((x) => x.i < anchor).pop()
    if (!landing && rest.length > 0) {
      /*
       * The invisible fallback also does not land: whatever remains in this group are tabs
       * hidden by other goals; bringing any one forward is "stepping back to another tab group"
       * — the user would have to close them one by one, endlessly. Instead add one blank tab as
       * the landing point: hidden ones stay asleep (not activated, not entering the strip), and
       * remain as-is when switching to their goal. "Close all" does not reach here (rest is
       * empty): the landing falls back to settle — blank added for a single group, group closed
       * for multiple groups.
       *
       * Before adding, check whether this group already has a new tab: **one strip has exactly
       * one** (see openInGroup); use it as the landing point, do not add a second.
       */
      const existingBlank = keep.find((t) => t.ref.kind === 'blank')
      if (existingBlank) return { tabs: keep, active: existingBlank.id }
      const blank = makeBlankTab()
      return { tabs: [...keep, blank], active: blank.id }
    }
  }
  landing = landing ?? rest.find((x) => x.i >= anchor) ?? rest[rest.length - 1]
  return { tabs: keep, active: landing ? landing.t.id : null }
}

/** Close several tabs by id (used when a node is deleted; the landing switches only when the current one was deleted) */
export function closeTabsByIds(
  tabs: LearnTab[],
  ids: string[],
  active: string | null,
): { tabs: LearnTab[]; active: string | null } {
  const doomed = new Set(ids)
  if (!doomed.size) return { tabs, active }
  const keep = tabs.filter((t) => !doomed.has(t.id))
  if (active && !doomed.has(active)) return { tabs: keep, active }
  const rest = tabs.map((t, i) => ({ t, i })).filter((x) => !doomed.has(x.t.id))
  const firstIdx = tabs.findIndex((t) => doomed.has(t.id))
  const landing = rest.find((x) => x.i >= firstIdx) ?? rest[rest.length - 1]
  return { tabs: keep, active: landing ? landing.t.id : null }
}

/* ---------- Tab dragging and switching ---------- */

/**
 * Reorder tabs by the given id order.
 *
 * The passed ids are the **order wished for after dragging**, and they may not align with the
 * current list: the list computed mid-drag may miss an id (e.g. another tab just opened
 * elsewhere in the same frame) or carry an id that no longer exists (just closed). So the
 * "current list" is the source of truth — recognized ones go first in the new order, unmentioned
 * ones follow in the original order, unrecognized ones are ignored outright. This way no
 * snapshot in any frame makes a tab disappear or duplicate out of thin air.
 */
export function reorderTabs(tabs: LearnTab[], ids: string[]): LearnTab[] {
  const byId = new Map(tabs.map((t) => [t.id, t]))
  const out: LearnTab[] = []
  for (const id of ids) {
    const t = byId.get(id)
    if (!t || out.includes(t)) continue
    out.push(t)
  }
  for (const t of tabs) if (!out.includes(t)) out.push(t)
  // Pinned tabs always show at the front
  const pinnedAll = out.filter(isTabPinned)
  const unpinned = out.filter((t) => !isTabPinned(t))
  // The relative order of the two system-pinned tabs is fixed by the system: agent team before
  // outline; other pinned tabs (user-pinned documents) keep their original relative positions.
  return [...orderSystemPinnedTabs(pinnedAll, (t) => t.ref.kind), ...unpinned]
}

/**
 * Step one along the tab strip: delta is +1 / -1, and at the end it **wraps around** to the
 * other side (cyclic).
 *
 * Used by "hold right button and drag horizontally": dragging is continuous; if it stuck at
 * the end, the user would think dragging is broken. Returns null when there are no tabs
 * (nowhere to go).
 */
export function stepTab(tabs: LearnTab[], active: string | null, delta: number): string | null {
  if (!tabs.length) return null
  if (delta === 0) return active
  const i = tabs.findIndex((t) => t.id === active)
  // The current tab is not in the list (just closed): re-enter from the first / last
  if (i < 0) return delta > 0 ? tabs[0].id : tabs[tabs.length - 1].id
  const n = tabs.length
  return tabs[(((i + delta) % n) + n) % n].id
}

/** The tab's index on the strip; -1 when not found (used to determine the switch animation direction) */
export function tabIndex(tabs: LearnTab[], id: string | null): number {
  return id ? tabs.findIndex((t) => t.id === id) : -1
}

/**
 * The dragged item moves from from to to; how many pixels its **landing point** has shifted
 * from the original position (positive = right).
 *
 * widths is each tab's width measured at press time (order is the then-current tab order),
 * gap is the tab spacing. Why the measured copy rather than fresh measurement: neighboring
 * tabs keep yielding space during dragging, and the live-measured rect keeps moving; computing
 * from it would jitter back and forth (see drag sorting in TabBar).
 *
 * Landing = where it should sit on the left after reordering: moving right is the sum of the
 * widths of the tabs it crossed (each plus one spacing), moving left is the negative of that.
 * On the release frame it converts "the position under the finger" to the new landing; being
 * off by one slot snaps sideways (see settle in TabBar).
 */
export function dragSlotDelta(widths: number[], from: number, to: number, gap: number): number {
  if (to === from) return 0
  let sum = 0
  if (to > from) for (let i = from + 1; i <= to; i++) sum += (widths[i] ?? 0) + gap
  else for (let i = to; i < from; i++) sum += (widths[i] ?? 0) + gap
  return to > from ? sum : -sum
}

