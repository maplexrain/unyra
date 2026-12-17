/**
 * Setting module center contract for the sandbox: `setting.set` is host-injected because it
 * must post a chat-channel bubble and apply after a visible delay; `list` / `search` read the
 * renderer-side registry directly.
 */
export interface SettingOps {
  /** Apply a setting module by stable id; posts the bubble first, applies ~500 ms later. */
  set: (id: string, patch: Record<string, unknown>, description?: string) => Promise<unknown>
}