/**
 * Buttons plugins place on the tool bar (the landing point for `unyra.ui.surface.toolButton`).
 *
 * The icon is an inline SVG string supplied by the plugin, injected into a 16px box via
 * `dangerouslySetInnerHTML`. Plugins already run in the app's renderer process, but the
 * string still had script and on* attributes stripped at registration under the same rule as
 * the highlight menu items (see pluginSurface.cleanIcon); DOM is not parsed a second time
 * here.
 *
 * Panels with `trigger: 'hover'` also render here: they pop out to the right of the button
 * with the same id, closing 180ms after the mouse leaves the button and card (same feel as
 * the annotation stats), and no longer occupy the top-right of the tab.
 */
import { useEffect, useRef } from 'react'
import type { ComponentType } from 'react'
import {
  panelsOf,
  setPanelOpen,
  usePluginSurface,
  toolButtonsOf,
  type PluginSurfaceId,
} from '../../lib/pluginSurface'

/** Wait this long after the mouse leaves the button and card before treating it as truly gone (crossing the gap in between should not make it flash out) */
const HOVER_GRACE_MS = 180

const RAIL_BTN =
  'flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-muted hover:text-ink'
const RAIL_BTN_ACTIVE = 'bg-accent-soft text-accent'

interface HoverToolProps {
  button: ReturnType<typeof toolButtonsOf>[number]
  panel: ReturnType<typeof panelsOf>[number]
}

function HoverTool({ button, panel }: HoverToolProps) {
  const timer = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current)
    },
    [],
  )

  const openNow = (): void => {
    if (timer.current !== undefined) {
      window.clearTimeout(timer.current)
      timer.current = undefined
    }
    setPanelOpen(panel.key, true)
  }

  const closeSoon = (): void => {
    if (timer.current !== undefined) return
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      setPanelOpen(panel.key, false)
    }, HOVER_GRACE_MS)
  }

  const Body: ComponentType = panel.component
  return (
    <div className="relative" onMouseEnter={openNow} onMouseLeave={closeSoon}>
      <button
        type="button"
        data-plugin-tool={button.key}
        title={button.title}
        aria-label={button.title}
        aria-pressed={button.active ? true : undefined}
        className={`${RAIL_BTN} ${button.active ? RAIL_BTN_ACTIVE : ''}`}
        onMouseEnter={openNow}
        onClick={() => button.onClick?.()}
      >
        <Icon svg={button.icon} />
      </button>
      {panel.open && (
        <div
          data-plugin-panel={panel.key}
          className="pointer-events-auto absolute left-full top-0 z-40 ml-2 flex max-h-[min(70vh,520px)] flex-col overflow-hidden rounded-xl border border-line bg-card/98 shadow-xl backdrop-blur-sm animate-in fade-in zoom-in-95 duration-150"
          style={{ width: panel.width ?? 340 }}
        >
          <Body />
        </div>
      )}
    </div>
  )
}

function Icon({ svg }: { svg?: string }) {
  if (!svg) return <span className="text-[11px] font-semibold">·</span>
  return <span className="pointer-events-none block h-4 w-4" dangerouslySetInnerHTML={{ __html: svg }} />
}

export function PluginSurfaceTools({ surface }: { surface: PluginSurfaceId }) {
  usePluginSurface()
  const buttons = toolButtonsOf(surface)
  if (!buttons.length) return null
  const hoverPanels = panelsOf(surface).filter((p) => p.trigger === 'hover')
  return (
    <div data-plugin-surface-tools={surface} className="flex flex-col items-center gap-1">
      {buttons.map((b) => {
        const hover = hoverPanels.find((p) => p.pluginId === b.pluginId && p.id === b.id)
        if (hover) return <HoverTool key={b.key} button={b} panel={hover} />
        return (
          <button
            key={b.key}
            type="button"
            data-plugin-tool={b.key}
            title={b.title}
            aria-label={b.title}
            aria-pressed={b.active ? true : undefined}
            className={`${RAIL_BTN} ${b.active ? RAIL_BTN_ACTIVE : ''}`}
            onClick={() => b.onClick?.()}
          >
            <Icon svg={b.icon} />
          </button>
        )
      })}
    </div>
  )
}

export default PluginSurfaceTools
