/**
 * Source of the sandbox script.
 *
 * The real runtime code lives in sandboxRuntime.js (plain JavaScript); this file does one small
 * thing: inject the api name list, then hand it to tools to pack into a Blob for the Worker.
 *
 * Why not keep the runtime code in a template string: the browser parses that string as JS, and
 * once TypeScript syntax sneaks in (even just `let x: unknown`), the Worker throws a SyntaxError
 * as soon as it starts, with the error position pointing elsewhere. In a separate .js the
 * builder checks its syntax.
 */
import raw from './sandboxRuntime.js?raw'
import { buildSandboxHelp, exposedApiNames } from './sandbox/apiRegistry'

/**
 * apis available in the sandbox: **derived from apiRegistry**, no longer hand-copied.
 *
 * Adding one api only touches the registry: signature, usage, example, and exposure all live
 * there; this file, `__help()`, the system prompt's group index, and the settings page catalog
 * follow along.
 */
const API_NAMES = exposedApiNames()

/** Read-only list for probes and the settings page (identical to the copy in the Worker) */
export const SANDBOX_API_NAMES = API_NAMES

/** Pre-rendered help text: returned synchronously by the Worker-side `__help()`, with no host round-trip */
const API_HELP = buildSandboxHelp()

/** Full script ready to pass to new Blob([...]) */
export const SANDBOX_SOURCE = raw
  .replace('__API_NAMES__', JSON.stringify(API_NAMES))
  .replace('__API_HELP__', JSON.stringify(API_HELP))

