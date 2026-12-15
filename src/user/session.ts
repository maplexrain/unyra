import { getUser, setActiveUserScope } from './store'
import { readSessionFile, writeSessionFile } from '../lib/storage'

/**
 * Session and sign-in state.
 *
 * Local implementation: signing in means 'selecting one of this machine's users'; signing out
 * clears the session. There is no password — the data is all on the same computer anyway, and a
 * fake password would only create a false sense of security.
 *
 * The session lives in **appdata** (session.json), not the user data directory: it is volatile
 * state for 'who is using this machine right now', not data belonging to any one user. Switching
 * the data directory swaps the user list, but there is no need to kick the user offline for it.
 *
 * When the account system is integrated later:
 *   - extend signIn's arguments to credentials (e.g. { userId, password } or { token });
 *   - the remote side validates and returns the user and token; this layer only saves the
 *     session and sets the scope;
 *   - route guards are unchanged — they only care whether the user is signed in, independent of
 *     the credential form (see lib/route).
 */

export interface Session {
  userId: string
  signedInAt: number
}

/** In-memory session; maintained by signIn / signOut / restoreSession */
let current: Session | null = null

/* ---------- Persistence ---------- */

function normalizeSession(raw: unknown): Session | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.userId !== 'string' || !r.userId) return null
  return {
    userId: r.userId,
    signedInAt: typeof r.signedInAt === 'number' ? r.signedInAt : Date.now(),
  }
}

/* ---------- Sign in / sign out ---------- */

/**
 * Sign in: set the data scope and persist the session.
 * Returns the session object (for callers to read userId etc.).
 */
export async function signIn(userId: string): Promise<Session> {
  // Switch the scope first, so later reads and writes (lesson docs, AI settings, appearance) land in that user
  setActiveUserScope(userId)
  const session: Session = { userId, signedInAt: Date.now() }
  current = session
  await writeSessionFile(session)
  return session
}

/** Sign out: clear the session and scope — any later read or write degrades to the 'no user' state */
export async function signOut(): Promise<void> {
  current = null
  await writeSessionFile(null)
  setActiveUserScope(null)
}

/**
 * Restore the session at startup. If the session's user has been deleted (or the file is
 * corrupted), treat as signed out and clear the scope along the way, to avoid landing on the
 * wrong data.
 *
 * Must be called after bootstrapUsers(): validating the session needs the user list.
 */
export async function restoreSession(): Promise<Session | null> {
  const session = normalizeSession(await readSessionFile<unknown>())
  if (!session) {
    // Signed out: clear the scope, to avoid reusing the previous activeUserId and reading someone else's data
    setActiveUserScope(null)
    return null
  }
  if (!getUser(session.userId)) {
    await signOut()
    return null
  }
  setActiveUserScope(session.userId)
  current = session
  return session
}

/** Current session; null when signed out */
export function currentSession(): Session | null {
  return current
}

/** Whether currently signed in. Based on the in-memory session, to stay in sync with file reads and writes */
export function isSignedIn(): boolean {
  return current !== null
}

/*
 * Route guards (guardRoute / Route) have moved to src/lib/route.ts.
 */
