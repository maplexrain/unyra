/**
 * This file owns the full set of sidebar **category-folder** parts. Previously there were three
 * kinds of collapsible things, each drawn separately: top-level sections (goals / favorites /
 * local files / recent), directory rows in trees (docs / workspace), and favorite group rows —
 * the same-depth indentation, trailing counts, right-side action buttons, and expand animation did
 * not align. Now all come from here:
 *
 * - `Section` top-level section: wide-spaced uppercase title row + arrow + count + action-button
 *   slot (SectionAction);
 * - `FolderRow` directory row in a tree: folder icon whose open/closed follows state + title +
 *   count (CountBadge) + trailing slot + arrow — favorite groups / node docs / workspace dirs share
 *   this one row type;
 * - `Indent` one level of indent: ml + the thin line on the left; every tree level and inside
 *   favorite groups uses it, so the same depth always shares the same left edge;
 * - `Collapse` the collapse animation (0fr→1fr grid transition) and `CountBadge` count badge,
 *   shared by both folder kinds.
 *
 * Customization is via slots: Section's `action`, FolderRow's `trailing` each take a trailing
 * button. Behavior (click to toggle, context menu, drag) is supplied by the caller — this only
 * owns 'what the folder looks like'.
 */
import { ChevronRight } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { DocFolderIcon } from '../docTypes'
import { chipJson, type ChipPayload } from '../../../lib/chipSyntax'

/**
 * The expand / collapse animation.
 *
 * Uses grid-template-rows 0fr → 1fr: this is the **only** way to transition content of unknown
 * height — height 0 → auto cannot be animated, and pre-measuring means either hard-coding (wrong
 * once content changes) or reading layout every frame. The inner overflow-hidden + min-h-0 clips the
 * content.
 *
 * On collapse the subtree **stays mounted** (just clipped to 0 height), in exchange for animation
 * both directions; when a tree grows to hundreds of nodes this may become a burden, and then switch
 * to 'unmount after the collapse animation finishes'.
 * inert: the clipped part must not be Tab-selectable.
 */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const [rendered, setRendered] = useState(open)
  if (open && !rendered) {
    setRendered(true)
  }

  return (
    <div
      className={
        'grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows] duration-220 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ' +
        (open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')
      }
      style={{ contain: 'paint' }}
      inert={!open}
    >
      <div className="min-h-0 overflow-hidden">{rendered ? children : null}</div>
    </div>
  )
}

/** Trailing count badge: see at a glance how many entries are in this level, no need to expand and count (same style for folder rows and section headers). */
export function CountBadge({ n }: { n: number }) {
  return <span className="shrink-0 rounded bg-line/70 px-1.5 py-px text-[10px] leading-4 text-ink-faint">{n}</span>
}

/**
 * One indent level: every tree level (child node / document / workspace / past exams) and the
 * members of a favorites group are wrapped in it.
 * The thin line on the left shows what this level sits under; the same depth therefore always
 * shares the same left edge — a row in a favorites group and a same-level row in the tree are indented exactly alike.
 */
export function Indent({ children }: { children: ReactNode }) {
  return (
    <div className="ml-2 border-l border-line pl-1">{children}</div>
  )
}

/**
 * Top-level section: the collapsible wrapper for goals / favorites / local files / recent. The
 * title row is a full-row button (click the title to toggle); the right `action` slot holds the
 * entries for this kind (new goal / new group / open local file), all rendered with SectionAction.
 */
export function Section({
  title,
  count,
  open,
  onToggle,
  action,
  children,
}: {
  title: string
  count: number
  open: boolean
  onToggle: () => void
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="mb-1">
      <div className="group flex items-center gap-1 px-3 py-1">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-1 text-left text-[12.5px] font-medium tracking-wide text-ink-soft uppercase transition moji-press hover:text-ink"
        >
          {/* Single arrow rotates (in step with Collapse's height animation); no hard switch between two icons. */}
          <ChevronRight
            size={13}
            className={
              'shrink-0 transition-transform duration-220 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ' +
              (open ? 'rotate-90' : '')
            }
          />
          <span className="truncate">{title}</span>
          <span className="shrink-0 text-[11.5px] font-normal text-ink-faint normal-case">{count}</span>
        </button>
        {action}
      </div>
      <Collapse open={open}>{children}</Collapse>
    </section>
  )
}

/**
 * Action button on the right of a section title row. The three sections previously drew their
 * own variants (6px, 20px, persistent, hover-only); now unified into one: it appears on
 * hovering the section title row (slot stays put, only fades in, the row does not shake), and
 * appears on keyboard focus too.
 *
 * `always` + `large` are reserved for the learning-goals button (per the user's request):
 * creating a goal is the most frequent action in this column; hiding it would force the user to
 * guess that it only appears when the mouse sweeps over the title row — it must stay visible,
 * one size larger than the other two, instantly recognizable as a button rather than part of the title row.
 */
export function SectionAction({
  title,
  onClick,
  children,
  always = false,
  large = false,
}: {
  title: string
  onClick: () => void
  children: ReactNode
  /** Always visible (skips the opacity-0 → hover fade-in treatment) */
  always?: boolean
  /** One size larger (h-7 w-7, paired with a 16px icon) */
  large?: boolean
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={
        'flex shrink-0 items-center justify-center rounded-md transition hover:bg-line/70 hover:text-ink ' +
        (large ? 'h-7 w-7' : 'h-5 w-5') +
        (always ? ' text-ink-soft' : ' text-ink-faint opacity-0 focus-visible:opacity-100 group-hover:opacity-100')
      }
    >
      {children}
    </button>
  )
}

/**
 * A **directory row** in the tree: a favorites group, a node's 'documents', or each workspace
 * directory level, all share this row kind.
 * The folder icon shows its own open / closed state (distinct from document rows that carry a
 * type color); the count badge at the row end is persistent (drawn when countable; workspace
 * directories only get one after being listed once), and a rotating arrow at the far right
 * controls open / close — previously favorites groups had no such arrow and no height animation,
 * the laggard of the whole sidebar's animation presentation.
 */
export function FolderRow({
  label,
  hint,
  open,
  count,
  dropActive,
  revealKey,
  trailing,
  dragChip,
  onDragExtra,
  onClick,
  onMenu,
}: {
  label: string
  hint?: string
  open: boolean
  /** Number of entries in the directory; omit (not yet countable, e.g. a workspace directory not listed yet) to hide it. */
  count?: number
  /** Dragging something over this directory: the whole row lights up as the drop target. */
  dropActive?: boolean
  /** Target key for tab reveal (data-reveal); a directory row is not itself a tab target, usually omitted. */
  revealKey?: string
  /** Trailing slot: extra things beside the count badge (action buttons etc.; hover appearance is the caller's job). */
  trailing?: ReactNode
  /** Draggable reference out of the directory (workspace subdirectories can; favorites groups cannot). */
  dragChip?: () => ChipPayload | null
  /** Extra data at drag start (workspace rows use it to add a move/copy MIME entry). */
  onDragExtra?: (e: React.DragEvent<HTMLDivElement>) => void
  onClick: () => void
  onMenu?: (x: number, y: number) => void
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      title={hint}
      draggable={!!dragChip}
      onDragStart={(e) => {
        const p = dragChip?.()
        if (!p) return
        e.dataTransfer.setData('application/x-moji-chip', chipJson(p))
        e.dataTransfer.effectAllowed = 'copyMove'
        onDragExtra?.(e)
      }}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onClick()
      }}
      onContextMenu={
        onMenu
          ? (e) => {
              e.preventDefault()
              onMenu(e.clientX, e.clientY)
            }
          : undefined
      }
      data-reveal={revealKey}
      className={
        'flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1 pl-1.5 pr-1.5 transition moji-press ' +
        (dropActive ? 'bg-seal/10 ring-1 ring-seal/50' : 'hover:bg-line/40')
      }
    >
      <DocFolderIcon open={open} />
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{label}</span>
      {count != null && count > 0 && <CountBadge n={count} />}
      {trailing}
      <ChevronRight
        size={12}
        className={
          'shrink-0 text-ink-faint transition-transform duration-220 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ' +
          (open ? 'rotate-90' : '')
        }
      />
    </div>
  )
}
