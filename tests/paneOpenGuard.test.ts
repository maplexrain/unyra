/**
 * Side-pane keep-open criterion (workspace/paneOpenGuard): opening a tab in side-pane mode
 * must not kick the pane back to the top bar.
 * Scene: delivery items / vim `:open` / explorer / `ui.point` all go through the global
 * openTab; once the new tab becomes globally active, the chat page the side pane hangs on
 * gets pushed out.
 */
import { describe, expect, it } from 'vitest'
import type { DocWorkspace } from '../src/learn/groups'
import type { LearnTab, TabRef } from '../src/learn/types'
import { paneOpenTarget, wantsPaneByKind } from '../src/components/learn/workspace/paneOpenGuard'

function tab(ref: TabRef, at = 1): LearnTab {
  const id =
    ref.kind === 'agentTeam'
      ? 'team:' + (ref.goalId ?? 'public')
      : ref.kind === 'settings'
        ? 'set:settings'
        : ref.kind === 'agentProfile'
          ? 'ap:' + ('agentId' in ref ? ref.agentId : 'a1')
          : ref.kind === 'note'
            ? 't:' + ('nodeId' in ref ? ref.nodeId : '')
            : 'l:' + ('path' in ref ? ref.path : 'x')
  return { id, ref, ts: at, activity: false } as unknown as LearnTab
}

/** One slot: the chat page is active, plus a few document tabs */
function docs(active: 'team' | 'doc', extra: LearnTab[] = []): DocWorkspace {
  const chat = tab({ kind: 'agentTeam', goalId: 'g1' } as TabRef)
  const doc = tab({ kind: 'local', path: 'a.md' } as TabRef)
  const tabs = [chat, doc, ...extra]
  return {
    groups: [{ id: 'g1', tabs, active: active === 'team' ? chat.id : doc.id }],
    layout: { kind: 'group', group: 'g1' },
    focus: 'g1',
    tabOwners: { g1: [chat.id, doc.id] },
    seq: 10,
  } as unknown as DocWorkspace
}

describe('paneOpenTarget', () => {
  it('副栏开着 + 全局激活停在聊天页：新页签交给副栏', () => {
    const t = paneOpenTarget(docs('team'), { kind: 'local', path: 'b.md' } as TabRef, true)
    expect(t).toEqual({ groupId: 'g1', chatTabId: 'team:g1' })
  })

  it('副栏没开：普通开页签保持原样（顶栏形态照旧激活新页签）', () => {
    expect(paneOpenTarget(docs('team'), { kind: 'local', path: 'b.md' } as TabRef, false)).toBeNull()
  })

  it('单智能体设置页天生该进副栏：副栏没开也自动拉开', () => {
    const profile = { kind: 'agentProfile', agentId: 'a1' } as unknown as TabRef
    expect(paneOpenTarget(docs('team'), profile, false)).toEqual({
      groupId: 'g1',
      chatTabId: 'team:g1',
    })
    expect(wantsPaneByKind(profile)).toBe(true)
    expect(wantsPaneByKind({ kind: 'local', path: 'a.md' } as TabRef)).toBe(false)
  })

  it('设置页 / 聊天页 / 知识库：直通，不守栏（全局应用页本来就该顶掉副栏）', () => {
    expect(paneOpenTarget(docs('team'), { kind: 'settings' }, true)).toBeNull()
    expect(paneOpenTarget(docs('team'), { kind: 'agentTeam', goalId: 'g1' } as TabRef, true)).toBeNull()
    expect(paneOpenTarget(docs('team'), { kind: 'knowledge' }, true)).toBeNull()
  })

  it('全局激活不在聊天页（正看某份文档）：没有副栏可依附，直通', () => {
    expect(paneOpenTarget(docs('doc'), { kind: 'local', path: 'b.md' } as TabRef, true)).toBeNull()
  })
})
