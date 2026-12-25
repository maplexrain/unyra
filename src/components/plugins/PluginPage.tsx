/**
 * A plugin page: a React region in the tab that the plugin controls entirely itself.
 *
 * The host does only three things: look up the component the plugin registered by pluginId +
 * pageId, give it a scrollable container, and catch render exceptions with an error boundary (a
 * broken plugin must not blank the whole workspace).
 */
import { Component, useSyncExternalStore, type ReactNode } from 'react'
import { Puzzle, TriangleAlert } from 'lucide-react'
import { pluginById, pluginPageOf, pluginRevision, subscribePlugins } from '../../lib/plugins'
import { t } from '../../i18n'

function usePluginRevision(): number {
  return useSyncExternalStore(subscribePlugins, pluginRevision, pluginRevision)
}

class PluginPageBoundary extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: '' }

  componentDidCatch(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[plugin page] render failed:', err)
    this.setState({ error: message })
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="m-6 flex items-start gap-2 rounded-xl border border-seal/30 bg-seal/5 p-4 text-[12px] leading-relaxed text-seal-deep">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" />
          <div>
            <div className="font-medium">{t('This plugin page failed to render')}</div>
            <div className="mt-1 font-mono text-[11px] text-ink-soft">{this.state.error}</div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export function PluginPage({ pluginId, pageId }: { pluginId: string; pageId?: string }) {
  usePluginRevision()
  const plugin = pluginById(pluginId)
  const page = pluginPageOf(pluginId, pageId)
  if (!page) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center p-8">
        <div className="max-w-[420px] text-center">
          <Puzzle size={26} className="mx-auto text-ink-faint" />
          <div className="mt-3 text-[14px] font-medium text-ink-strong">
            {plugin ? plugin.name : t('This plugin no longer exists')}
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-faint">
            {plugin && !plugin.active
              ? plugin.error || t('Plugin failed to load; fix its entry or re-enable it in Settings → Plugins.')
              : t('This plugin did not register a page.')}
          </p>
        </div>
      </div>
    )
  }
  const Page = page.component
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto">
      <PluginPageBoundary key={pluginId + ':' + (pageId ?? '')}>
        <Page />
      </PluginPageBoundary>
    </div>
  )
}
