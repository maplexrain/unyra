/**
 * Constant injected by vite.config.ts via define: the version from package.json.
 *
 * Injected rather than imported so package.json never ends up in the renderer bundle;
 * the version lives in exactly one place, so injection stays single-source and free.
 * Shown in the UI at Settings -> About.
 */
declare const __APP_VERSION__: string

/**
 * Constant injected by vite.config.ts via define: build-time notice URL override.
 *
 * Comes from the `VITE_NOTICE_URL` env var (empty string when unset). An empty string
 * means 'use the default URL in src/lib/noticeConfig.ts' - that default is the single
 * source of truth; this only decides whether to override it.
 */
declare const __NOTICE_URL_ENV__: string
