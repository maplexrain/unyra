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
    title: '欢迎来到节点宇宙',
    body: '节点宇宙是学习目标的知识全景空间：文档、目录、文件、网页、视频、归纳卡、试卷、超级文档与课堂都能摆在这张画布上并自由连线。教学期间展示的是模拟数据，退出后自动恢复你的真实空间；随时按 Esc 或点击「跳过教学」即可退出。',
  },
  {
    selector: '[data-tour="palette"]',
    title: '从底部栏创建节点',
    body: '新建目标后，画布默认是一张空白宇宙。左下角的悬浮节点栏横排提供文档、文件、视频、目录、网页、归纳节点六个一级项；展开「文件」还能拖出试卷、超级文档、课堂、Markdown、TXT、Tex、Word 等真实文件。拖到空白处创建独立节点，拖到卡片上建立从属连接；悬停可看每类节点的用途，最左侧的红旗按钮可插在任意位置作为定位标记。',
  },
  {
    selector: '[data-tour-node="entry-doc"]',
    title: '卡片即学习节点',
    body: '每张卡片代表一个学习实体：点击标题可在工作区打开阅读或编辑；按住卡片可自由拖拽摆位；右键卡片可唤出快捷菜单（设为入口、添加便条、重命名、删除等）。鼠标停在连线上会显示并高亮上下游节点，按 A 跳到上游、按 B 跳到下游。',
  },
  {
    selector: '[data-tour-node="group"]',
    title: '归纳卡与成员接入点',
    body: '当一个节点下的子节点较多时，可用归纳卡把同类节点收进来做视觉归纳。每行右侧的菱形是该成员自己的下游接入点：从这里拖线，连的是成员节点本身，归纳卡不接管连接；成员自己还有下级时，菱形会从空心变成实心。',
  },
  {
    selector: '[data-tour-node="file"]',
    title: '文件节点与资料沉淀',
    body: '文件节点绑定磁盘上的真实文件：空卡可以直接创建 Markdown / TXT / TeX / Word，也可以从磁盘选择已有文件；试卷、超级文档、课堂等也以文件节点承载。点击标题默认以预览模式打开，需要修改时再手动切到编辑，卡片下方会显示解析后的绝对路径。',
  },
  {
    selector: '[data-tour-node="exam"]',
    title: '随堂测试与考试记录',
    body: '试卷节点可挂载在知识点文档下检验学习成果。点击卡片右侧的「开始考试」即可开启独立考试窗口；每次作答都会在试卷节点下生成一份独立的作答记录文件（判分与错题讲解都写在里面），卡面只显示共几题、作答过几次。',
  },
  {
    selector: '[data-tour-node="superdoc"]',
    title: '超级文档交互组件',
    body: '超级文档支持嵌入富交互式 HTML/JS 实验与沙盒仿真（如网络协议时序模拟、算法动态演练）。连线挂载在文档下，让抽象理论变成可动手操作的具象实验；打开后也可以切到源码视图编辑 HTML。',
  },
  {
    selector: '[data-tour-node="video"]',
    title: '视频与拓展学习资源',
    body: '视频节点支持选集联动与分段笔记。在底部节点栏拖入「视频」卡，填入视频链接或 BV 号即可绑定；确认后卡面显示视频信息，还可以在它下面继续挂载文档与笔记展开学习。',
  },
  {
    selector: '[data-tour="minimap"]',
    title: '小地图全景导航',
    body: '左上角为缩略小地图：当学习体系规模逐渐扩大时，点击或拖动小地图视野框即可快速穿梭定位，随时掌握全图脉络。',
  },
  {
    selector: '[data-tour="controls"]',
    title: '画布辅助工具组',
    body: '右下角工具组支持视口缩放、切换直线/曲线连线风格、撤销操作、一键适应全图居中，以及用「排列方式」菜单在分层折叠和纯密铺之间切换并重排。把鼠标停在连线上会显示上下游节点，按 A 跳到上游、按 B 跳到下游；想重温本教学，随时点击最右侧的问号。',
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
            {t('跳过教学')}
          </button>
          <span className="flex-1" />
          {step > 0 && (
            <button
              type="button"
              onClick={() => setStep(step - 1)}
              className="rounded-lg border border-line px-2.5 py-1 text-[11.5px] text-ink-soft transition hover:bg-line/50"
            >
              {t('上一步')}
            </button>
          )}
          <button
            type="button"
            onClick={() => (last ? onClose() : setStep(step + 1))}
            className="rounded-lg bg-ink px-3 py-1 text-[11.5px] font-medium text-paper transition hover:bg-ink-strong"
          >
            {last ? t('完成') : t('下一步')}
          </button>
        </div>
      </div>
    </div>
  )
}
