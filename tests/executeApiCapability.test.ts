/**
 * Execute API capability surface is composed per conversation context:
 * - built-in goal modules (relay/node/exam/... and learning policy) mount only when goalId is bound;
 * - a goal-less conversation gets generic modules and generic execute presentation;
 * - external modules can declare `requires: 'goal'` and obey the same rule.
 */
import { describe, expect, it } from 'vitest'
import { createExecuteTool } from '../src/agent/sandbox/execute'
import type { ExecuteApiModule } from '../src/agent/sandbox/core/contract'
import type { SandboxOptions, SandboxReply, SandboxRequest } from '../src/agent/sandbox/types'

function baseOptions(runSandbox: SandboxOptions['runSandbox']): SandboxOptions {
  return {
    nodeId: () => null,
    resolveNode: () => ({ ok: false, message: 'no node' }),
    resolveDoc: () => ({ ok: false, message: 'no doc' }),
    relay: () => ({ goalId: 'goal-1', book: {}, onChange: () => {} }),
    runSandbox,
  }
}

const goalOnlyPack: ExecuteApiModule = {
  id: 'test.goalOnly',
  requires: 'goal',
  docs: [
    {
      key: 'echo',
      label: 'Echo',
      intro: 'Echo pack',
      usage: 'Echo pack usage',
      apis: [
        {
          name: 'goalOnly',
          full: 'echo.goalOnly',
          signature: 'echo.goalOnly()',
          summary: 'Goal-only echo',
          usage: 'Only exists in goal sessions.',
          example: 'await api.echo.goalOnly()',
        },
      ],
    },
  ],
  install(ctx) {
    ctx.wrap('echo.goalOnly', () => ({ ok: true, text: 'goal-only' }))
  },
}

describe('execute API conversation capability context', () => {
  it('goal-bound sessions mount goal modules and learning presentation', async () => {
    let seen = { apiNames: [] as string[], rootHelp: '' }
    const tool = createExecuteTool({
      ...baseOptions(async (req: SandboxRequest): Promise<SandboxReply> => {
        seen = { apiNames: req.apiNames ?? [], rootHelp: req.rootHelp ?? '' }
        return { ok: true, value: null, ms: 1 }
      }),
      apiModules: [goalOnlyPack],
      capabilityContext: { conversationId: 'conv-goal', goalId: 'goal-1', groupId: 'grp-1', layer: 'role' },
    })

    expect(tool.description).toContain('learning data')
    const result = await tool.run({ description: 'probe', body: '((api)=>{ return 1 })()' }, { nodeId: null, goalId: 'goal-1' })
    expect(result.ok).toBe(true)
    expect(seen.apiNames.some((name) => name.startsWith('relay.'))).toBe(true)
    expect(seen.apiNames).toContain('echo.goalOnly')
    expect(seen.rootHelp).toContain('relay')
  })

  it('goal-less sessions omit goal modules and fall back to the generic presentation', async () => {
    let seen = { apiNames: [] as string[], rootHelp: '' }
    const tool = createExecuteTool({
      ...baseOptions(async (req: SandboxRequest): Promise<SandboxReply> => {
        seen = { apiNames: req.apiNames ?? [], rootHelp: req.rootHelp ?? '' }
        return { ok: true, value: null, ms: 1 }
      }),
      apiModules: [goalOnlyPack],
      capabilityContext: { conversationId: 'conv-free', goalId: null, groupId: null, layer: 'role' },
    })

    expect(tool.description).toContain('complete a task with the APIs open in this session')
    expect(tool.description).not.toContain('learning data')
    const result = await tool.run({ description: 'probe', body: '((api)=>{ return 1 })()' }, { nodeId: null, goalId: '' })
    expect(result.ok).toBe(true)
    expect(seen.apiNames.some((name) => name.startsWith('relay.'))).toBe(false)
    expect(seen.apiNames.some((name) => name.startsWith('node.'))).toBe(false)
    expect(seen.apiNames).not.toContain('echo.goalOnly')
    expect(seen.rootHelp).not.toContain('relay.put')
    // Generic modules are still mounted.
    expect(seen.apiNames.length).toBeGreaterThan(0)
  })

  it('independent group-only sessions stay goal-less for execute API purposes', async () => {
    let seen: string[] = []
    const tool = createExecuteTool({
      ...baseOptions(async (req: SandboxRequest): Promise<SandboxReply> => {
        seen = req.apiNames ?? []
        return { ok: true, value: null, ms: 1 }
      }),
      apiModules: [goalOnlyPack],
      capabilityContext: { conversationId: 'conv-group', groupId: 'grp-free', goalId: null, layer: 'role' },
    })
    const result = await tool.run({ description: 'probe', body: '((api)=>{ return 1 })()' }, { nodeId: null, goalId: '' })
    expect(result.ok).toBe(true)
    expect(seen.some((name) => name.startsWith('relay.'))).toBe(false)
    expect(seen).not.toContain('echo.goalOnly')
  })
})
