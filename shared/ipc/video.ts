/**
 * This file owns the IPC contract for the **video learning (experimental)** channel group: results of
 * video:fetch and video:openStream (see electron/video-net.ts).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Video learning (experimental) ---------- */

/**
 * video:fetch result: one read-only GET issued by the main process on behalf of a source plugin.
 *
 * How it differs from web:fetch: the plugin may declare Referer / Cookie headers, because most
 * platform APIs reject requests without them (403). That is exactly why it is a **separate
 * channel**: web:fetch's three self-imposed limits (no credentials) exist for code the agent
 * writes, while a source plugin is installed by the user and carries a different trust level.
 * Size and time limits still apply (see electron/video-net).
 *
 * Used by: electron/video-net.ts (video:fetch), preload's video.fetch, and src/video/registry
 * (a plugin's ctx.fetch).
 */
export type VideoApiFetchResult =
  | { ok: true; status: number; finalUrl: string; body: string }
  | { ok: false; error: string }

/**
 * video:openStream result: the **relay URL** of a media stream.
 *
 * The renderer registers the plugin's stream URL and headers with the main process and gets back a
 * `media-relay://<id>/stream?u=<encoded>` relay URL. A `<video>` element cannot set request
 * headers while platform CDNs check Referer, so the main process's protocol handler (see
 * electron/media-relay.ts) injects them and forwards. **Stream URLs expire** (platform signatures
 * last a few hours), so registration happens before every playback: the URL is never persisted and
 * the transcript cache stores only the media id.
 *
 * Used by: electron/video-net.ts (video:openStream), preload's video.openStream, and
 * src/components/video/VideoStudyTab.
 */
export type VideoStreamOpenResult =
  | { ok: true; relayUrl: string }
  | { ok: false; error: string }

