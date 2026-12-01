/**
 * 顶栏「插件」按钮：悬停列出所有已启用的插件，点一项打开它的配置页页签。
 *
 * 按钮只读插件管理器，不持有插件状态；开页签的动作由宿主经 onOpenPage 传进来。
 * 悬停面板与按钮同属一个容器，鼠标从按钮移到列表不会闪断。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Puzzle } from 'lucide-react'
import { enabledPlugins, pluginRevision, subscribePlugins, type PluginStatus } from '../../lib/plugins'
import { t } from '../../i18n'

function usePlugins(): number {
  return useSyncExternalStore(subscribePlugins, pluginRevision, pluginRevision)
}

function initial(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || 'P'
}

function PluginRow({ plugin, onOpen }: { plugin: PluginStatus; onOpen: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onOpen}
      className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition hover:bg-line/50"
    >
      {plugin.cover ? (
        <img src={plugin.cover} alt="" className="h-6 w-6 shrink-0 rounded-[5px] object-cover" />
      ) : (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] border border-line bg-paper text-[10px] font-semibold text-ink-soft">
          {initial(plugin.name)}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-medium text-ink">{plugin.name}</span>
        <span className="block truncate text-[10.5px] text-ink-faint">
          {plugin.error
            ? plugin.error
            : plugin.summary[0] ?? plugin.description ?? plugin.id.slice(0, 8)}
        </span>
      </span>
      <span
        aria-hidden="true"
        className={
          'h-1.5 w-1.5 shrink-0 rounded-full ' +
          (plugin.active ? 'bg-ok' : plugin.enabled ? 'bg-warn' : 'bg-ink-faint/50')
        }
      />
    </button>
  )
}

export function PluginButton({ onOpenPage }: { onOpenPage: (pluginId: string, pageId?: string) => void }) {
  usePlugins()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  const list = enabledPlugins()

  return (
    <div
      ref={ref}
      className="no-drag relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        title={t('插件')}
        aria-label={t('插件')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-ink-soft transition-all hover:bg-line/60 hover:text-ink"
      >
        <Puzzle size={14} />
        <span className="text-[11px]">{t('插件')}</span>
      </button>

      {open && (
        <div
          role="menu"
          className="moji-in-soft absolute right-0 top-full z-[60] w-[236px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
        >
          <div className="px-2 pb-1 pt-1.5 text-[10px] font-medium tracking-[0.08em] text-ink-faint">
            {t('已启用的插件')}
          </div>
          {list.length ? (
            list.map((plugin) => (
              <PluginRow
                key={plugin.id}
                plugin={plugin}
                onOpen={() => {
                  setOpen(false)
                  onOpenPage(plugin.id, plugin.page?.id)
                }}
              />
            ))
          ) : (
            <div className="px-2 py-3 text-center text-[11px] leading-relaxed text-ink-faint">
              {t('还没有启用的插件。到「设置 → 插件」打开插件目录，放入 uuid 目录后启用。')}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
