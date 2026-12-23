/**
 * What this file owns: a few sandbox size caps — how long one orchestration runs, how long the
 * result returned to the model may be, and how many api calls to log at most.
 *
 * Why a separate file (instead of being dropped into execute or api): both files need these
 * numbers — api logging needs MAX_LOGGED_CALLS and MAX_RESULT_CHARS, execute needs the constants
 * and buildApi — putting the constants on either side would force a circular import. The numbers
 * themselves are independent of who uses them, so standing alone here is cleanest.
 */

/** Max time one sandbox run may take; terminate at the limit, so the UI does not freeze along with it */
export const DEFAULT_SANDBOX_TIMEOUT_MS = 15_000

/** Cap on the result returned to the model: enough to be useful, do not blow up context */
export const MAX_RESULT_CHARS = 64_000

/** Max number of api calls recorded in one orchestration (affects display only, not execution) */
export const MAX_LOGGED_CALLS = 40

/** How long after api.ask is shown, with **no user action at all**, it times out (any action renews it, see lib/userActivity) */
export const ASK_IDLE_TIMEOUT_MS = 25_000

/**
 * Hard deadline for the ask bubble: counted from when it is shown, not renewed by keyboard
 * input; paused while the hover is over the bubble (the user is filling it in, see askTimers
 * pause/resume in useAgent/toolRig).
 * The UI countdown bar and the host timer share this one number; it lapses once the time is up.
 * 25s keeps the user time to answer a blocking question without stalling an autonomous work
 * (the 15:56 feedback measured one ask blocking 60s in a 16m task).
 */
export const ASK_BUBBLE_TTL_MS = 25_000
