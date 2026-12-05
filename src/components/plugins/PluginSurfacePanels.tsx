/**
 * 插件投放的浮层宿主：贴在网页页签右上角（`unyra.ui.surface.panel` 的落点）。
 *
 * 为什么由宿主画而不是插件自己 portal：页签是常驻挂载、切走只藏不卸的，
 * 插件 portal 到 body 就会在切走以后还浮在最上层。挂在这里就跟着页签一起藏。
 *
 * 外层容器 `pointer-events-none`：浮层区不能挡住整页的点击，只有面板本体接管事件。
 */
import { usePluginSurface, panelsOf, type PluginSurfaceId } from '../../lib/pluginSurface'

export function PluginSurfacePanels({ surface }: { surface: PluginSurfaceId }) {
  usePluginSurface()
  // hover 面板跟着工具条按钮长（见 PluginSurfaceTools），不占右上角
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
