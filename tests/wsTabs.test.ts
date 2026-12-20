/**
 * Legacy `{kind:'ws'}` file tabs are retired: old persisted tabs must be dropped on normalize
 * rather than resurrecting a workspace directory that no longer exists.
 */
import { describe, expect, it } from 'vitest'
import { normalizeTab } from '../src/learn/store/normalize/tabs'
import { canonicalFileUrl, parseAlias } from '../src/learn/pathAliases'

describe('legacy ws 页签归一（normalizeTab）', () => {
  const byId = new Map([['childA', { id: 'childA', notes: [], superdocs: [] } as any]])

  it('旧 ws 页签一律丢弃，不复活 workspace 目录', () => {
    expect(normalizeTab({ ref: { kind: 'ws', nodeId: 'childA', seg: '项目A/a.md' }, createdAt: 1 }, byId)).toBeNull()
    expect(normalizeTab({ ref: { kind: 'ws', nodeId: 'ghost', seg: 'a.md' }, createdAt: 1 }, byId)).toBeNull()
  })

  it('legacy 别名与路径统一归到 @files', () => {
    expect(canonicalFileUrl('@workspace/demo/a.md')).toBe('@files/demo/a.md')
    expect(canonicalFileUrl('@workspaces/demo/a.md')).toBe('@files/demo/a.md')
    expect(canonicalFileUrl('workspaces/demo/a.md')).toBe('@files/demo/a.md')
    expect(parseAlias('@workspace/demo/a.md')).toEqual({ alias: 'files', rest: 'demo/a.md' })
  })
})