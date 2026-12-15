/**
 * In-app navigation location and guards.
 *
 * There is one gate: **login** (who is the current user on this machine).
 *
 * The guard is a pure function decided at render time (see App.tsx): even if somewhere
 * forgets to go through navigate, a protected page can't be reached. That's its only
 * reason to exist — take 'who can see what' out of 'who remembered to check'.
 */

export type Route = 'login' | 'learn'

/** Not logged in → login page; logged in → follow the target (the login page itself is unreachable) */
export function guardRoute(signedIn: boolean, target: Route): Route {
  if (signedIn) return target === 'login' ? 'learn' : target
  return 'login'
}
