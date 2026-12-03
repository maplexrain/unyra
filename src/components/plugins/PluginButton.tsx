/**
 * 顶栏「插件」按钮：悬停列出所有已启用的插件，点一项打开它的页面页签；
 * 插件注册的命令以小字条目排在它下面，点一下直接执行。
 *
 * 按钮只读插件管理器，不持有插件状态；开页签的动作由宿主经 onOpenPage 传进来。
 * 它同时把 onOpenPage 注册给 lib/pluginHost，供插件内部的 pages.open 使用。
 *
 * 开合时序走 useHoverMenu（与工具菜单同一个钩子）：指针离开后延后一点再收，
 * 面板在按钮下方有一道 pt-1.5 的承接区。早先这里是「一离开就立刻关」，
 * 配上进场时 scale(0.97) 的缩放，指针从按钮划到面板的途中会短暂落在两者之外，
 * 面板就自己消失了——手感与工具菜单对不上，问题全在这条时序上。
 */
import { useEffect, useSyncExternalStore } from 'react'
import { Puzzle, Settings2 } from 'lucide-react'
import { useHoverMenu } from '../../lib/hoverMenu'
import {
  enabledPlugins,
  pluginRevision,
  runPluginCommand,
  subscribePlugins,
  type PluginStatus,
} from '../../lib/plugins'
import { pluginToast, setPluginPageOpener } from '../../lib/pluginHost'
import { saveTab } from '../settings/tabs'
import { t } from '../../i18n'

/** 指针离开后延后这么久再收：按钮与面板之间有一道 pt-1.5 的缝（与工具菜单一致） */
const HOVER_CLOSE_MS = 90
/** 退场时长，与 index.css 的 .moji-wipe-corner-out 对齐 */
const PANEL_EXIT_MS = 160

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

export function PluginButton({
  onOpenPage,
  onOpenSettings,
}: {
  onOpenPage: (pluginId: string, pageId?: string) => void
  onOpenSettings?: () => void
}) {
  usePlugins()
  useEffect(() => setPluginPageOpener(onOpenPage), [onOpenPage])
  const { open, setOpen, mounted, wrapProps, buttonProps, panelProps } = useHoverMenu({
    closeMs: HOVER_CLOSE_MS,
    exitMs: PANEL_EXIT_MS,
    buttonOpens: true,
  })
  const list = enabledPlugins()

  const runCommand = async (pluginId: string, commandId: string) => {
    setOpen(false)
    const error = await runPluginCommand(pluginId, commandId)
    if (error) pluginToast(t('插件命令执行失败：{0}', error))
  }

  return (
    <div className="no-drag relative shrink-0" {...wrapProps}>
      <button
        type="button"
        title={t('插件')}
        aria-label={t('插件')}
        aria-haspopup="menu"
        aria-expanded={open}
        {...buttonProps}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-ink-soft transition-all hover:bg-line/60 hover:text-ink"
      >
        <Puzzle size={14} />
        <span className="text-[11px]">{t('插件')}</span>
      </button>

      {mounted && (
        <div className="absolute right-0 top-full z-[60] w-[236px] pt-1.5">
          <div
            role="menu"
            className={
              'rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)] ' +
              panelProps.className
            }
          >
            <div className="px-2 pb-1 pt-1.5 text-[10px] font-medium tracking-[0.08em] text-ink-faint">
              {t('已启用的插件')}
            </div>
            {list.length ? (
              list.map((plugin) => (
                <div key={plugin.id}>
                  <PluginRow
                    plugin={plugin}
                    onOpen={() => {
                      setOpen(false)
                      onOpenPage(plugin.id, plugin.page?.id)
                    }}
                  />
                  {plugin.commands?.length ? (
                    <div className="mb-1 ml-8 mr-1 border-l border-line/60 pl-2">
                      {plugin.commands.map((command) => (
                        <button
                          key={command.id}
                          type="button"
                          role="menuitem"
                          title={command.description}
                          onClick={() => void runCommand(plugin.id, command.id)}
                          className="block w-full truncate rounded px-1.5 py-1 text-left text-[10.5px] text-ink-soft transition hover:bg-line/50 hover:text-ink"
                        >
                          {command.title}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))
            ) : (
              <div className="px-2 py-3 text-center text-[11px] leading-relaxed text-ink-faint">
                {t('还没有启用的插件。到「设置 → 插件」打开插件目录，放入 uuid 目录后启用。')}
              </div>
            )}
            {onOpenSettings && (
              <>
                <div className="my-1 h-px bg-line/60" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false)
                    saveTab('plugins')
                    onOpenSettings()
                    window.dispatchEvent(new CustomEvent('moji:switch-settings-tab', { detail: 'plugins' }))
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[11.5px] text-ink-soft transition hover:bg-line/50 hover:text-ink"
                >
                  <Settings2 size={13} className="shrink-0 text-seal" />
                  <span className="min-w-0 flex-1 truncate">{t('管理插件')}</span>
                  <span className="shrink-0 font-mono text-[9.5px] text-ink-faint">
                    {t('设置 → 插件')}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
