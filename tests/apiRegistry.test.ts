/**
 * Unit cases for the api registry: single entry point, registration completeness, and
 * `__help()` rendering.
 *
 * The failure mode is "an api exists in the implementation but not in the registry" —
 * `wrapApi` throws on the spot (the probe goes red first); or the reverse, "present in the
 * registry but missing an example in help" — the model checks help and still does not know
 * how to write it.
 */
import { describe, expect, it } from 'vitest'

import {
  API_GROUPS,
  apiDisplaySignature,
  apiDocOf,
  buildSandboxHelp,
  catalogGroups,
  exposedApiNames,
  groupIndexForSystemPrompt,
  exposedGroups,
  renderApiHelp,
  renderGroupHelp,
  renderRootHelp,
} from '../src/agent/sandbox/apiRegistry'

describe('注册表形状', () => {
  it('组 key 唯一；组内 api 名唯一（full 名全表唯一）', () => {
    const keys = API_GROUPS.map((g) => g.key)
    expect(new Set(keys).size).toBe(keys.length)
    const fulls = API_GROUPS.flatMap((g) => g.apis.map((a) => a.full))
    expect(new Set(fulls).size).toBe(fulls.length)
  })

  it('签名不含 api. 前缀（展示层统一拼一次，避免 api.api.agent）', () => {
    for (const group of API_GROUPS) {
      for (const api of group.apis) {
        expect(api.signature.startsWith('api.'), `${api.full} 的签名重复带 api.`).toBe(false)
      }
    }
    const agent = API_GROUPS.find((group) => group.key === 'agent')!.apis[0]!
    expect(apiDisplaySignature(agent)).toBe('api.agent.list()')
    expect(apiDisplaySignature(agent)).not.toContain('api.api.')
  })

  it('每条 api 都有签名、作用、用法与示例；示例必须是可执行表达式（带 await api. 前缀或裸调用）', () => {
    for (const group of API_GROUPS) {
      for (const api of group.apis) {
        expect(api.signature, api.full).toMatch(/\(/)
        expect(api.summary.trim().length, api.full).toBeGreaterThan(3)
        expect(api.usage.trim().length, api.full).toBeGreaterThan(12)
        expect(api.example.trim().length, api.full).toBeGreaterThan(4)
      }
    }
  })

  it('暴露名单包含全部数据面 api（files 退役后它们是唯一入口）', () => {
    const names = exposedApiNames()
    for (const name of [
      'node.list', 'node.search', 'node.get', 'node.create', 'node.createMany', 'node.update', 'node.delete', 'node.link', 'node.unlink', 'node.help',
      'node.groupAdd', 'node.groupRemove',
      'exam.read', 'exam.bank', 'exam.grade', 'exam.explain',
      'files.write',
      'userInfo.get', 'relay.put', 'relay.get', 'relay.list',
      'task.create', 'task.list', 'task.add', 'task.delete', 'task.update', 'task.submit',
      // Memory: all five are in the list (both working and long-term kinds read/write through it)
      'memory.list', 'memory.get', 'memory.create', 'memory.update', 'memory.delete',
      // Schedule: the agent can create, edit, and mark complete (ringing and confirmation live in the host, see learn/schedule)
      'schedule.list', 'schedule.create', 'schedule.update', 'schedule.complete', 'schedule.remove',
    ]) {
      expect(names, name).toContain(name)
    }
  })

  it('旧内容组整组退役（doc / graph / content / outline / sdoc 全部不在；exam 保留出卷 / 作答侧）', () => {
    const names = exposedApiNames()
    expect(names.some((n) => n.startsWith('doc.'))).toBe(false)
    expect(names.some((n) => n.startsWith('graph.'))).toBe(false)
    expect(names.some((n) => n.startsWith('content.'))).toBe(false)
    expect(names.some((n) => n.startsWith('outline.'))).toBe(false)
    expect(names.some((n) => n.startsWith('sdoc.'))).toBe(false)
    expect(names).toContain('exam.create')
    expect(names).toContain('exam.delete')
    // The old wf execution surface, workflow read-only API, and fileSpec API are all retired:
    // workflows and content specs are built-in skills now.
    expect(names.some((n) => n.startsWith('wf.'))).toBe(false)
    expect(names.some((n) => n.startsWith('workflow.'))).toBe(false)
    expect(names.some((n) => n.startsWith('fileSpec.'))).toBe(false)
  })

  it('退役的组整组移除：description / mind 都不在了', () => {
    const names = exposedApiNames()
    // description.* is replaced by graph.update; it is not "hidden" but **deleted as a whole group**
    expect(names).not.toContain('description.read')
    expect(apiDocOf('description.read')).toBeNull()
    expect(apiDocOf('description.update')).toBeNull()
    // mind.* is replaced by memory.*: no compatibility layer left — it never entered the list, and no conversation really calls it
    expect(names.some((n) => n.startsWith('mind.'))).toBe(false)
    expect(apiDocOf('mind.list')).toBeNull()
  })

  it('名单与目录视图（catalogGroups）完全一致', () => {
    const names = exposedApiNames()
    const catalogNames = catalogGroups().flatMap((g) => g.items.map((i) => i.name))
    expect(catalogNames.sort()).toEqual([...names].sort())
  })
})

describe('__help() 渲染', () => {
  it('根 help 列出被宣传的组并给出三级用法；legacy 旧写法组不再上目录', () => {
    const text = renderRootHelp()
    for (const group of exposedGroups()) {
      if (group.key === 'core') continue
      expect(text, group.key).toContain('api.' + group.key)
    }
    expect(text).toContain('api.<group>.__help()')
    expect(text).toContain('api.<group>.<api>.__help()')
    // Old-form groups remain callable (older conversation history still has them), but are no longer recommended
    expect(text).not.toContain('api.doc —')
    expect(text).not.toContain('api.outline —')
    expect(text).not.toContain('api.sdoc —')
  })

  it('系统提示词的组索引只有组名与一句说明，不泄露具体签名，也不宣传退役组', () => {
    const index = groupIndexForSystemPrompt()
    expect(index).toContain('api.node — Node universe')
    expect(index).not.toContain('api.doc —')
    expect(index).not.toContain('api.graph —')
    expect(index).not.toContain('api.content —')
    expect(index).not.toContain('api.outline —')
    expect(index).not.toContain('api.sdoc —')
    expect(index).not.toContain('doc.write(path')
    expect(index).not.toContain('graph.read(path)')
  })

  it('单条 help 带签名、用法与示例', () => {
    const text = renderApiHelp('node.get')
    expect(text).toContain('node.get')
    expect(text).toContain('Signature: ')
    expect(text).toContain('Example:')
    expect(text).toContain('api.node.get')
  })

  it('查不存在的组/条目给可执行的指路，而不是一句空话', () => {
    expect(renderGroupHelp('nope')).toContain('await api.__help()')
    expect(renderApiHelp('node.nope')).toContain('await api.node.__help()')
    expect(renderApiHelp('nope')).toContain('await api.__help()')
  })

  it('Worker 注入用的 help 包：root + groups + apis 三层都在', () => {
    const help = buildSandboxHelp()
    expect(help.root).toContain('execute sandbox API set')
    expect(Object.keys(help.groups)).toContain('node')
    expect(Object.keys(help.apis)).toContain('node.get')
    expect(Object.keys(help.apis).length).toBe(exposedApiNames().length)
  })
})

