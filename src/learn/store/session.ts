/**
 * This file owns: the data directory prefix for the current user (`users/{uid}/`) — the
 * single piece of small state in the process.
 *
 * Why it lives in its own file: persist calls assets to relocate the resource directory,
 * and assets reads uid when building paths; importing each other on both sides would make
 * a cycle. The uid itself concerns only 'who is using it now', not who reads it; placing it
 * here breaks the cycle — **the variable still has only this one copy** (the module
 * singleton semantics cannot be duplicated in two places).
 *
 * Who writes: lib/boot.ts loads the user -> persist's hydrateLearnStore; who reads:
 * persist and assets.
 */

let docsUid: string | null = null

/** Data directory prefix for the current user (`users/{uid}/`); null when not signed in. */
export function currentDocsUid(): string | null {
  return docsUid
}

/** Change this when switching users (or signing out); a null uid means not signed in. */
export function rememberDocsUid(uid: string | null): void {
  docsUid = uid
}
