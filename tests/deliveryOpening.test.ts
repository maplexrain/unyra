// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { wsChipUserRel, tabRefFromChip } from '../src/learn/chipRef'
import { wsRefOfRel } from '../src/learn/workspace'
import { setChipOpener } from '../src/lib/docChip'
import { DeliveryBlock } from '../src/components/agent/panel/DeliveryBlock'
import { renderDeliveryManifest, stripDeliveryManifest, type DeliveryRecord } from '../src/agent/delivery'
import { setLiveLearnStore } from '../src/learn/store/live'
import { refreshStorageRoot, setUserScope } from '../src/lib/storage'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function fixtureStore(): LearnStore {
  const now = 0
  const doc = (id: string, title: string, goalId: string): NodeRecord<'doc'> => ({
    id, title, goalId, kind: 'doc', createdAt: now, updatedAt: now,
    data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
  })
  const nodes: Record<string, NodeRecord> = {}
  for (const n of [doc('rootA', '高等数学', 'gA'), doc('childA', '极限', 'gA'), doc('rootB', '鹈鹕骑自行车 · 3D 动画工程', 'gB'), doc('childB', '骨骼系统', 'gB')]) nodes[n.id] = n
  return {
    ...emptyLearnStore(),
    nodes,
    edges: [
      { from: 'rootA', to: 'childA', createdAt: 0 },
      { from: 'rootB', to: 'childB', createdAt: 0 },
    ],
    goals: [
      { id: 'gA', title: '高等数学', rootNodeId: 'rootA', question: '高等数学', createdAt: 0, updatedAt: 0 },
      { id: 'gB', title: '鹈鹕骑自行车 · 3D 动画工程', rootNodeId: 'rootB', question: '鹈鹕骑自行车 · 3D 动画工程', createdAt: 0, updatedAt: 0 },
    ],
    activeGoalId: 'gB',
  }
}
describe('交付组件与工作区文件引用打开 (Delivery & Workspace Opening)', () => {
  const store = fixtureStore()

  it('交付清单可拼进正文，也能从界面正文里裁掉', () => {
    const delivery: DeliveryRecord = {
      files: [{ path: 'docs/brief.md', action: 'created', note: '简报' }],
      sources: [{ title: '官方文档', url: 'https://example.com/spec' }],
    }
    const body = '调研完成。\n\n' + renderDeliveryManifest(delivery)
    expect(body).toContain('[Delivery manifest]')
    expect(body).toContain('docs/brief.md (created) — 简报')
    expect(body).toContain('deliveryFrom')
    expect(stripDeliveryManifest(body)).toBe('调研完成。')
    expect(stripDeliveryManifest('普通回复')).toBe('普通回复')
  })

  it('1. 解决用户真实反馈：workspace/... 开头的路径能够正确解析到目标根节点的工作区', () => {
    // For goal gB (pelican riding a bike · 3D animation project)
    const rel1 = wsChipUserRel(store, 'workspace/pelican-bike-3d/src/rig/pose.ts', 'gB')
    expect(rel1).toBe('goals/gB/workspaces/rootB/pelican-bike-3d/src/rig/pose.ts')

    const tabRef1 = wsRefOfRel(store, rel1!)
    expect(tabRef1).toEqual({
      kind: 'ws',
      nodeId: 'rootB',
      seg: 'pelican-bike-3d/src/rig/pose.ts',
    })

    const rel2 = wsChipUserRel(store, 'workspace/pelican-bike-3d/src/validation/rigValidation.ts', 'gB')
    expect(rel2).toBe('goals/gB/workspaces/rootB/pelican-bike-3d/src/validation/rigValidation.ts')

    const tabRef2 = wsRefOfRel(store, rel2!)
    expect(tabRef2).toEqual({
      kind: 'ws',
      nodeId: 'rootB',
      seg: 'pelican-bike-3d/src/validation/rigValidation.ts',
    })
  })

  it('2. 支持带根标题的手写工作区路径，彻底乱拼的路径拒绝', () => {
    const rel = wsChipUserRel(store, '鹈鹕骑自行车 · 3D 动画工程/pelican-bike-3d/src/lib/ik.ts', 'gB')
    expect(rel).toBe('goals/gB/workspaces/rootB/pelican-bike-3d/src/lib/ik.ts')

    const tabRef = wsRefOfRel(store, rel!)
    expect(tabRef).toEqual({
      kind: 'ws',
      nodeId: 'rootB',
      seg: 'pelican-bike-3d/src/lib/ik.ts',
    })

    // Reject when the first segment matches no node and does not start with workspace/
    expect(wsChipUserRel(store, '乱写的目录/file.ts', 'gB')).toBeNull()
  })

  it('3. 支持工作区中的 Markdown 文件（如 workspace/pelican-bike-3d/README.md）作为内部工作区文件解析', () => {
    const rel = wsChipUserRel(store, 'workspace/pelican-bike-3d/README.md', 'gB')
    expect(rel).toBe('goals/gB/workspaces/rootB/pelican-bike-3d/README.md')

    const tabRef = wsRefOfRel(store, rel!)
    expect(tabRef).toEqual({
      kind: 'ws',
      nodeId: 'rootB',
      seg: 'pelican-bike-3d/README.md',
    })
  })

  it('4. 多目标隔离：指定不同 goalId 时，workspace 路径准确锚定各自目标，绝不混淆', () => {
    // Goal A (advanced mathematics)
    const relA = wsChipUserRel(store, 'workspace/calc.py', 'gA')
    expect(relA).toBe('goals/gA/workspaces/rootA/calc.py')
    expect(wsRefOfRel(store, relA!)).toEqual({
      kind: 'ws',
      nodeId: 'rootA',
      seg: 'calc.py',
    })

    // Goal B (pelican riding a bike)
    const relB = wsChipUserRel(store, 'workspace/calc.py', 'gB')
    expect(relB).toBe('goals/gB/workspaces/rootB/calc.py')
    expect(wsRefOfRel(store, relB!)).toEqual({
      kind: 'ws',
      nodeId: 'rootB',
      seg: 'calc.py',
    })
  })

  it('5. tabRefFromChip 对 type: "ws" 能够完整反查出工作区内部文件页签', () => {
    const tabRef = tabRefFromChip(store, {
      type: 'ws',
      path: 'workspace/pelican-bike-3d/src/rig/apply.ts',
      goalId: 'gB',
    })

    expect(tabRef).toEqual({
      kind: 'ws',
      nodeId: 'rootB',
      seg: 'pelican-bike-3d/src/rig/apply.ts',
    })
  })

  it('6. 子节点工作区：在子节点下的工作区文件能够精准识别到子节点本身', () => {
    const rel = wsChipUserRel(store, '骨骼系统/ik.ts', 'gB')
    expect(rel).toBe('goals/gB/workspaces/childB/ik.ts')

    const tabRef = wsRefOfRel(store, rel!)
    expect(tabRef).toEqual({
      kind: 'ws',
      nodeId: 'childB',
      seg: 'ik.ts',
    })
  })

  it('7. DeliveryBlock 点击事件分流测试：准确分流到 openChipRef(ws / doc) 与 onOpenFile，定位不到的行降级为纯文本', async () => {
    setLiveLearnStore(store)
    const chipOpenerMock = vi.fn()
    setChipOpener(chipOpenerMock)

    const onOpenFileMock = vi.fn()

    const delivery: DeliveryRecord = {
      files: [
        { path: '鹈鹕骑自行车 · 3D 动画工程', action: 'created', note: '项目总览与实现拆解' },
        { path: 'workspace/pelican-bike-3d/src/rig/pose.ts', action: 'created', note: '姿态纯函数' },
        { path: 'pelican-bike-3d/src/lib/ik.ts', action: 'created', note: '解析两骨 IK' },
        { path: 'C:/external/file.txt', action: 'created', note: '外部磁盘文件' },
      ],
      sources: [],
    }

    const div = document.createElement('div')
    const root = createRoot(div)

    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery,
          goalId: 'gB',
          onOpenFile: onOpenFileMock,
        }),
      )
    })

    // The third item "pelican-bike-3d/src/lib/ik.ts" resolves to no workspace (first segment is neither a node nor workspace/),
    // Per the new rule it degrades to plain text: only 3 buttons + 1 non-clickable text row.
    const buttons = div.querySelectorAll('button')
    expect(buttons).toHaveLength(3)
    const unopenable = div.querySelectorAll('[data-delivery-unopenable="1"]')
    expect(unopenable).toHaveLength(1)
    expect(unopenable[0].textContent).toContain('解析两骨 IK')
    expect(unopenable[0].getAttribute('title') ?? unopenable[0].querySelector('[title]')?.getAttribute('title')).toContain('定位不到')

    // Click 0: doc node "pelican riding a bike · 3D animation project"
    await act(async () => {
      buttons[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(chipOpenerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'doc',
        path: '鹈鹕骑自行车 · 3D 动画工程',
        goalId: 'gB',
      }),
    )

    // Click 1: workspace file "workspace/pelican-bike-3d/src/rig/pose.ts"
    await act(async () => {
      buttons[1].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(chipOpenerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'ws',
        path: 'workspace/pelican-bike-3d/src/rig/pose.ts',
        goalId: 'gB',
      }),
    )

    // Click 2: external absolute path "C:/external/file.txt" (button order skips the degraded row)
    await act(async () => {
      buttons[2].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onOpenFileMock).toHaveBeenCalledWith('C:/external/file.txt', '外部磁盘文件')

    expect(chipOpenerMock).toHaveBeenCalledTimes(2)
    setChipOpener(null)
    setLiveLearnStore(null)
    await act(async () => {
      root.unmount()
    })
  })

  it('8. 超级文档 uuid 反查成标题，点击直接打开对应超级文档（不再落成普通文档 / 显示 uuid）', async () => {
    const local = fixtureStore()
    const sdocId = '10460ed4-4b28-42fb-8e4e-b640a1059fb9'
    local.nodes[sdocId] = {
      id: sdocId, goalId: 'gA', kind: 'superdoc', title: '单摆周期与能量实验', createdAt: 0, updatedAt: 0,
      data: { html: '<html><body>实验</body></html>' },
    }
    local.edges = [...local.edges, { from: 'childA', to: sdocId, createdAt: 0 }]
    setLiveLearnStore(local)

    const chipOpenerMock = vi.fn()
    setChipOpener(chipOpenerMock)

    const delivery: DeliveryRecord = {
      files: [{ path: sdocId, action: 'created', note: '一句话说明这个实验' }],
      sources: [],
    }
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(React.createElement(DeliveryBlock, { delivery, goalId: 'gA' }))
    })

    expect(div.textContent).toContain('单摆周期与能量实验')
    expect(div.textContent).not.toContain(sdocId)
    expect(div.textContent).toContain('一句话说明这个实验')

    await act(async () => {
      div.querySelector<HTMLButtonElement>('button')!.click()
    })
    expect(chipOpenerMock).toHaveBeenCalledWith({
      type: 'super',
      nodeId: 'childA',
      name: '单摆周期与能量实验',
      goalId: 'gA',
    })

    setChipOpener(null)
    setLiveLearnStore(null)
    await act(async () => {
      root.unmount()
    })
  })

  it('9. 节点路径定位不到时降级为裸文本（不画按钮，原因写进 title）', async () => {
    setLiveLearnStore(fixtureStore())
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: { files: [{ path: '高等数学/并不存在的章节', action: 'updated', note: '早被删了' }], sources: [] },
          goalId: 'gA',
        }),
      )
    })

    expect(div.querySelectorAll('button')).toHaveLength(0)
    const row = div.querySelector('[data-delivery-unopenable="1"]')!
    expect(row).toBeTruthy()
    expect(row.textContent).toContain('早被删了')
    expect(row.querySelector('[title]')?.getAttribute('title') ?? '').toContain('定位不到')

    setLiveLearnStore(null)
    await act(async () => {
      root.unmount()
    })
  })

  it('10. 磁盘文件不在了时降级为裸文本（files.stat 复核）', async () => {
    const win = window as unknown as { mojiNative?: unknown }
    const prev = win.mojiNative
    const stat = vi.fn(async () => ({
      ok: true,
      exists: false,
      stat: { exists: false, isDirectory: false, isFile: false, size: 0, mtimeMs: 0, ctimeMs: 0 },
    }))
    win.mojiNative = { files: { stat } }

    setLiveLearnStore(fixtureStore())
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: { files: [{ path: 'C:/tmp/ghost.txt', action: 'updated' }], sources: [] },
          goalId: 'gA',
        }),
      )
    })
    // Wait for the stat in the effect to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(stat).toHaveBeenCalledWith('C:/tmp/ghost.txt')
    expect(div.querySelectorAll('button')).toHaveLength(0)
    const row = div.querySelector('[data-delivery-unopenable="1"]')!
    expect(row.querySelector('[title]')?.getAttribute('title') ?? '').toContain('磁盘上已找不到')

    win.mojiNative = prev
    setLiveLearnStore(null)
    await act(async () => {
      root.unmount()
    })
  })

  it('11. 磁盘文件仍在时不误伤：保留按钮并可点开', async () => {
    const win = window as unknown as { mojiNative?: unknown }
    const prev = win.mojiNative
    const stat = vi.fn(async () => ({
      ok: true,
      exists: true,
      stat: { exists: true, isDirectory: false, isFile: true, size: 12, mtimeMs: 0, ctimeMs: 0 },
    }))
    win.mojiNative = { files: { stat } }

    setLiveLearnStore(fixtureStore())
    const onOpenFile = vi.fn()
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: { files: [{ path: 'C:/tmp/real.txt', action: 'updated' }], sources: [] },
          goalId: 'gA',
          onOpenFile,
        }),
      )
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    const button = div.querySelector<HTMLButtonElement>('button')!
    expect(button).toBeTruthy()
    await act(async () => {
      button.click()
    })
    expect(onOpenFile).toHaveBeenCalledWith('C:/tmp/real.txt', 'real.txt')

    win.mojiNative = prev
    setLiveLearnStore(null)
    await act(async () => {
      root.unmount()
    })
  })

  it('12. 来源链接不是 http(s) 时同样降级为裸文本', async () => {
    setLiveLearnStore(fixtureStore())
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: { files: [], sources: [{ title: '坏链', url: 'ftp://example.com/x' }] },
          goalId: 'gA',
        }),
      )
    })

    expect(div.querySelectorAll('button')).toHaveLength(0)
    const row = div.querySelector('[data-delivery-unopenable="1"]')!
    expect(row.querySelector('[title]')?.getAttribute('title') ?? '').toContain('只支持 http(s)')

    setLiveLearnStore(null)
    await act(async () => {
      root.unmount()
    })
  })

  it('13. 用户真实反馈：workspace/… 只存在于「相对当前用户」的落点时，也能点开（2026-12-04 的四份 browser 产物）', async () => {
    const win = window as unknown as { mojiNative?: unknown }
    const prev = win.mojiNative
    // The delivery record writes `workspace/x.md`, but the write side (files.* / browser.saveTo) actually lands in users/{uid}/workspace/x.md;
    // The contract-path entry (goal root workspace) does not exist on disk — the old implementation only checked the latter, so the whole row degraded to plain text.
    const userAbs = 'C:/data/users/u1/workspace/browser-api-test.md'
    const stat = vi.fn(async (p: string) => ({
      ok: true,
      exists: p === userAbs,
      stat: { exists: p === userAbs, isDirectory: false, isFile: true, size: 5585, mtimeMs: 0, ctimeMs: 0 },
    }))
    win.mojiNative = {
      storage: { info: async () => ({ root: 'C:/data' }) },
      files: { stat },
    }
    setUserScope('u1')
    await refreshStorageRoot()

    setLiveLearnStore(fixtureStore())
    const onOpenFile = vi.fn()
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: {
            files: [{ path: 'workspace/browser-api-test.md', action: 'created', note: 'browser 全接口实测清单' }],
            sources: [],
          },
          goalId: 'gB',
          onOpenFile,
        }),
      )
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    // Ask the contract path first; only if absent, ask the real landing path
    expect(stat.mock.calls.map(([p]) => p)).toEqual([
      'C:/data/users/u1/goals/gB/workspaces/rootB/browser-api-test.md',
      userAbs,
    ])

    const button = div.querySelector<HTMLButtonElement>('button')
    expect(button).toBeTruthy()
    expect(button!.getAttribute('title')).toBe(userAbs)

    await act(async () => {
      button!.click()
    })
    // Opens as a "local file" tab (md in editor + split preview), no longer assuming it lives in the node workspace
    expect(onOpenFile).toHaveBeenCalledWith(userAbs, 'browser 全接口实测清单')

    setLiveLearnStore(null)
    setUserScope(null)
    win.mojiNative = prev
    await act(async () => {
      root.unmount()
    })
  })

  it('14. 合约口径成立（目标根工作区里真有这份文件）时，仍按 ws 页签打开，路径原样', async () => {
    const win = window as unknown as { mojiNative?: unknown }
    const prev = win.mojiNative
    const goalAbs = 'C:/data/users/u1/goals/gB/workspaces/rootB/pelican-bike-3d/src/rig/pose.ts'
    win.mojiNative = {
      storage: { info: async () => ({ root: 'C:/data' }) },
      files: { stat: async (p: string) => ({ ok: true, exists: p === goalAbs, stat: { exists: p === goalAbs } }) },
    }
    setUserScope('u1')
    await refreshStorageRoot()

    setLiveLearnStore(fixtureStore())
    const chipOpenerMock = vi.fn()
    setChipOpener(chipOpenerMock)
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: { files: [{ path: 'workspace/pelican-bike-3d/src/rig/pose.ts', action: 'created' }], sources: [] },
          goalId: 'gB',
        }),
      )
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    const button = div.querySelector<HTMLButtonElement>('button')
    expect(button!.getAttribute('title')).toBe(goalAbs)
    await act(async () => {
      button!.click()
    })
    expect(chipOpenerMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ws', path: 'workspace/pelican-bike-3d/src/rig/pose.ts' }),
    )

    setChipOpener(null)
    setLiveLearnStore(null)
    setUserScope(null)
    win.mojiNative = prev
    await act(async () => {
      root.unmount()
    })
  })
})



