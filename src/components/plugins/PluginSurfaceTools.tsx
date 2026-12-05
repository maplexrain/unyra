/**
 * 插件投放在工具条上的按钮（`unyra.ui.surface.toolButton` 的落点）。
 *
 * 图标是插件给的内联 SVG 字符串，用 `dangerouslySetInnerHTML` 塞进 16px 的盒子里。
 * 插件本来就跑在本应用渲染进程里，但字符串在注册时仍按「划词菜单项」同一条规则
 * 去掉了 script 与 on* 属性（见 pluginSurface.cleanIcon），这里不再二次解析 DOM。
 *
 * `trigger: 'hover'` 的面板也在这里渲染：贴着同 id 的按钮向右弹出，鼠标离开按钮和
 * 卡片 180ms 后才收（与「注解统计」同一个手感），不再占用页签右上角。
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

/** 鼠标离开按钮与卡片之后再等这么久才算真离开（跨过中间空隙不该闪没） */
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
