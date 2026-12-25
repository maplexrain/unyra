/**
 * Fallback page shown when startup fails.
 *
 * The most common case is opening dist/index.html in a browser: the renderer cannot
 * reach the native bridge, so no file read/write is possible (see src/lib/native.ts).
 * An actionable hint is better than a blank white screen.
 */
import { t } from '../i18n'

export default function BootError({ error }: { error: unknown }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
      <div className="text-[14px] font-medium text-ink">{t('Failed to start the app')}</div>
      <p className="max-w-[420px] text-[12px] leading-relaxed text-ink-soft">
        {error instanceof Error ? error.message : String(error)}
      </p>
      <p className="text-[11px] text-ink-faint">{t('For the desktop app, start it with npm run electron:dev.')}</p>
    </div>
  )
}
