/**
 * What this file owns: the UserInfoOps host implementation for the sandbox type contract's
 * **userInfo (learner profile)** group (see user/fields and learn/agentOps).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are unchanged
 * and everything is re-exported verbatim through the src/agent/sandbox/types.ts facade, so
 * callers keep their import paths.
 */

/* ---------- userInfo: learner profile ---------- */

/**
 * Host implementation of userInfo.* (see user/fields and learn/agentOps).
 *
 * Why these apis exist: the profile was previously **embedded in the system prompt** — every
 * time it changed (the user edits their profile once), the whole prefix cache was invalidated,
 * while most rounds do not use any profile item at all. After switching to on-demand fetching,
 * the prompt is only goal-related; whether "this explanation should fit this person" is decided
 * by the tutor itself.
 *
 * get returns the copy for the model (**no avatar**, see profileForModel in user/fields); update
 * has **incremental** semantics: only the passed-in fields are written, the rest stay as-is.
 * setAvatar writes the avatar from a local image file; the profile field keeps only an `asset:`
 * URL, never a file path or base64.
 */
export interface UserInfoOps {
  /** Read the profile; returns { error } when there is no current user */
  get: () => unknown
  /** Incremental update; unrecognized fields and values that cannot be written are explained one by one (see coerceProfileValue in user/fields) */
  update: (patch: unknown) => unknown | Promise<unknown>
  /** Set the avatar from a local absolute path or @-alias image; returns the `asset:` URL, or { error } on failure */
  setAvatar: (ref: unknown) => unknown | Promise<unknown>
}

