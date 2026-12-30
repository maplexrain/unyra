/**
 * Top-bar 'Plugins' button: on hover it lists all enabled plugins; clicking one opens its
 * page tab; plugin-registered commands appear as small entries below it, executed directly
 * on click.
 *
 * The button only reads the plugin manager, holding no plugin state; opening a tab is handed
 * in by the host through onOpenPage. It also registers onOpenPage with lib/pluginHost, for
 * the plugin's internal pages.open to use.
 *
 * Open/close timing goes through useHoverMenu (the same hook as the tools menu): it closes a
 * little after the pointer leaves, and the panel has a pt-1.5 landing area below the button.
 * Earlier it closed immediately on leave; combined with the entrance scale(0.97), moving the
 * pointer from button to panel briefly landed outside both, and the panel vanished — the feel
 * did not match the tools menu; the problem was all in this timing.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { Settings2 } from 'lucide-react'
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

/** Close this long after the pointer leaves: there is a pt-1.5 gap between button and panel (same as the tools menu) */
const HOVER_CLOSE_MS = 90
/** Exit duration, aligned with .moji-wipe-corner-out in index.css */
const PANEL_EXIT_MS = 160

function usePlugins(): number {
  return useSyncExternalStore(subscribePlugins, pluginRevision, pluginRevision)
}

function initial(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || 'P'
}

/**
 * Top-bar plugin glyph, redrawn for this button (not a stock icon): a rounded module with one
 * round tab on top and one inward notch on the right, i.e. a piece that plugs into a socket.
 */
function PluginGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" className="shrink-0">
      <path
        d="M4.6 4.6h1.5a1.9 1.9 0 0 1 3.8 0h1.5a2.1 2.1 0 0 1 2.1 2.1v.8a1.7 1.7 0 0 0 0 3.4v.2a2.1 2.1 0 0 1-2.1 2.1H4.6a2.1 2.1 0 0 1-2.1-2.1V6.7a2.1 2.1 0 0 1 2.1-2.1Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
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
    if (error) pluginToast(t('Plugin command failed: {0}', error))
  }

  return (
    <div className="no-drag relative shrink-0" {...wrapProps}>
      <button
        type="button"
        title={t('Plugins')}
        aria-label={t('Plugins')}
        aria-haspopup="menu"
        aria-expanded={open}
        {...buttonProps}
        className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-ink-soft transition-all hover:bg-line/60 hover:text-ink"
      >
        <PluginGlyph size={15} />
        <span className="text-[11px]">{t('Plugins')}</span>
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
              {t('Enabled plugins')}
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
                {t('No plugins enabled. Open Settings → Plugins, view the plugin folder, add uuid directories, then enable.')}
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
                  <span className="min-w-0 flex-1 truncate">{t('Manage plugins')}</span>
                  <span className="shrink-0 font-mono text-[9.5px] text-ink-faint">
                    {t('Settings → Plugins')}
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
