/**
 * Onboarding tour for the node canvas: a full-screen overlay with an SVG cutout focus,
 * guiding the user step by step.
 *
 * Why an SVG mask instead of four divs pieced into a border: one black rect in the mask
 * "cuts out" the target while the surroundings are dimmed semi-transparently — the hole's
 * rounded corners, stroke, and following are all one shape's job, without fighting the
 * multi-layer hacks of box-shadow. Each step resolves one selector; when the target is
 * gone (e.g. no node on the canvas yet), the whole screen dims — no idle spin, no skipped
 * step.
 *
 * **All coordinates are computed relative to the canvas container** (fixed would have its
 * containing block hijacked by an ancestor with transform/backdrop-filter in this tree —
 * the card was once misplaced and clipped by the pane, a real past incident); the overlay
 * hangs on the canvas root and fills absolutely; when measuring the target the container
 * rect is subtracted, so both sides speak the same coordinate system.
 *
 * The hint card **follows the hole**:
 * - when the target is on the canvas left (e.g. the left node list), the card prefers the
 *   right side of the hole, never covers the left bar, and is never clipped by the top bar;
 * - when the target is at the lower-right (e.g. the controls toolbar), it prefers above;
 * - other nodes prefer below (switch above when below is short);
 * - cardRef measures the actual height dynamically, and strict clampX / clampY keep it
 *   within the container's safe margins, ruling out any clipping.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../../../i18n'

/** One tour step: if the selector resolves, cut out and focus it; otherwise dim the whole screen */
interface TourStep {
  selector?: string
  title: string
  body: string
}

const STEPS: TourStep[] = [
  {
    title: 'Welcome to the node universe',
    body: 'Node Universe is the knowledge panorama of your learning goal: documents, directories, files, web pages, videos, summary cards, exams, super docs, and classrooms can all live on this canvas and be freely connected. The tour shows mock data and restores your real space when you exit; press Esc or click "Skip tour" to leave anytime.',
  },
  {
    selector: '[data-tour="palette"]',
    title: 'Create nodes from the bottom bar',
    body: 'A new goal starts with a blank universe. The floating bar at the bottom left offers six top-level items — Document, File, Video, Directory, Web page, and Summary node; expanding File also reveals Exam, Super doc, Classroom, Markdown, TXT, Tex, and Word. Drop on empty canvas to create an independent node, or onto a card to connect it as a child. Hover an item to see what it is for, and use the red flag button on the far left to place a location marker anywhere.',
  },
  {
    selector: '[data-tour-node="entry-doc"]',
    title: 'Cards are learning entities',
    body: 'Each card is a learning entity: click its title to open it for reading or editing, drag the card to reposition it, and right-click for a quick menu (set as entry, add a note, rename, delete, and more). Hover an edge to highlight its upstream and downstream nodes; press A to jump upstream or B to jump downstream.',
  },
  {
    selector: '[data-tour-node="group"]',
    title: 'Summary cards and member ports',
    body: 'When a node has many children, a summary card gathers related nodes into one visual group. The diamond on the right of each row is that member\'s own downstream port: dragging from it connects to the member itself, not to the summary card; the diamond turns solid once the member has its own children.',
  },
  {
    selector: '[data-tour-node="file"]',
    title: 'File nodes and knowledge assets',
    body: 'A file node is bound to a real file on disk: a blank card can create Markdown / TXT / TeX / Word directly or pick an existing file, and exams, super docs, and classrooms are hosted as file nodes too. Clicking the title opens preview mode by default; switch to edit when needed. The resolved absolute path appears below the card.',
  },
  {
    selector: '[data-tour-node="exam"]',
    title: 'Quizzes and exam records',
    body: 'Attach an exam node under a knowledge document to check your progress. Click "Start exam" on the right of the card to open a separate exam window; each attempt creates its own attempt-record file under the exam node (with grading and mistake explanations), while the card only shows the question count and number of attempts.',
  },
  {
    selector: '[data-tour-node="superdoc"]',
    title: 'SuperDoc interactive labs',
    body: 'A super doc can embed rich interactive HTML/JS experiments and sandboxed simulations (such as network protocol timelines or algorithm walkthroughs). Connect it under a document to turn abstract theory into hands-on experiments; open it to switch to the source view and edit HTML.',
  },
  {
    selector: '[data-tour-node="video"]',
    title: 'Videos and learning media',
    body: 'A video node supports episode selection and timestamped notes. Drag a Video card from the bottom bar and enter a video URL or BV number to bind it; once confirmed the card shows video info, and you can attach documents and notes underneath to go deeper.',
  },
  {
    selector: '[data-tour="minimap"]',
    title: 'Mini-map panorama navigation',
    body: 'The top-left mini-map provides full-course navigation: as your knowledge network expands, click or drag the viewport box to fly across the canvas and stay oriented.',
  },
  {
    selector: '[data-tour="controls"]',
    title: 'Canvas control toolset',
    body: 'The bottom-right controls provide zoom, straight/curved edge style toggle, undo, fit to screen, and an Arrangement menu for switching between Layered fold and Dense pack and reflowing the graph. Hover an edge to reveal its upstream/downstream nodes; press A to jump upstream or B to jump downstream. To replay this tour, click the question mark on the far right anytime.',
  },
]

/** White padding around the target when cutting the hole: keep the stroke off the element edge */
const HOLE_PAD = 8
/** Minimum safe gap between the hint card, the hole, and the container edges */
const GAP = 16
/** Hint card width */
const CARD_W = 320
/** Estimated hint card height (fallback before measurement completes) */
const CARD_EST_H = 190

export function StructureTour({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0)
  /** **Container-relative** rect of the current target element; null when the target is absent (whole screen dimmed) */
  const [hole, setHole] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  /** Hint card landing point and height cap (container-relative) */
  const [card, setCard] = useState<{ x: number; y: number; maxH: number }>({ x: 160, y: GAP, maxH: 400 })
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLParagraphElement | null>(null)

  const measure = useCallback(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const base = wrap.getBoundingClientRect()
    const cardEl = cardRef.current
    const cardW = cardEl?.offsetWidth || CARD_W
    const cardH = cardEl?.offsetHeight || CARD_EST_H

    const clampX = (x: number) => Math.max(GAP, Math.min(x, base.width - cardW - GAP))
    const clampY = (y: number) => Math.max(GAP, Math.min(y, base.height - cardH - GAP))

    const sel = STEPS[step]?.selector
    const el = sel ? document.querySelector<HTMLElement>(sel) : null
    if (!el) {
      // Target absent: dim the whole screen, land the hint card in the canvas center
      setHole(null)
      setCard({
        x: clampX((base.width - cardW) / 2),
        y: clampY((base.height - cardH) / 2),
        maxH: Math.max(160, base.height - GAP * 2),
      })
      return
    }
    const r = el.getBoundingClientRect()
    const holeRect = {
      x: r.left - base.left - HOLE_PAD,
      y: r.top - base.top - HOLE_PAD,
      w: r.width + HOLE_PAD * 2,
      h: r.height + HOLE_PAD * 2,
    }
    setHole(holeRect)

    // Compute available space on all four sides
    const spaceBelow = base.height - (holeRect.y + holeRect.h) - GAP
    const spaceAbove = holeRect.y - GAP
    const spaceRight = base.width - (holeRect.x + holeRect.w) - GAP

    let targetX = holeRect.x + holeRect.w / 2 - cardW / 2
    let targetY = holeRect.y + holeRect.h + GAP

    // Smart placement decision:
    // 1. If the target is on the canvas left (e.g. the left node list palette or minimap) and the right side has room: prefer the right of the hole
    if (holeRect.x < base.width * 0.35 && spaceRight >= cardW) {
      targetX = holeRect.x + holeRect.w + GAP
      // If the hole is taller than the card, center-align; otherwise align to the hole top
      targetY = holeRect.h > cardH ? holeRect.y + (holeRect.h - cardH) / 2 : holeRect.y
    }
    // 2. If the target is at the lower-right (e.g. controls) and below is short: prefer above the hole
    else if (spaceBelow < cardH && spaceAbove >= cardH) {
      targetY = holeRect.y - cardH - GAP
      targetX = holeRect.x + holeRect.w / 2 - cardW / 2
    }
    // 3. General card: prefer below the hole
    else if (spaceBelow >= cardH) {
      targetY = holeRect.y + holeRect.h + GAP
      targetX = holeRect.x + holeRect.w / 2 - cardW / 2
    }
    // 4. Below is short: try above
    else if (spaceAbove >= cardH) {
      targetY = holeRect.y - cardH - GAP
      targetX = holeRect.x + holeRect.w / 2 - cardW / 2
    }
    // 5. Otherwise try the right or left side
    else if (spaceRight >= cardW) {
      targetX = holeRect.x + holeRect.w + GAP
      targetY = holeRect.y
    } else {
      targetX = holeRect.x - cardW - GAP
      targetY = holeRect.y
    }

    setCard({
      x: clampX(targetX),
      y: clampY(targetY),
      maxH: Math.max(160, base.height - GAP * 2),
    })
  }, [step])

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0
    }
  }, [step])

  useEffect(() => {
    // Double RAF: the first frame measures the base position, the second fine-tunes to pixel alignment after the DOM text expands
    let raf2: number | null = null
    const raf1 = requestAnimationFrame(() => {
      measure()
      raf2 = requestAnimationFrame(measure)
    })
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2 !== null) cancelAnimationFrame(raf2)
      window.removeEventListener('resize', measure)
    }
  }, [measure])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') setStep((s) => Math.min(s + 1, STEPS.length - 1))
      else if (e.key === 'ArrowLeft') setStep((s) => Math.max(0, s - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const last = step === STEPS.length - 1

  return (
    <div ref={wrapRef} className="absolute inset-0 z-40">
      <svg className="absolute inset-0 h-full w-full">
        <defs>
          <mask id="moji-tour-mask">
            <rect width="100%" height="100%" fill="#fff" />
            {hole && <rect x={hole.x} y={hole.y} width={hole.w} height={hole.h} rx="10" fill="#000" />}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(23,20,17,0.55)" mask="url(#moji-tour-mask)" />
        {hole && (
          <rect
            x={hole.x}
            y={hole.y}
            width={hole.w}
            height={hole.h}
            rx="10"
            fill="none"
            stroke="var(--color-seal, #a8432f)"
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />
        )}
      </svg>

      <div
        ref={cardRef}
        className="absolute flex flex-col rounded-xl border border-line bg-card p-3.5 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
        style={{ left: card.x, top: card.y, width: CARD_W, maxHeight: card.maxH }}
      >
        <div className="mb-1 flex shrink-0 items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-ink-strong">{t(STEPS[step].title)}</span>
          <span className="shrink-0 tabular-nums text-[10.5px] text-ink-faint">
            {step + 1} / {STEPS.length}
          </span>
        </div>
        <p
          ref={bodyRef}
          className="moji-scroll-thin min-h-0 flex-1 overflow-y-auto text-[12px] leading-relaxed text-ink-soft"
        >
          {t(STEPS[step].body)}
        </p>
        <div className="mt-3 flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-1.5 py-1 text-[11.5px] text-ink-faint transition hover:text-ink"
          >
            {t('Skip tour')}
          </button>
          <span className="flex-1" />
          {step > 0 && (
            <button
              type="button"
              onClick={() => setStep(step - 1)}
              className="rounded-lg border border-line px-2.5 py-1 text-[11.5px] text-ink-soft transition hover:bg-line/50"
            >
              {t('Back')}
            </button>
          )}
          <button
            type="button"
            onClick={() => (last ? onClose() : setStep(step + 1))}
            className="rounded-lg bg-ink px-3 py-1 text-[11.5px] font-medium text-paper transition hover:bg-ink-strong"
          >
            {last ? t('Done') : t('Next step')}
          </button>
        </div>
      </div>
    </div>
  )
}
