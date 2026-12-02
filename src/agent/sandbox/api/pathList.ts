/**
 * 顶层函数 `api.pathlist()`：应用相关路径清单。
 *
 * 本身不持有任何路径：取值一律委托 pathRegistry 的名册（每个 resolver 惰性现算），
 * 上下文 `opts.paths()` 由宿主每轮填（用户根 / 当前目标 / 当前 agent）。
 * 结果做了公共前缀折叠，一份清单通常只花几十个 token。
 */
import { wrapApi } from '../wrap'
import { pathListOf, type PathListResult } from '../pathRegistry'
import type { SandboxCall, SandboxOptions } from '../types'

export function installPathList(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  wrapApi(
    api,
    'pathlist',
    (): PathListResult => {
      const ctx = opts.paths?.()
      if (!ctx) return { ok: false, error: '宿主没有提供路径上下文（这轮没有用户目录 / 目标 / agent）' }
      return pathListOf(ctx)
    },
    log,
  )
}
