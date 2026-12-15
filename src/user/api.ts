import type { User, UserProfile } from './types'
import { createUser, getUser, listUsers, removeUser, updateUser } from './store'
import { signIn, restoreSession, signOut, type Session } from './session'

/**
 * User repository interface — reserved for a future account-system integration (remote API).
 *
 * Every method returns a Promise even though the current local implementation is synchronous:
 * swapping in an implementation such as `fetch(baseUrl + '/users', { headers: { Authorization: token } })`
 * later then requires no changes from callers (UserDialog / App).
 *
 * When integrating the remote side:
 *   1. Implement a UserRepo where remoteUserRepo sits below;
 *   2. Choose the implementation in userRepo() based on whether the user is signed in / has a
 *      server address configured.
 * Merging and syncing local and remote data is designed separately and not implemented yet.
 */

export interface UserRepo {
  list(): Promise<User[]>
  get(id: string): Promise<User | null>
  /** Create a user; the implementation decides whether to also make it the current user */
  create(profile?: Partial<UserProfile>): Promise<User>
  update(id: string, patch: Partial<UserProfile>): Promise<User | null>
  /** Delete a user; the last remaining user cannot be deleted */
  remove(id: string): Promise<boolean>
  /** Sign in: establish a session and set the data scope */
  signIn(id: string): Promise<Session>
  /** Sign out: clear the session and scope */
  signOut(): Promise<void>
  /** Restore a saved session; returns null if it is invalid */
  restore(): Promise<Session | null>
}

/** Local implementation: users live under `{root}/users/{uid}/`; scope switches take effect synchronously */
const localUserRepo: UserRepo = {
  list: async () => listUsers(),
  get: async (id) => getUser(id),
  create: async (profile) => createUser(profile),
  update: async (id, patch) => updateUser(id, patch),
  remove: async (id) => (await removeUser(id)) !== null,
  signIn: async (id) => signIn(id),
  signOut: async () => signOut(),
  restore: async () => restoreSession(),
}

/**
 * Return the repository implementation that should be used now.
 * Currently always the local one; the remote implementation can be returned here later based
 * on config / sign-in state.
 */
export function userRepo(): UserRepo {
  // Reserved: if (isSignedIn()) return remoteUserRepo(baseUrl, token)
  return localUserRepo
}
