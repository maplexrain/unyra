/**
 * CSP injected into pages in the production build (loaded via file://).
 *
 * Why a separate file: it is the prerequisite for whether the sandbox can run, and getting it wrong
 * **does not error on screen** — it only blows up when the user says their first word to the AI and
 * the model calls execute for the first time, with a message like
 * "Evaluating a string as JavaScript violates the following Content Security Policy directive
 * because 'unsafe-eval' is not an allowed source of script". Keeping it here lets
 * scripts/agent-ops.test.ts assert on it directly; tightening it turns the test red immediately.
 *
 * Two directives **must** stay (they look "unsafe" but are how this app actually runs):
 * - script-src 'unsafe-eval': both host-side compileBody and new Function in the sandbox use it to
 *   compile model-written code into functions. Without it, **the packaged build's execute tool is
 *   completely unavailable** (hit this once).
 * - worker-src blob: the sandbox runs in a blob: Worker (see agent/sandboxWorker and tools'
 *   runInWorker); without it the Worker fails to load and execute is broken the same way.
 *
 * Everything else is genuine tightening: local resources only by default, network egress limited to
 * llm-proxy: (the only channel for AI requests); no remote scripts or stylesheets can load.
 *
 * img-src allows http(s) as of 2026-10-01: remote images inside documents (written by the user,
 * pasted in, or written by the tutor) are legitimate content — images are passive resources that
 * execute no script, and the script-src / connect-src tightening is unaffected. Local images do not
 * go through this: lib/docImages reads their bytes and embeds them as data URLs (a file: source does
 * not even match 'self', so allowing file: would open documents to read any local file).
 *
 * media-src allows media-relay:, data:, blob:, and http(s): video/audio are likewise passive media
 * that execute no script; besides hotlinked streams relayed through the main process'
 * media-relay://, embedded media in user documents, direct online video/audio links, TTS speech
 * synthesis, and local blob: / data: media streams all need to be allowed to play.
 *
 * unyra-plugin: is the read-only protocol for plugin assets/ (see plugin-assets.ts): cover art,
 * icons, and audio/video samples on the plugin config page come from there, so one entry each is
 * allowed in img-src / media-src / connect-src.
 *
 * moji-pdf: is the read-only protocol for the PDF source and pdf.js resources (cmap / standard
 * fonts) (see pdf-protocol.ts): pdf.js fetches these two kinds of resource by URL in a worker, and
 * the worker inherits the page's connect-src; without the allowlist it amounts to "all font resources
 * 404", and CJK documents without embedded fonts lose glyphs.
 *
 * moji-media: is the streaming protocol for local video / audio (see media-protocol.ts): a lesson
 * recording is hundreds of megabytes, so the player gets a Range-capable URL instead of a base64
 * copy read into memory upfront. media-src only — nothing else may fetch this scheme.
 *
 * frame-src allows blob: / data: for the built-in EPUB reader: ePub.js renders each chapter's XHTML
 * in an iframe, and chapter pages come from in-memory blob URLs; scripts are not executed
 * (allowScriptedContent: false).
 */
export const LOCAL_FILE_CSP =
  "default-src 'self'; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
  "worker-src 'self' blob:; " +
  "style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: https: http: unyra-plugin:; " +
  "media-src 'self' media-relay: moji-media: data: blob: https: http: unyra-plugin:; " +
  "frame-src 'self' blob: data:; " +
  "font-src 'self' data:; " +
  "connect-src 'self' llm-proxy: unyra-plugin: moji-pdf:;"
