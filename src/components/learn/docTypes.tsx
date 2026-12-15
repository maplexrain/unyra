import { AppWindow, Bot, BookOpen, Brain, CalendarClock, ChartColumn, FilePlus, FileText, Folder, FolderOpen, Globe, GraduationCap, HardDrive, Heart, ListTree, Loader2, MonitorPlay, NotebookPen, Package, Puzzle, Settings2, Terminal, UserRound, Users } from 'lucide-react'

/**
 * Visual identity for document types: one icon and one color per type.
 *
 * The tab bar and left resource explorer share this — the same thing looks the same in both
 * places, so users do not re-learn it ('the blue one' is a note on the tab and should be a
 * note in the sidebar too).
 *
 * Colors **do not follow theme variables**: type identity must stay constant; in dark or
 * pink themes, blue stays blue and purple stays purple, so color-based type recognition
 * stays stable. These colors use mid brightness, legible on both light and dark paper.
 */
export type DocKindKey =
  | 'teach'
  | 'note'
  | 'super'
  | 'exam'
  | 'outline'
  | 'local'
  | 'ws'
  | 'web'
  | 'video'
  | 'sponsors'
  | 'settings'
  | 'pluginPage'
  | 'user'
  | 'terminal'
  | 'usage'
  | 'schedule'
  | 'mind'
  // Single-agent settings page (kind = agentProfile): one per agent, same family as 'global agent' but a different icon
  | 'agentProfile'
  | 'prompt'
  | 'agentTeam'
  | 'blank'
  | 'draft'

const DOC_TYPE_COLOR: Record<DocKindKey, string> = {
  teach: '#4a8fd4', // Blue: teaching doc
  note: '#d9962e', // Amber: note
  super: '#a066d6', // Purple: super doc
  exam: '#c0563a', // Vermilion: exam (including its past sittings)
  outline: '#2e8b6e', // Pine green: structure page (knowledge topology of the whole goal)
  local: '#98928a', // Neutral gray: external file
  ws: '#7c8f4f', // Olive: internal workspace (project) file — clearly separated from the external-file gray
  web: '#2aa1b8', // Cyan: web page (built-in browser)
  video: '#5d6ac4', // Indigo: video study (experiment) — between web cyan and super-doc purple, clashing with neither
  sponsors: '#e11d48', // Rose red: sponsor list and acknowledgments
  settings: '#7c8698', // Blue-gray: system page (settings) — a different family from any study content
  pluginPage: '#8b5cf6', // Violet: plugin-controlled config page, distinct from system settings
  user: '#d97706', // Amber-orange: user center page
  terminal: '#10b981', // Emerald: terminal console (classic command-line green)
  usage: '#7c8698', // Blue-gray: system page (usage stats), same family and color as settings, different icon
  schedule: '#c47a3d', // Terracotta orange: schedule (time and appointments, clashing neither with vermilion exam nor amber note)
  mind: '#7c8698', // Blue-gray: system page (memory management), system-page family
  agentProfile: '#5a7fa8', // Blue-gray leaning cyan: single-agent settings (system-page family, but one glance apart from settings: this one belongs to 'a particular agent')
  prompt: '#8a6d3b', // Earth gold: built-in prompt (read-only archive, system-facing reference material like the settings page)
  agentTeam: '#6366f1', // Indigo-purple: agent team collaboration
  blank: '#8c8c8c', // Light neutral gray: blank tab
  draft: '#6f8fb0', // Mist blue: new file (the one not yet finalized, separated from the external-file gray)
}

/**
 * Blank-tab icon: a **blank paper** (outline and upper-right folded corner only, nothing drawn
 * inside).
 *
 * It used to be a '+' — users read it at first glance as a 'new button', but it is actually a
 * **tab**: clicking it only selects this page, creating nothing (the real new entry is the +
 * at the end of the tab bar). 'A paper with nothing on it' expresses 'this page is still
 * empty', matching semantics and behavior.
 *
 * Inside the paper, content lines are deliberately **omitted**: two dashed lines were tried,
 * but at 11px they blur into a few dots, looking like a 'list' or 'menu', even more like an
 * action button. The whitespace itself is what this icon says.
 *
 * Hand-drawn rather than taken from an icon library: lucide's File series all carry content
 * lines and have no 'blank' one, and this glyph's strokes must match the other 11px type
 * icons in thickness and weight. The class lets the tab bar add an unselected breathing hint
 * (see .moji-blank-glyph in workspace.css).
 */
function BlankPageGlyph({ size }: { size: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="moji-blank-glyph"
      aria-hidden="true"
    >
      {/* Paper outline + upper-right folded corner */}
      <path d="M3.6 1.9h5l3.8 3.8v8.4H3.6z" />
      <path d="M8.6 1.9v3.8h3.8" />
    </svg>
  )
}

/**
 * A type icon: a fixed 16px box (the tab's cell reserves the gap matching the close-key width;
 * the sidebar's cell aligns titles), icon 11px.
 */
export function DocTypeIcon({ kind, size = 11 }: { kind: DocKindKey; size?: number }) {
  const icon =
    kind === 'teach' ? (
      <BookOpen size={size} />
    ) : kind === 'note' ? (
      <NotebookPen size={size} />
    ) : kind === 'super' ? (
      <AppWindow size={size} />
    ) : kind === 'exam' ? (
      <GraduationCap size={size} />
    ) : kind === 'outline' ? (
      <ListTree size={size} />
    ) : kind === 'web' ? (
      <Globe size={size} />
    ) : kind === 'video' ? (
      <MonitorPlay size={size} />
    ) : kind === 'sponsors' ? (
      <Heart size={size} />
    ) : kind === 'settings' ? (
      <Settings2 size={size} />
    ) : kind === 'pluginPage' ? (
      <Puzzle size={size} />
    ) : kind === 'user' ? (
      <UserRound size={size} />
    ) : kind === 'terminal' ? (
      <Terminal size={size} />
    ) : kind === 'usage' ? (
      <ChartColumn size={size} />
    ) : kind === 'schedule' ? (
      <CalendarClock size={size} />
    ) : kind === 'mind' ? (
      <Brain size={size} />
    ) : kind === 'agentProfile' ? (
      <Bot size={size} />
    ) : kind === 'prompt' ? (
      <FileText size={size} />
    ) : kind === 'agentTeam' ? (
      <Users size={size} />
    ) : kind === 'blank' ? (
      <BlankPageGlyph size={size} />
    ) : kind === 'draft' ? (
      <FilePlus size={size} />
    ) : kind === 'ws' ? (
      // Files inside a workspace (project): a box shape, the same glyph as the 'new project' menu item
      <Package size={size} />
    ) : (
      <HardDrive size={size} />
    )

  return (
    <span
      aria-hidden="true"
      className="flex h-4 w-4 shrink-0 items-center justify-center"
      style={{ color: DOC_TYPE_COLOR[kind] }}
    >
      {icon}
    </span>
  )
}

/**
 * Web tab's type icon: a spinner while loading (same type color); the site favicon replaces the
 * globe once it arrives. Tab bar only (the explorer has no web row) — favicon and loading state
 * are this page's live info, see WebTabMeta.
 */
export function WebTabTypeIcon({ favicon, loading, size = 11 }: { favicon?: string; loading?: boolean; size?: number }) {
  if (loading) {
    return (
      <span
        aria-hidden="true"
        className="flex h-4 w-4 shrink-0 items-center justify-center"
        style={{ color: DOC_TYPE_COLOR.web }}
      >
        <Loader2 size={size} className="animate-spin" />
      </span>
    )
  }
  if (favicon) {
    return <img src={favicon} alt="" aria-hidden="true" className="h-3 w-3 shrink-0 self-center rounded-[3px]" />
  }
  return <DocTypeIcon kind="web" />
}

/**
 * A **directory** icon: folder shape + the same neutral gray. *
 * Directories **no longer carry a type color** (user decision): the directory row's job is
 * first to read as 'this is a folder holding things', distinguished at a glance from real
 * documents (type icons, each with its own type color) — a directory is always a folder
 * shape, always gray, and note / exam / super-doc directories no longer each take a color.
 * They still occupy the same 16px slot, so icons align when the two row types mix.
 */
const FOLDER_COLOR = '#98928a'

export function DocFolderIcon({ open = false, size = 12 }: { open?: boolean; size?: number }) {
  const shape = open ? <FolderOpen size={size} /> : <Folder size={size} />
  return (
    <span
      aria-hidden="true"
      className="flex h-4 w-4 shrink-0 items-center justify-center"
      style={{ color: FOLDER_COLOR }}
    >
      {shape}
    </span>
  )
}
