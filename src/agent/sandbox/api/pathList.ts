/**
 * Top-level function `api.pathlist()`: list of app-related paths.
 *
 * It holds no paths itself: every value delegates to the pathRegistry roster (each resolver
 * recomputed lazily), and the context `opts.paths()` is filled by the host each round (user
 * root / current target / current agent). Returns **one whole text block**: a common prefix
 * on the first line, then one path per line with indentation showing parent-child directories;
 * a list usually costs only a few dozen tokens.
 */
import { wrapApi } from '../wrap'
import { pathListOf } from '../pathRegistry'
import type { SandboxCall, SandboxOptions } from '../types'

export function installPathList(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  wrapApi(
    api,
    'pathlist',
    (): string => {
      const ctx = opts.paths?.()
      if (!ctx) return 'error: host did not provide path context (no user dir / goal / agent this round)'
      return pathListOf(ctx)
    },
    log,
  )
}
