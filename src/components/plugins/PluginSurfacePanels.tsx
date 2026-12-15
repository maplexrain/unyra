/**
 * Popover host placed by plugins: attached to the top-right of the web page tab (the drop point
 * of `unyra.ui.surface.panel`).
 *
 * Why the host draws it rather than the plugin portaling itself: tabs are resident-mounted;
 * switching away only hides, does not unmount, so a plugin portal to body would keep floating on
 * top after switching away. Mounted here it hides along with the tab.
 *
 * The outer container is `pointer-events-none`: the popover area must not block page-wide
 * clicks; only the panel body takes over events.
 */
import { usePluginSurface, panelsOf, type PluginSurfaceId } from '../../lib/pluginSurface'

export function PluginSurfacePanels({ surface }: { surface: PluginSurfaceId }) {
  usePluginSurface()
  // The hover panel follows the toolbar button in size (see PluginSurfaceTools), and does not take the top-right corner
  const panels = panelsOf(surface).filter((p) => p.open && p.trigger !== 'hover')
  if (!panels.length) return null
  return (
    <div data-plugin-surface-panels={surface} className="pointer-events-none absolute inset-0 z-40 overflow-hidden">
      {panels.map((p) => {
        const Body = p.component
        const right = p.placement === 'right' ? 0 : 8
        const top = 8
        return (
          <div
            key={p.key}
            data-plugin-panel={p.key}
            className="pointer-events-auto absolute max-h-[calc(100%-16px)] overflow-hidden rounded-xl border border-line bg-card/98 shadow-lg backdrop-blur-sm"
            style={{ top, right, width: p.width ?? 320 }}
          >
            <Body />
          </div>
        )
      })}
    </div>
  )
}

export default PluginSurfacePanels
