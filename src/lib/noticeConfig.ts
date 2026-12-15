/**
 * The single configuration point for remote notices.
 *
 * Why its own file: the notice URL (the HTTPS URL after deploying to GitHub Pages)
 * should have one source of truth — scattered copies in request code, settings pages, and
 * docs mean changing the address requires searching the whole repo, and a missed copy
 * shows up as 'some entry reads the old address', which is hard to trace. lib/notice.ts
 * reads from here; a literal address must not appear anywhere else.
 *
 * How the address is obtained (full steps in docs/notice.md):
 * 1. Notice publishing repo: `maplexrain/unyra-notice` (**separate from** the app source
 *    repo; reasons in the doc);
 * 2. The repo holds `.github/workflows/deploy.yml` (template in docs/notice-repo/);
 * 3. In Settings → Pages, set Source to GitHub Actions;
 * 4. Run the workflow once manually, and Pages gives `https://<account>.github.io/unyra-notice/notice.json`;
 * 5. Fill this URL into DEFAULT_NOTICE_URL below, or override it with an env var at
 *    build time.
 */

/**
 * Default notice URL.
 *
 * The publishing repo is `maplexrain/unyra-notice` (public), and the Pages address has
 * this shape: `https://<account>.github.io/<repo>/notice.json`. Change this line when
 * swapping to your own account / repo.
 */
const DEFAULT_NOTICE_URL = 'https://maplexrain.github.io/unyra-notice/notice.json'

/**
 * Build-time overridable notice URL: `VITE_NOTICE_URL=... npm run build`.
 *
 * Why this slot exists: someone forking and maintaining their own copy needn't touch
 * source; injecting one env var in CI is enough. The value is replaced by vite.config.ts's
 * define into the literal (`__NOTICE_URL_ENV__`) at build time — the renderer runs in a
 * browser environment and can't read process.env, so injection is the only way (same
 * pattern as __APP_VERSION__).
 */
const fromEnv = typeof __NOTICE_URL_ENV__ === 'string' ? __NOTICE_URL_ENV__.trim() : ''

/** Effective notice URL; empty string means unconfigured (notice feature off overall, see lib/notice.ts) */
export const NOTICE_URL: string = fromEnv || DEFAULT_NOTICE_URL

/**
 * Timeout for one notice request, in milliseconds.
 *
 * The main process's web:fetch has its own hard 20s limit (see electron/web-core.ts);
 * this tightens it to 8s: the notice is a 'grab it along the way' on the startup path,
 * and its slowness shouldn't make the user wait — on timeout treat this as no notice and
 * retry next launch.
 */
export const NOTICE_TIMEOUT_MS = 8000

/**
 * Cache-busting parameters for the notice request.
 *
 * GitHub Pages serves static files with `Cache-Control: max-age=600` (10 min) by default,
 * with a possible CDN in between. Only a query string that differs every time on the URL
 * guarantees 'after changing the notice, it's visible on next launch' without waiting
 * for cache expiry. The cost is one real fetch per launch — fetched once at startup, no
 * polling, which is acceptable (see the requirement 'don't force notice refresh via
 * high-frequency polling').
 */
export function noticeUrlForRequest(now: number = Date.now()): string {
  if (!NOTICE_URL) return ''
  const sep = NOTICE_URL.includes('?') ? '&' : '?'
  return `${NOTICE_URL}${sep}_=${now}`
}
