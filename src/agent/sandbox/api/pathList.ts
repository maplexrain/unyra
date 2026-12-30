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
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

export function installPathListModule(ctx: ApiModuleContext): void {
  const paths = ctx.service<NonNullable<SandboxOptions['paths']>>('paths')
  const { api, log } = ctx
  wrapApi(
    api,
    'pathlist',
    (): string => {
      const ctx = paths?.()
      if (!ctx) return 'error: host did not provide path context (no user dir / goal / agent this round)'
      return pathListOf(ctx)
    },
    log,
  )
}

/** Compatibility wrapper for existing callers/tests. */
export function installPathList(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installPathListModule(legacyApiModuleContext(api, opts, log))
}
