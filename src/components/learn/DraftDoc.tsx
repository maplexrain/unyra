/*
 * This file owns the edit view of the **new file** page: the body that has no landing spot or
 * type yet.
 *
 * Why it is its own component rather than reusing LocalDoc: everything in LocalDoc rests on
 * 'there is a real file on disk' — read once on open, write back to that file on save, external
 * change listener, media preview, relative image resolution. The new-file tab is the opposite:
 * **nothing on disk**, the body lives only in the draft store (learn/drafts, baseline empty doc),
 * and 'where to save' is answered by the user only at save time. Forcing it into LocalDoc would
 * sprout ifs everywhere; here only one thing is truly needed — an editing area.
 *
 * 'Unsaved' shows two ways on this page that look inconsistent but are **intentional**:
 * - the editor's lower-left always says 'unsaved': this body really has not landed on any file;
 * - the tab dot appears only after the **user actually typed** — it follows the draft store (see
 *   learn/drafts), and a blank draft with zero characters has nothing to lose, so closing it
 *   should not prompt for confirmation.
 */

import { FilePlus } from 'lucide-react'
import SourceEditor, { type SaveState } from './SourceEditor'
import { t } from '../../i18n'

interface Props {
  /** This body in the draft store (undefined if not a single character was typed). */
  draft?: string
  /** Tab id (used to persist the editor's undo-stack history). */
  tabId?: string
  /** Body font-size coefficient (shared with other documents via the same setting). */
  scale: number
  /** Write the change into the draft store; an empty string means 'back to unwritten', and that draft disappears on its own. */
  onDraft: (text: string) => void
  saving: boolean
  saveError?: string
  /** Save: this step chooses the path, filename and extension (see the draft branch of useDocSaveFlow). */
  onSave: () => void
}

export default function DraftDoc({ draft, tabId, scale, onDraft, saving, saveError, onSave }: Props) {
  const text = draft ?? ''
  /*
   * Only three states: saving / save failed / unsaved.
   * There is no 'saved' tier — this page exists only because there is no file yet; once saved, it
   * swaps on the spot into a local-file tab pointing at that file (see useDocSaveFlow), and this
   * component is gone.
   */
  const state: SaveState = saving ? 'saving' : saveError ? 'error' : 'dirty'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The header sentence is the only explanation on this page: it answers 'why ask me for a filename when saving'. */}
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-paper/70 px-3 py-1.5 text-[11.5px] text-ink-soft">
        <FilePlus size={13} className="shrink-0 text-seal" />
        <span className="min-w-0 flex-1 truncate">
          {t('Unsaved file: press Ctrl+S to choose path, name, and extension (default .txt); its type is fixed once saved')}
        </span>
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          className="shrink-0 rounded-md border border-line-strong px-2 py-0.5 text-[11px] text-ink-soft transition hover:border-seal hover:text-seal-deep disabled:opacity-40"
        >
          {saving ? t('Saving…') : t('Save…')}
        </button>
      </div>
      <SourceEditor
        value={text}
        onChange={onDraft}
        state={state}
        error={saveError}
        label={t('Untitled')}
        historyKey={tabId ? 'draft:' + tabId : undefined}
        scale={scale}
        // No recognizable suffix yet: plain text (which language gets highlighted is decided by the file name only after save)
        ext=""
        placeholder={t('Start writing…')}
      />
    </div>
  )
}
