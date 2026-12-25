/**
 * Shared "Show in File Manager" menu item for the resource explorer context menus.
 *
 * The item stays visible even when the row has no disk path: it renders disabled instead of
 * disappearing, and clicking it has no side effects.
 */
import { t } from '../../../i18n'

export interface RevealMenuItemProps {
  /** Absolute disk path to reveal; null when the row has nothing on disk. */
  path: string | null
  /** Called with the resolved path when the item is enabled and clicked. */
  onReveal: (path: string) => void
}

export function RevealMenuItem({ path, onReveal }: RevealMenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={!path}
      title={path ? undefined : t('This item has no file on disk')}
      onClick={() => {
        if (path) onReveal(path)
      }}
      className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[12px] text-ink transition hover:bg-line/60 disabled:pointer-events-none disabled:opacity-40"
    >
      {t('Show in File Manager')}
    </button>
  )
}
