/**
 * api 门面与 help 的口径：装配出来的组不一定在本层开放，三层组也必须枚举到叶子。
 *
 * 现场问题：work 的 help 列了 design，但 `typeof api.design === 'undefined'`；
 * 根因是 `mountedApiNames` 只枚举一层，design.component.list 没进 Worker 名单。
 */
import { describe, expect, it } from 'vitest'
import { buildApi } from '../src/agent/sandbox/api'
import { mountedApiNames, visibleApiNames, visibleGroupKeys } from '../src/agent/sandbox/apiNames'
import { renderRootHelp } from '../src/agent/sandbox/apiRegistry'
import type { SandboxOptions } from '../src/agent/sandbox/types'

describe('api 门面与 help 的开放口径', () => {
  it('三层组 design.component.* 会被递归枚举到叶子', () => {
    const { api } = buildApi({} as unknown as SandboxOptions, [])
    const names = mountedApiNames(api)
    expect(names).toContain('design.component.list')
    expect(names).toContain('design.component.get')
    expect(names).not.toContain('design.component.__help')
  })

  it('apiAllow 只放行本层，help 不再列 role 看不到的组', async () => {
    const { api } = buildApi({ apiAllow: ['design'] } as unknown as SandboxOptions, [])
    expect(visibleApiNames(api, ['design'])).toContain('design.component.list')
    expect(visibleApiNames(api, ['design'])).not.toContain('node.get')
    expect(visibleGroupKeys(api, ['design'])).toContain('design')
    expect(visibleGroupKeys(api, ['design'])).not.toContain('node')

    const help = renderRootHelp(visibleGroupKeys(api, ['design']))
    expect(help).toContain('- api.design —')
    expect(help).not.toContain('- api.node —')

    const res = (await (api.help as () => Promise<{ ok: boolean; help: string }>)()) as { ok: boolean; help: string }
    expect(res.ok).toBe(true)
    expect(res.help).not.toContain('- api.node —')
  })

  it('work 的 workflow 只读组会被装上并出现在可见名单里', () => {
    const { api } = buildApi(
      {
        apiAllow: ['workflow'],
        workflow: { list: () => [], get: () => null },
      } as unknown as SandboxOptions,
      [],
    )
    expect(visibleApiNames(api, ['workflow'])).toContain('workflow.list')
    expect(visibleGroupKeys(api, ['workflow'])).toContain('workflow')
  })
})
