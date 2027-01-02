/**
 * api.agent.list: the shared read-only roster for roles, returning id / name / bio;
 * built-in default bios are all present.
 */
import { describe, expect, it } from 'vitest'
import { buildApi } from '../src/agent/sandbox/api'
import { AGENT_ROLE_IDS, DEFAULT_AGENT_BIO } from '../src/agent/agentProfile'
import { listRegisteredAgents } from '../src/agent/agentListing'
import { DEFAULT_AGENT_SETTINGS } from '../src/agent/settings'

function bareOptions() {
  return {
    nodeId: () => null,
    resolveNode: () => ({ ok: false, message: '无节点' }),
    resolveDoc: () => ({ ok: false, message: '无文档' }),
    docOps: {
      read: () => '',
      write: () => ({ ok: true, content: '' }),
    },
    agent: { list: () => listRegisteredAgents(DEFAULT_AGENT_SETTINGS) },
  }
}

describe('api.agent.list', () => {
  it('返回全部内置声部的 id / 名称 / 简介', () => {
    const { api } = buildApi(bareOptions() as never)
    const group = api.agent as { list: () => { agents: Array<{ id: string; name: string; bio: string }>; count: number } }
    const result = group.list()
    expect(result.count).toBe(AGENT_ROLE_IDS.length)
    expect(result.agents.map((a) => a.id)).toEqual([...AGENT_ROLE_IDS])
    for (const agent of result.agents) {
      expect(agent.name.length).toBeGreaterThan(0)
      expect(agent.bio.length).toBeGreaterThan(0)
    }
    expect(result.agents.find((a) => a.id === 'tutor')?.bio).toBe(DEFAULT_AGENT_BIO.tutor)
  })

  it('内置简介不是同一句套话，各自能看出分工', () => {
    expect(new Set(AGENT_ROLE_IDS.map((id) => DEFAULT_AGENT_BIO[id])).size).toBe(AGENT_ROLE_IDS.length)
    expect(DEFAULT_AGENT_BIO.tutor).toContain('web research')
    expect(DEFAULT_AGENT_BIO.examiner).toContain('Exam writing')
  })

  it('agent.strategies / setStrategy 只在宿主提供时装配，并把选择原样交给设置气泡链路', async () => {
    const seen: unknown[] = []
    const { api } = buildApi({
      ...bareOptions(),
      agent: {
        list: () => listRegisteredAgents(DEFAULT_AGENT_SETTINGS),
        strategies: () => ({ role: [], work: [] }),
        setStrategy: async (selection: unknown, description?: string) => {
          seen.push({ selection, description })
          return { ok: true }
        },
      },
    } as never)
    const group = api.agent as {
      strategies: () => { ok: boolean; role: unknown[]; work: unknown[] }
      setStrategy: (selection: unknown, description?: string) => Promise<unknown>
    }
    expect(group.strategies()).toEqual({ ok: true, role: [], work: [] })
    await group.setStrategy({ role: { persona: 'adhd' } }, '更简洁')
    expect(seen).toEqual([{ selection: { role: { persona: 'adhd' } }, description: '更简洁' }])
  })
})
