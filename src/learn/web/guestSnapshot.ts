/**
 * Web page snapshot script: extract an already loaded page into a piece of **plain text**
 * and store it in the file node's `data.cachedContent` (see FileData in learn/v4/model).
 *
 * Why it exists: once a web node is created it should be **self-contained** — after the
 * topology diagram and node data are shared with someone else, on their side there may be
 * no network / the resource may have expired / the site may require login, yet this card
 * must not turn into an unopenable empty shell. So the snapshot travels with the node
 * instead of being saved as a separate local cache file.
 *
 * It takes "the passage the reader actually reads": article / main / [role=main] when
 * recognizable, otherwise body falls back (nav and footer come along, but that is still
 * better than empty). Length is capped at WEB_SNAPSHOT_LIMIT: node data goes into state.json
 * and persists, so one web snapshot must not drag the whole archive heavy.
 */

/** Max characters stored in one web snapshot (shared by both ends of this chain; change it here) */
export const WEB_SNAPSHOT_LIMIT = 60_000

/** Runs in the guest: returns readable plain text of the current page (empty string if unavailable) */
export function buildWebSnapshotScript(limit: number = WEB_SNAPSHOT_LIMIT): string {
  return `(() => {
  const root = document.querySelector('article') || document.querySelector('main') || document.querySelector('[role="main"]') || document.body;
  return root ? (root.innerText || '').slice(0, ${limit}) : '';
})()`
}
