import { describe, expect, it } from 'vitest'
import { createExecuteTool } from '../src/agent/sandbox/execute'
import { clearRegisteredExecuteApiModules, registerExecuteApiModule } from '../src/agent/executeApi/registry'
import type { ExecuteApiModule } from '../src/agent/sandbox/core/contract'
import type { SandboxOptions, SandboxReply, SandboxRequest } from '../src/agent/sandbox/types'

const CTX = { nodeId: null, goalId: 'g1' }

function baseOptions(runSandbox: SandboxOptions['runSandbox']): SandboxOptions {
  return {
    nodeId: () => null,
    resolveNode: () => ({ ok: false, message: 'no node' }),
    resolveDoc: () => ({ ok: false, message: 'no doc' }),
    runSandbox,
  }
}

const echoModule: ExecuteApiModule = {
  id: 'test.echo',
  docs: [
    {
      key: 'echo',
      label: 'Echo',
      intro: 'Echo pack summary',
      usage: 'Echo pack usage',
      apis: [
        {
          name: 'say',
          full: 'echo.say',
          signature: 'echo.say(word)',
          summary: 'Echo one word',
          usage: 'Return the word with the service prefix.',
          example: "await api.echo.say('hi')",
        },
      ],
    },
  ],
  install(ctx) {
    const prefix = ctx.requireService<string>('echo.prefix')
    ctx.wrap('echo.say', (args) => ({ ok: true, text: prefix + String(args[0]) }))
  },
  restrictForeground(name) {
    if (name === 'echo.blocked') return { ok: false, content: 'ECHO_FOREGROUND_BLOCKED' }
    return null
  },
  foldResult(value) {
    if (value && typeof value === 'object') return { ...(value as Record<string, unknown>), folded: true }
    return value
  },
  toolPresentation() {
    return {
      description: 'CUSTOM_EXECUTE_DESCRIPTION',
      parameters: {
        type: 'object',
        properties: { description: { type: 'string' }, body: { type: 'string' } },
        required: ['description', 'body'],
      },
    }
  },
}

describe('execute API external business module contract', () => {
  it('mounts an external pack via apiModules/services with docs, help, folding and presentation override', async () => {
    let seen: {
      apiNames?: string[]
      rootHelp?: string
      helpText?: string
      blocked?: unknown
      apiHelp?: { root: string; groups: Record<string, string>; apis: Record<string, string> }
    } = {}
    const tool = createExecuteTool({
      ...baseOptions(async (req: SandboxRequest): Promise<SandboxReply> => {
        seen.apiNames = req.apiNames
        seen.rootHelp = req.rootHelp
        seen.apiHelp = req.apiHelp
        seen.helpText = String(await req.callApi('echo.say.__help', []))
        seen.blocked = await req.callApi('echo.blocked', [])
        const echoed = await req.callApi('echo.say', ['hi'])
        return { ok: true, value: echoed, ms: 1 }
      }),
      apiModules: [echoModule],
      services: { 'echo.prefix': 'svc:' },
      foreground: true,
    })

    expect(tool.description).toBe('CUSTOM_EXECUTE_DESCRIPTION')
    expect(tool.parameters).toMatchObject({ required: ['description', 'body'] })

    const result = await tool.run({ description: 'echo', body: '((api)=>{ return 1 })()' }, CTX)
    expect(result.ok).toBe(true)
    expect(result.content).toContain('svc:hi')
    expect(result.content).toContain('"folded":true')
    expect(seen.apiNames).toContain('echo.say')
    expect(seen.rootHelp).toContain('Echo pack summary')
    expect(seen.apiHelp?.groups.echo).toContain('Echo pack usage')
    expect(seen.apiHelp?.apis['echo.say']).toContain('echo.say(word)')
    expect(seen.helpText).toContain('echo.say(word)')
    expect(seen.blocked).toMatchObject({ ok: false, content: 'ECHO_FOREGROUND_BLOCKED' })
  })

  it('supports process-wide registration and clears it for isolation', async () => {
    registerExecuteApiModule({
      id: 'test.global',
      docs: [
        {
          key: 'echo',
          label: 'Echo',
          intro: 'Echo pack summary',
          usage: 'Echo pack usage',
          apis: [
            {
              name: 'global',
              full: 'echo.global',
              signature: 'echo.global()',
              summary: 'Global echo',
              usage: 'Return a global marker.',
              example: 'await api.echo.global()',
            },
          ],
        },
      ],
      install(ctx) {
        ctx.wrap('echo.global', () => ({ ok: true, text: 'global' }))
      },
    })
    let called = false
    const tool = createExecuteTool({
      ...baseOptions(async (req) => {
        called = true
        const value = await req.callApi('echo.global', [])
        expect(req.apiNames).toContain('echo.global')
        return { ok: true, value, ms: 1 }
      }),
    })
    try {
      const result = await tool.run({ description: 'global', body: '((api)=>{ return 1 })()' }, CTX)
      expect(called).toBe(true)
      expect(result.ok).toBe(true)
      expect(result.content).toContain('global')
    } finally {
      clearRegisteredExecuteApiModules()
    }
  })
})
