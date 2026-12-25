/**
 * Runtime logs on the plugin details page.
 *
 * The data source is the in-memory ring buffer from lib/pluginLogs: every unyra.log push
 * appends one entry; here we subscribe and show the latest 200 in reverse order. Cleared on
 * page refresh / app restart; not persisted.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { Eraser, ScrollText } from 'lucide-react'
import { t } from '../../i18n'
import {
  clearPluginLogs,
  pluginLogsOf,
  subscribePluginLogs,
  type PluginLogEntry,
} from '../../lib/pluginLogs'

const EMPTY: PluginLogEntry[] = []

function levelClass(level: PluginLogEntry['level']): string {
  if (level === 'error') return 'text-danger'
  if (level === 'warn') return 'text-warn-deep'
  if (level === 'debug') return 'text-ink-faint'
  return 'text-ink-soft'
}

export default function PluginRuntimeLogs({ pluginId }: { pluginId: string }) {
  const subscribe = useCallback((fn: () => void) => subscribePluginLogs(pluginId, fn), [pluginId])
  const snapshot = useCallback(() => pluginLogsOf(pluginId), [pluginId])
  const logs = useSyncExternalStore(subscribe, snapshot, () => EMPTY)

  return (
    <section className="rounded-xl border border-line bg-card/60 p-3.5">
      <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-seal-deep">
        <ScrollText size={14} />
        {t('Runtime logs')}
        <span className="text-[10px] font-normal text-ink-faint">{t('Memory only; cleared on restart')}</span>
        <button
          type="button"
          onClick={() => clearPluginLogs(pluginId)}
          disabled={!logs.length}
          className="ml-auto flex h-6 items-center gap-1 border-0 bg-transparent px-1 text-[10.5px] text-ink-faint transition hover:text-ink disabled:opacity-40"
          title={t('Clear logs')}
        >
          <Eraser size={11} />
          {t('Clear')}
        </button>
      </div>

      {!logs.length ? (
        <div className="text-[11px] text-ink-faint">{t('No logs yet. Entries appear here after the plugin calls unyra.log.')}</div>
      ) : (
        <div className="max-h-64 overflow-auto rounded-lg border border-line bg-paper">
          {logs
            .slice()
            .reverse()
            .map((entry) => (
              <div
                key={entry.seq}
                className="flex gap-2 border-b border-line/50 px-2.5 py-1.5 text-[10.5px] leading-relaxed last:border-b-0"
              >
                <span className="shrink-0 font-mono text-ink-faint">
                  {new Date(entry.at).toLocaleTimeString()}
                </span>
                <span className={'shrink-0 font-mono uppercase ' + levelClass(entry.level)}>
                  {entry.level}
                </span>
                <span className="min-w-0 whitespace-pre-wrap break-words font-mono text-ink-strong">
                  {entry.text}
                </span>
              </div>
            ))}
        </div>
      )}
    </section>
  )
}
