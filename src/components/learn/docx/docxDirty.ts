/** The one part of `DocumentChange` we care about: the source marker. */
export interface DocxChangeLike {
  readonly source?: 'load' | 'refresh' | 'recovery'
}

/**
 * In a `change` event, events carrying a source are load / refresh / restore, not user edits.
 * The library also emits a load event on first open; treating it as an edit made the tab dirty
 * as soon as it opened.
 */
export function isUserDocxChange(change: DocxChangeLike): boolean {
  return change.source === undefined
}
