/**
 * This file owns the IPC contract for the **announcement (local state of remote notices)** channel
 * group: NoticeSettings, the per-machine preferences and read list (machine-scoped, see
 * electron/storage/settings.ts).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Announcement (local state of remote notices) ---------- */

/**
 * Announcement state for **this machine** (global.yaml under appdata; machine-scoped, owned by no user).
 *
 * Why machine-scoped instead of user-scoped: an announcement is an app-level message (new release,
 * service change) and should not pop up again just because another account signs in on the same
 * machine. For the same reason, turning auto-show off applies to every user on this machine.
 *
 * Used by: electron/storage/settings.ts (read/write), electron/storage/ipc.ts (notice:get /
 * notice:set), preload's notice.*, and src/lib/notice.ts in the renderer.
 */
export interface NoticeTranslationEntry {
  /** Target language code this translation was produced for (e.g. en, zh-CN) */
  lang: string
  /** Fingerprint of the source title + content, used to invalidate stale translations */
  sourceHash: string
  title: string
  content: string
  updatedAt: number
}

export interface NoticeSettings {
  /** User preference: auto-show announcements on startup (default true = show on every launch) */
  autoShow: boolean
  /**
   * **App version** at the time the last auto-show decision was made.
   *
   * This is the criterion for 'force one popup after every update', deliberately **not** a boolean:
   * after installing a new version the current version necessarily differs from the stored one →
   * force one popup; once shown, the stored version catches up → no forcing on the next launch.
   * That gives 'always show after an update' without resetting the user's autoShow choice
   * (resetting a user choice is trading a side effect for an effect: users notice their setting
   * changing under them).
   */
  shownVersion: string
  /**
   * **Ids of announcements already read** (grow-only, last 200 kept).
   *
   * Its only job is the **red dot** in the top bar: lit while an unread announcement exists
   * (including ones that arrive during polling), off once everything is read. It does **not**
   * take part in the 'should I auto-show' decision — that only looks at shownVersion and autoShow
   * (see shouldAutoShow in src/lib/notice).
   *
   * Read means: the announcement was displayed in the popup (current tab), or the popup was closed
   * (by then the user had a chance to see it).
   */
  readIds: string[]
  /**
   * Persistent notice translations, keyed by `<notice id>::<target language>`.
   * Lets the announcement display in the current UI language without re-translating on restart.
   */
  translations?: Record<string, NoticeTranslationEntry>
}

