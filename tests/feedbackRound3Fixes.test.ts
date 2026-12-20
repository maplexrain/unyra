/**
 * Regression coverage for the 2026-12-20 process-feedback pass:
 * work history digest + canonical receipt, tmp isolation/lookup receipts, fold pagination
 * metadata, same-URL source reuse, workflow UI labels/aliases, missing @files listing,
 * and non-blocking deliveryFrom fallback.
 */
import { describe, expect, it } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import { TMP_VALUE_MAX_CHARS, TmpVars, withTmpEntries } from '../src/lib/tmpStore'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import { buildApi } from '../src/agent/sandbox/api'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import { createV4NodeHost } from '../src/learn/v4/nodeHost'
import { foldNodes } from '../src/agent/sandbox/fold'
import { baseFileList } from '../electron/base/files'
import { createChatOps } from '../src/learn/ops/chat'
import type { ChannelMessage, Conversation } from '../src/agent/types'

function goalStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    activeGoalId: 'g1',
    goals: [{ id: 'g1', title: '高等数学', question: '高等数学', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
  } as LearnStore
}

describe('tmpStore isolation and miss reasons', () => {
  it('does not mutate the persisted entries object in place and reports never-set vs expired', () => {
    const original = { keep: { value: 'old', expiresAt: 0, createdAt: 1 } }
    let store = withTmpEntries(goalStore(), 'n1', original)
    const vars = new TmpVars({
      nodeId: 'n1',
      entries: original,
      onChange: (next) => {
        store = withTmpEntries(store, 'n1', next)
      },
    })
    vars.set('fresh', 'value')
    expect(original).toEqual({ keep: { value: 'old', expiresAt: 0, createdAt: 1 } })
    expect(store.tmp.n1.fresh.value).toBe('value')

    const timed = new TmpVars({
      now: () => 1000,
      entries: { gone: { value: 1, expiresAt: 500, createdAt: 1 } },
    })
    expect(timed.lookup('missing')).toEqual({ found: false, reason: 'never-set' })
    expect(timed.lookup('gone')).toEqual({ found: false, reason: 'expired' })
  })

  it('tmp.set / tmp.get receipts include chars, limit, and miss reason', async () => {
    let entries = {}
    const { api } = buildApi(
      {
        tmp: () => ({
          nodeId: 'n1',
          entries,
          onChange: (next: typeof entries) => {
            entries = next
          },
        }),
      } as unknown as SandboxOptions,
      [],
    )
    const tmp = api.tmp as {
      set: (input: unknown) => { ok: boolean; chars?: number; limit?: number }
      get: (key: string) => { found: boolean; value?: unknown; reason?: string }
    }
    const setRes = await tmp.set({ key: 'a', value: 'hello' })
    expect(setRes).toMatchObject({ ok: true, key: 'a', chars: 7, limit: TMP_VALUE_MAX_CHARS })
    expect(await tmp.get('a')).toMatchObject({ key: 'a', found: true, value: 'hello' })
    expect(await tmp.get('nope')).toMatchObject({ key: 'nope', found: false, reason: 'never-set' })
  })
})

describe('fold metadata and missing file listing', () => {
  it('fold note includes threshold, totalChars, shownRanges, and nextOffset', () => {
    const folded = foldNodes({ content: 'x'.repeat(7000) }) as { content: string }
    expect(folded.content).toContain('kept first 300 / last 100, not persisted')
    expect(folded.content).toContain('Fold threshold: 6000 chars per nested string')
    expect(folded.content).toContain('totalChars=7000')
    expect(folded.content).toContain('shownRanges=[0-300,6900-7000]')
    expect(folded.content).toContain('nextOffset=6000')
  })

  it('baseFileList returns ok with exists:false for a missing directory', async () => {
    const missing = path.join(os.tmpdir(), 'unyra-missing-' + Date.now() + '-' + Math.random().toString(36).slice(2))
    expect(await baseFileList(missing)).toMatchObject({ ok: true, entries: [], exists: false })
  })
})

describe('same-URL web source dedupe and workflow UI labels', () => {
  it('node.create reuses an existing same-URL web file node in the same goal', () => {
    let store = goalStore()
    const host = createV4NodeHost({
      getLatest: () => store,
      set: (next) => {
        store = next
      },
      goalId: () => 'g1',
    })
    const { api } = buildApi({ nodes: host } as unknown as SandboxOptions, [])
    const node = api.node as {
      create: (input: unknown) => { ok: boolean; id?: string; reused?: boolean; parentIds?: string[] }
      list: (q?: unknown) => { count: number }
    }
    const doc1 = node.create({ kind: 'doc', title: '路径文档', tags: ['路径'] })
    const doc2 = node.create({ kind: 'doc', title: '函数与极限', tags: ['高数'] })
    const url = 'https://m.koolearn.com/kaoyan/20260722/1957135.html'
    const first = node.create({
      kind: 'file',
      title: '来源',
      parentId: doc1.id,
      tags: ['高数'],
      data: { fileKind: 'web', url },
    })
    const second = node.create({
      kind: 'file',
      title: '来源',
      parentId: doc2.id,
      tags: ['高数'],
      data: { fileKind: 'web', url },
    })
    expect(first.ok).toBe(true)
    expect(second).toMatchObject({ ok: true, reused: true, id: first.id, parentIds: [doc1.id] })
    expect(node.list({ kind: 'file' }).count).toBe(1)
  })

  it('workflow.list exposes uiLabel / legacyId and workflow.get resolves legacy aliases', async () => {
    const def = {
      id: 'teach-doc',
      name: 'Generate teaching document',
      description: 'Write one teaching document',
      params: [],
      todoList: ['write doc'],
    }
    const { api } = buildApi(
      {
        workflow: {
          list: () => [def],
          get: (id: string) => (id === def.id ? def : null),
        },
      } as unknown as SandboxOptions,
      [],
    )
    const workflow = api.workflow as {
      list: () => { ok: boolean; workflows: Array<Record<string, unknown>> }
      get: (id: string) => { ok: boolean; workflow?: Record<string, unknown>; resolvedFrom?: string }
    }
    const listed = await workflow.list()
    expect(listed.workflows[0]).toMatchObject({ id: 'teach-doc', uiLabel: 'Start lecture', legacyId: 'teach-node' })
    const resolved = await workflow.get('start-lecture')
    expect(resolved).toMatchObject({ ok: true, resolvedFrom: 'start-lecture' })
    expect(resolved.workflow).toMatchObject({ id: 'teach-doc', uiLabel: 'Start lecture' })
  })
})

describe('deliveryFrom missing ledger falls back without dropping the message', () => {
  it('sends the message and returns a warning with available ledger ids', async () => {
    const appended: ChannelMessage[] = []
    const conv = {
      id: 'c1',
      messages: [{ id: 'msg-with-ledger', delivery: { files: [], sources: [] } }],
      channels: [],
    } as unknown as Conversation
    const chat = createChatOps({
      roleId: 'tutor',
      roleName: '导师龟',
      conversationId: 'c1',
      goalId: 'g1',
      getConversation: () => conv,
      appendChannel: (_cid, msg) => appended.push(msg),
      userPeer: () => ({ kind: 'user', id: 'u1', name: '学习者' }),
      resolveRoleConversation: () => null,
      ensureRoleConversation: () => 'c2',
      roleNameOf: () => '助教',
      messageOf: () => null,
      deliveryOf: (id) => (id === 'msg-with-ledger' ? ({ files: [], sources: [] } as never) : undefined),
      deliveryIds: () => ['msg-with-ledger'],
      resolveAttachments: () => ({}),
      sendToWork: () => ({ ok: true }),
      sendToGroup: () => ({ ok: true }),
    })
    const res = await chat.send({ channel: 'user', text: '章节已汇报', deliveryFrom: '2dcfff9f-stale' })
    expect(res.ok).toBe(true)
    expect(res.warning ?? '').toContain('carries no delivery ledger')
    expect(res.warning ?? '').toContain('msg-with-ledger')
    expect(appended).toHaveLength(1)
  })
})