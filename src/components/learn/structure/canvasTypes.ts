/**
 * Shared types and constants for the structure canvas: the common conventions every split
 * module (pointer hook, camera hook, renderers) must recognize. Only cross-module shared
 * types (gesture, context menu, unified-channel receipt) and constants for
 * pointer/camera/edge coarse filtering live here; renderer-private constants (icon strokes,
 * thumbnail window size) travel with their renderer.
 */

import type { NodeKind } from '../../../learn/v4/types'

/** Receipt shape of the unified channel (isomorphic to NodeResult; rejection must carry a human-readable message) */
export type ChannelResult = { ok: true; note?: string } | { error: string }

/** Channel actions that touch disk (file rename) return a Promise; pure store actions still return synchronously. */
export type ChannelReply = ChannelResult | Promise<ChannelResult>

/**
 * Left floating node list (palette): top-level items grouped by entity class; the file group
 * expands to concrete carriers. Entity-first: dropping onto empty space creates a real empty
 * entity via the unified channel, and the card derives from the store the moment it lands.
 *
 * Docs / videos are now top-level items (docs first); the file group holds only real file
 * entries: dropping on the canvas first creates the corresponding file under the goal
 * `files/` (Markdown / TXT / Tex / Word / super-doc HTML / classroom XML / exam XML), then
 * attaches the node to that URL; super docs / classroom / exams land in the file viewer via
 * `data.viewer`.
 */
export type PalettePreset =
  | 'superdoc'
  | 'classroom'
  | 'exam'
  | 'openbook'
  | 'markdown'
  | 'txt'
  | 'tex'
  | 'word'

export interface PaletteTopItem {
  key: string
  label: string
  kind: NodeKind
  /** One line in the hover tip: what this node is for (pops on the right when the pointer passes the list item) */
  hint: string
  /** Has sub-items: the row itself still drags out a plain node; the arrow toggles open/close */
  expandable?: boolean
}

export interface PaletteFileItem {
  key: string
  label: string
  kind: NodeKind
  preset?: PalettePreset
  /** One line in the hover tip: what this file type is for */
  hint: string
}

export const PALETTE_TOP: PaletteTopItem[] = [
  {
    key: 'doc',
    label: 'Doc',
    kind: 'doc',
    hint: 'Long-form explanations, notes, and summaries. Drop it on the canvas to create an empty document; agent writing and lessons live here with per-paragraph annotations.',
  },
  {
    key: 'file',
    label: 'File',
    kind: 'file',
    expandable: true,
    hint: 'A real file node tied to a file on disk; edits write directly to disk. Expand it to pick a concrete format (exam / super doc / classroom / Markdown / TXT / Tex / Word).',
  },
  {
    key: 'video',
    label: 'Video',
    kind: 'video',
    hint: 'Video and timeline notes. Import a local video, take notes while watching; notes follow timestamps and jump back when clicked.',
  },
  {
    key: 'directory',
    label: 'Folder',
    kind: 'directory',
    hint: 'A folder card for grouping nodes. Collect same-topic nodes in one place and expand them together, keeping large graphs tidy.',
  },
  {
    key: 'web',
    label: 'Web page',
    kind: 'web',
    hint: 'Attach a URL. Browse it in a tab and select text directly for marks and annotations without copying it into a local file.',
  },
  {
    key: 'group',
    label: 'Group node',
    kind: 'group',
    hint: 'Collect shared traits of several nodes into one card listing members and key points; members remain independent.',
  },
]

export const PALETTE_FILE_ITEMS: PaletteFileItem[] = [
  {
    key: 'exam',
    label: 'Exam',
    kind: 'file',
    preset: 'exam',
    hint: 'Answerable, gradable exam paper (.exam.xml). Authoring, taking, submitting, and grading all use one file; questions and attempt cache are stored separately.',
  },
  {
    key: 'openbook',
    label: 'Open-book exam',
    kind: 'file',
    preset: 'openbook',
    hint: 'Open-book fill-in paper (.open.exam.xml). Answers must be verbatim text from the learning materials; after starting, matching text in the materials is highlighted — click a blank first, then the highlighted text. No black shield and no screen-switch tracking.',
  },
  {
    key: 'superdoc',
    label: 'Super document',
    kind: 'file',
    preset: 'superdoc',
    hint: 'Single-file interactive handout (HTML) with charts, animations, and clickable demos in one page; ready to open with no other files.',
  },
  {
    key: 'classroom',
    label: 'Classroom',
    kind: 'file',
    preset: 'classroom',
    hint: 'Scene-based classroom (.lesson.xml). One scene per screen paced like a lecture—great for splitting a derivation into steps.',
  },
  {
    key: 'markdown',
    label: 'Markdown',
    kind: 'file',
    preset: 'markdown',
    hint: 'The most common text file (.md). Supports headings, lists, formulas, and code with instant edit/preview switching.',
  },
  {
    key: 'txt',
    label: 'TXT',
    kind: 'file',
    preset: 'txt',
    hint: 'Plain text (.txt) without formatting—great for quick notes, snippets, and drafts.',
  },
  {
    key: 'tex',
    label: 'Tex',
    kind: 'file',
    preset: 'tex',
    hint: 'LaTeX source (.tex). Edit source while viewing the rendered result—ideal for formula-heavy material.',
  },
  {
    key: 'word',
    label: 'Word',
    kind: 'file',
    preset: 'word',
    hint: 'Word document (.docx). Edit inline after import with formulas, charts, and layout preserved—good for formal deliverables.',
  },
]

/** Kinds of nodes allowed to drag out of the list (sub-items in the file group normalize to these too) */
export const PALETTE: NodeKind[] = ['doc', 'exam', 'video', 'directory', 'file', 'web', 'group']

/** Grid background dot spacing (world px): converted by the camera on pan/zoom, see the canvas root's backgroundImage */
export const GRID_PX = 28

/** Double-click focus target and zoom: the node rests at 40% of screen height, horizontally centered, zoomed to 140% */
export const FOCUS_ZOOM = 1.4
export const FOCUS_VERTICAL = 0.4

/**
 * Expansion margin for edge coarse filtering (world px).
 *
 * Coarse filtering uses the union of the two endpoint card rectangles, while the actual route
 * is a bezier / polyline that may bulge outside the rectangle. This margin must cover that
 * arc: too small and lines appear to break off at the viewport edge on large graphs; too
 * large and filtering is wasted. 120 is enough for the current detour radius (see routeOf in
 * structureView).
 */
export const EDGE_CULL_PAD = 120

export type Gesture =
  | { mode: 'pan'; startX: number; startY: number; camX: number; camY: number }
  | {
      mode: 'node'
      id: string
      grabX: number
      grabY: number
      origX: number
      origY: number
      moved: boolean
      /** Pressed on the title: if not dragged, open it on release */
      openTitle: boolean
      /** Summary-card row: pressed on this row; release opens the real node it points to */
      openMember?: string
      /** Multi-select group drag: original positions of this batch when pressed (including the pressed card); absent for single-select drag */
      group?: Array<{ id: string; x: number; y: number }>
    }
  | { mode: 'link'; from: string; fromKind: NodeKind; moved?: boolean }
  | {
      mode: 'palette'
      kind: NodeKind
      /** Client coordinates at press: distinguish click toggle from drag (a few pixels of jitter is not a drag) */
      startX: number
      startY: number
      /** Preset for file-group sub-items: decides title / suffix hint / viewer, without changing the node kind */
      preset?: PalettePreset
      /** Whether the pointer left the list: releasing without leaving = put it back, no node created */
      leftList?: boolean
      /** Whether the pointer moved over the list: a stationary click toggles the group */
      moved?: boolean
      /** When clicking a top-level group row (not dragged), tap its expand button on release */
      groupToggle?: string
    }
  | { mode: 'marquee'; startX: number; startY: number }
  | null

/** Common stroke for tool-group icons: 24×24, stroke 2, rounded caps — the same stroke language as KindIcon */
export const ICON_STROKE = {
  width: 14,
  height: 14,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
} as const

/** Context menu: pops near the pointer, acting on a node */
export interface MenuState {
  /** Canvas container internal coordinates (not clientX/clientY: the menu is absolute inside the container) */
  x: number
  y: number
  /** Container internal size at menu open: used to keep the menu inside the container and compute remaining height */
  w?: number
  h?: number
  uuid: string
  mode: 'actions' | 'note' | 'rename' | 'projectPath' | 'fileEdit'
}
