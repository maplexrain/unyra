// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { LearnStore } from '../src/learn/types'
import type { ChipPayload } from '../src/lib/chipSyntax'
import type { NodeRecord } from '../src/learn/v4/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { fileChipUserRel, tabRefFromChip } from '../src/learn/chipRef'
import { tabRefForPath } from '../src/learn/nodeTab'
import { setChipOpener } from '../src/lib/docChip'
import { DeliveryBlock } from '../src/components/agent/panel/DeliveryBlock'
import { renderDeliveryManifest, stripDeliveryManifest, type DeliveryRecord } from '../src/agent/delivery'
import { setLiveLearnStore } from '../src/learn/store/live'
import { refreshStorageRoot, setUserScope } from '../src/lib/storage'
import { setWebLinkHandler } from '../src/lib/externalLink'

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

function fileNode(
  id: string,
  title: string,
  goalId: string,
  url: string,
  extra: Partial<NodeRecord<'file'>['data']> = {},
): NodeRecord<'file'> {
  return {
    id, title, goalId, kind: 'file', createdAt: 0, updatedAt: 0,
    data: { fileKind: 'local', url, ...extra },
  }
}

const win = window as unknown as { mojiNative?: unknown }
const initialNative = win.mojiNative

async function mockStorage(statExists: (path: string) => boolean = () => true) {
  const stat = vi.fn(async (p: string) => ({
    ok: true,
    exists: statExists(p),
    stat: {
      exists: statExists(p),
      isDirectory: false,
      isFile: statExists(p),
      size: statExists(p) ? 12 : 0,
      mtimeMs: 0,
      ctimeMs: 0,
    },
  }))
  win.mojiNative = {
    storage: { info: async () => ({ root: 'C:/data' }) },
    files: { stat },
  }
  setUserScope('u1')
  await refreshStorageRoot()
  return stat
}

afterEach(() => {
  setChipOpener(null)
  setLiveLearnStore(null)
  setUserScope(null)
  win.mojiNative = initialNative
})

describe('交付组件与文件引用打开 (Delivery & Files Opening)', () => {
  const store = fixtureStore()

  it('交付清单可拼进正文，也能从界面正文里裁掉', () => {
    const delivery: DeliveryRecord = {
      files: [{ path: '@files/brief.md', action: 'created', note: '简报' }],
      sources: [{ title: '官方文档', url: 'https://example.com/spec' }],
    }
    const body = '调研完成。\n\n' + renderDeliveryManifest(delivery)
    expect(body).toContain('[Delivery manifest]')
    expect(body).toContain('@files/brief.md (created) — 简报')
    expect(body).toContain('deliveryFrom')
    expect(stripDeliveryManifest(body)).toBe('调研完成。')
    expect(stripDeliveryManifest('普通回复')).toBe('普通回复')
  })

  it('fileChipUserRel：workspace/... 路径落到目标 files 文件区，@docs/<id> 落到节点记录', () => {
    expect(fileChipUserRel(store, 'workspace/pelican-bike-3d/src/rig/pose.ts', 'gB')).toBe(
      'goals/gB/files/pelican-bike-3d/src/rig/pose.ts',
    )
    expect(fileChipUserRel(store, '鹈鹕骑自行车 · 3D 动画工程/pelican-bike-3d/src/lib/ik.ts', 'gB')).toBe(
      'goals/gB/files/pelican-bike-3d/src/lib/ik.ts',
    )
    expect(fileChipUserRel(store, 'goals/gB/workspaces/rootB/x.ts', 'gB')).toBe('goals/gB/files/x.ts')
    expect(fileChipUserRel(store, '@workspace/x.ts', 'gB')).toBe('goals/gB/files/x.ts')
    expect(fileChipUserRel(store, '骨骼系统/ik.ts', 'gB')).toBe('goals/gB/files/ik.ts')
    expect(fileChipUserRel(store, '@files/pelican/x.ts', 'gB')).toBe('goals/gB/files/pelican/x.ts')
    expect(fileChipUserRel(store, '@goal/notes/a.md', 'gA')).toBe('goals/gA/notes/a.md')
    expect(fileChipUserRel(store, '@docs/childA', 'gA')).toBe('goals/gA/nodes/childA.json')
    // Reject when the first segment matches no node and does not start with a known root
    expect(fileChipUserRel(store, '乱写的目录/file.ts', 'gB')).toBeNull()
  })

  it('多目标隔离：指定不同 goalId 时，workspace 路径准确锚定各自目标，绝不混淆', () => {
    expect(fileChipUserRel(store, 'workspace/calc.py', 'gA')).toBe('goals/gA/files/calc.py')
    expect(fileChipUserRel(store, 'workspace/calc.py', 'gB')).toBe('goals/gB/files/calc.py')
  })

  it('tabRefFromChip 对 legacy type: "ws" 解析为 files 区的 local 页签', () => {
    const tabRef = tabRefFromChip(store, {
      type: 'ws',
      path: 'workspace/pelican-bike-3d/src/rig/apply.ts',
      goalId: 'gB',
    })
    expect(tabRef).toMatchObject({
      kind: 'local',
      path: 'goals/gB/files/pelican-bike-3d/src/rig/apply.ts',
      goalId: 'gB',
    })
  })

  it('内容浏览器按真实路径决定打开方式：文件节点 viewer → super/classroom/exam，普通文件 → local', () => {
    const s = fixtureStore()
    s.nodes['sdoc'] = fileNode('sdoc', '实验', 'gA', '@files/superdocs/实验.html', { viewer: 'superdoc' })
    s.nodes['lesson'] = fileNode('lesson', '课堂', 'gA', '@files/classrooms/课堂.lesson.xml', { viewer: 'classroom' })
    s.nodes['paper'] = fileNode('paper', '小测', 'gA', '@files/exams/小测.exam.xml', { viewer: 'exam' })
    expect(tabRefFromChip(s, { type: 'local', path: '@files/superdocs/实验.html', goalId: 'gA' })).toEqual({
      kind: 'super',
      nodeId: 'sdoc',
    })
    expect(tabRefFromChip(s, { type: 'local', path: '@files/classrooms/课堂.lesson.xml', goalId: 'gA' })).toEqual({
      kind: 'classroom',
      nodeId: 'lesson',
      goalId: 'gA',
    })
    expect(tabRefFromChip(s, { type: 'local', path: '@files/exams/小测.exam.xml', goalId: 'gA' })).toMatchObject({
      kind: 'exam',
      nodeId: 'paper',
    })
    expect(tabRefFromChip(s, { type: 'local', path: '@files/brief.md', goalId: 'gA' })).toMatchObject({
      kind: 'local',
      path: 'goals/gA/files/brief.md',
    })
    expect(tabRefForPath(s, '@docs/childA')).toEqual({ kind: 'teach', nodeId: 'childA' })
  })

  it('DeliveryBlock 点击事件分流：点击交付行只在气泡内展开预览，右上角按钮才交内容浏览器打开；旧式非路径行降级为纯文本', async () => {
    const stat = await mockStorage()
    setLiveLearnStore(store)
    const chipOpenerMock = vi.fn(() => null)
    setChipOpener(chipOpenerMock)
    const onOpenFileMock = vi.fn()

    const delivery: DeliveryRecord = {
      files: [
        { path: '@docs/childA', action: 'created', note: '教学文档' },
        { path: '@files/pelican-bike-3d/src/rig/pose.ts', action: 'created', note: '姿态纯函数' },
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
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(stat).toHaveBeenCalledWith('C:/data/users/u1/goals/gA/nodes/childA.json')
    const buttons = div.querySelectorAll('button')
    expect(buttons).toHaveLength(3)
    const unopenable = div.querySelectorAll('[data-delivery-unopenable="1"]')
    expect(unopenable).toHaveLength(1)
    expect(unopenable[0].textContent).toContain('解析两骨 IK')
    expect(
      unopenable[0].getAttribute('title') ?? unopenable[0].querySelector('[title]')?.getAttribute('title'),
    ).toContain('交付路径要使用')

    // Click 0: @docs/<id> → preview expands inside this bubble (no tab opened yet)
    await act(async () => {
      buttons[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(div.querySelector('[data-delivery-preview]')?.getAttribute('data-delivery-preview')).toBe('teach')
    expect(chipOpenerMock).not.toHaveBeenCalled()
    expect(onOpenFileMock).not.toHaveBeenCalled()

    // The top-right "open in tab" button is the one that opens through the content browser
    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-delivery-open-in-tab="1"]')!.click()
    })
    expect(chipOpenerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'local',
        path: 'C:/data/users/u1/goals/gA/nodes/childA.json',
        goalId: 'gA',
      }),
    )
    expect(onOpenFileMock).toHaveBeenCalledWith('C:/data/users/u1/goals/gA/nodes/childA.json', '极限')

    // Click 1: @files/... → local file preview, open button lands on canonical absolute goal file path
    await act(async () => {
      buttons[1].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(div.querySelector('[data-delivery-preview="local"]')).toBeTruthy()
    expect(div.querySelector('[data-delivery-preview]')?.getAttribute('data-delivery-preview-path')).toBe(
      'C:/data/users/u1/goals/gB/files/pelican-bike-3d/src/rig/pose.ts',
    )
    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-delivery-open-in-tab="1"]')!.click()
    })
    expect(onOpenFileMock).toHaveBeenCalledWith(
      'C:/data/users/u1/goals/gB/files/pelican-bike-3d/src/rig/pose.ts',
      '姿态纯函数',
    )

    // Click 2: external absolute path
    await act(async () => {
      buttons[2].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-delivery-open-in-tab="1"]')!.click()
    })
    expect(onOpenFileMock).toHaveBeenCalledWith('C:/external/file.txt', '外部磁盘文件')
    expect(onOpenFileMock).toHaveBeenCalledTimes(3)

    // Clicking the already-previewing row again collapses the in-bubble preview (animated, then unmounted)
    await act(async () => {
      buttons[2].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(div.querySelector('[data-delivery-preview-reveal]')?.getAttribute('data-open')).toBe('0')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 360))
    })
    expect(div.querySelector('[data-delivery-preview]')).toBeNull()

    await act(async () => {
      root.unmount()
    })
  })

  it('点击消息气泡外部收起预览：气泡内点击保持，气泡外点击播放收起动画后卸载', async () => {
    await mockStorage(() => true)
    setLiveLearnStore(fixtureStore())
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(
          'div',
          { 'data-role-bubble': '' },
          React.createElement('span', { id: 'bubble-text' }, '消息正文'),
          React.createElement(DeliveryBlock, {
            delivery: { files: [{ path: 'C:/tmp/inside.txt', action: 'updated' }], sources: [] },
            goalId: 'gA',
          }),
        ),
      )
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-delivery-row="1"]')!.click()
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(div.querySelector('[data-delivery-preview-reveal]')?.getAttribute('data-open')).toBe('1')

    // Click inside the same message bubble: stays open
    await act(async () => {
      div.querySelector('#bubble-text')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(div.querySelector('[data-delivery-preview]')).toBeTruthy()

    // Click outside the bubble: collapse animation starts, preview unmounts afterwards
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(div.querySelector('[data-delivery-preview-reveal]')?.getAttribute('data-open')).toBe('0')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 360))
    })
    expect(div.querySelector('[data-delivery-preview]')).toBeNull()

    await act(async () => {
      root.unmount()
    })
  })

  it('一个消息列表同时只能展开一个预览，打开另一个时前一个收起', async () => {
    await mockStorage(() => true)
    setLiveLearnStore(fixtureStore())
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(
            'div',
            { 'data-role-bubble': '' },
            React.createElement(DeliveryBlock, {
              delivery: { files: [{ path: 'C:/tmp/one.txt', action: 'updated' }], sources: [] },
              goalId: 'gA',
            }),
          ),
          React.createElement(
            'div',
            { 'data-role-bubble': '' },
            React.createElement(DeliveryBlock, {
              delivery: { files: [{ path: 'C:/tmp/two.txt', action: 'updated' }], sources: [] },
              goalId: 'gA',
            }),
          ),
        ),
      )
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    const rows = div.querySelectorAll<HTMLButtonElement>('[data-delivery-row="1"]')
    expect(rows).toHaveLength(2)
    await act(async () => {
      rows[0].click()
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(div.querySelectorAll('[data-delivery-preview]')).toHaveLength(1)
    expect(div.querySelector('[data-delivery-preview]')?.getAttribute('data-delivery-preview-path')).toBe('C:/tmp/one.txt')

    await act(async () => {
      rows[1].click()
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400))
    })
    const previews = div.querySelectorAll('[data-delivery-preview]')
    expect(previews).toHaveLength(1)
    expect(previews[0].getAttribute('data-delivery-preview-path')).toBe('C:/tmp/two.txt')
    expect(div.querySelector('[data-delivery-preview-reveal]')?.getAttribute('data-open')).toBe('1')

    await act(async () => {
      root.unmount()
    })
  })

  it('教学文档交付项在气泡内直接渲染文档正文（内容浏览组件）', async () => {
    await mockStorage()
    const local = fixtureStore()
    const child = local.nodes.childA as NodeRecord<'doc'>
    local.nodes.childA = { ...child, data: { ...child.data, teaching: '# 极限\n\n极限的严格定义：ε-δ 语言。' } }
    setLiveLearnStore(local)
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: { files: [{ path: '@docs/childA', action: 'updated' }], sources: [] },
          goalId: 'gA',
        }),
      )
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-delivery-row="1"]')!.click()
    })
    expect(div.querySelector('[data-delivery-preview="teach"]')).toBeTruthy()
    expect(div.querySelector('[data-delivery-preview]')?.textContent).toContain('极限的严格定义')
    expect(div.querySelector('[data-delivery-open-in-tab="1"]')).toBeTruthy()
    await act(async () => {
      root.unmount()
    })
  })

  it('@docs/<nodeId> 交付行：显示节点标题而非 uuid，点击在气泡内展开超级文档预览，右上角按钮交内容浏览器打开', async () => {
    const local = fixtureStore()
    const sdocId = '10460ed4-4b28-42fb-8e4e-b640a1059fb9'
    local.nodes[sdocId] = fileNode(sdocId, '单摆周期与能量实验', 'gA', '@files/superdocs/单摆周期与能量实验.html', {
      viewer: 'superdoc',
      pathBound: true,
    })
    local.edges = [...local.edges, { from: 'childA', to: sdocId, createdAt: 0 }]
    await mockStorage()
    setLiveLearnStore(local)

    const chipOpenerMock = vi.fn((_payload: ChipPayload) => 'tab-1')
    setChipOpener(chipOpenerMock)
    const onOpenFile = vi.fn()

    const delivery: DeliveryRecord = {
      files: [{ path: `@docs/${sdocId}`, action: 'created', note: '一句话说明这个实验' }],
      sources: [],
    }
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(React.createElement(DeliveryBlock, { delivery, goalId: 'gA', onOpenFile }))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(div.textContent).toContain('单摆周期与能量实验')
    expect(div.textContent).not.toContain(`@docs/${sdocId}`)
    expect(div.querySelector('button')?.getAttribute('title')).toContain(`@docs/${sdocId}`)
    expect(div.textContent).toContain('一句话说明这个实验')

    await act(async () => {
      div.querySelector<HTMLButtonElement>('button')!.click()
    })
    expect(div.querySelector('[data-delivery-preview="super"]')).toBeTruthy()
    expect(chipOpenerMock).not.toHaveBeenCalled()
    expect(onOpenFile).not.toHaveBeenCalled()
    const openInTab = div.querySelector<HTMLButtonElement>('[data-delivery-open-in-tab="1"]')!
    expect(openInTab.getAttribute('aria-label')).toBe('在标签页打开')
    await act(async () => {
      openInTab.click()
    })
    const payload = chipOpenerMock.mock.calls[0]?.[0]
    expect(payload).toMatchObject({
      type: 'local',
      path: `C:/data/users/u1/goals/gA/nodes/${sdocId}.json`,
      goalId: 'gA',
    })
    expect(tabRefFromChip(local, payload)).toEqual({ kind: 'super', nodeId: sdocId })
    expect(onOpenFile).not.toHaveBeenCalled()

    await act(async () => {
      root.unmount()
    })
  })

  it('@docs 节点已不在数据树时，使用交付 title 作为显示名（仍以路径打开）', async () => {
    await mockStorage()
    setLiveLearnStore(fixtureStore())
    setChipOpener(vi.fn(() => null))
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: {
            files: [{ path: '@docs/deleted-node-id', title: '已删除的教学文档', action: 'deleted', note: '旧版' }],
            sources: [],
          },
          goalId: 'gA',
        }),
      )
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(div.textContent).toContain('已删除的教学文档')
    expect(div.textContent).not.toContain('deleted-node-id')
    expect(div.querySelector('button')?.getAttribute('title')).toContain('@docs/deleted-node-id')
    await act(async () => {
      root.unmount()
    })
  })

  it('旧式标题路径定位不到时降级为裸文本（不画按钮，原因写进 title）', async () => {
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
    expect(row.querySelector('[title]')?.getAttribute('title') ?? row.getAttribute('title') ?? '').toContain(
      '交付路径要使用',
    )

    await act(async () => {
      root.unmount()
    })
  })

  it('磁盘文件不在了时降级为裸文本（files.stat 复核）', async () => {
    const stat = await mockStorage(() => false)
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
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(stat).toHaveBeenCalledWith('C:/tmp/ghost.txt')
    expect(div.querySelectorAll('button')).toHaveLength(0)
    const row = div.querySelector('[data-delivery-unopenable="1"]')!
    expect(row.querySelector('[title]')?.getAttribute('title') ?? '').toContain('磁盘上已找不到')

    await act(async () => {
      root.unmount()
    })
  })

  it('磁盘文件仍在时不误伤：保留按钮并可点开', async () => {
    const stat = await mockStorage(() => true)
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

    expect(stat).toHaveBeenCalledWith('C:/tmp/real.txt')
    const button = div.querySelector<HTMLButtonElement>('button')!
    expect(button).toBeTruthy()
    await act(async () => {
      button.click()
    })
    expect(onOpenFile).not.toHaveBeenCalled()
    expect(div.querySelector('[data-delivery-preview="local"]')).toBeTruthy()
    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-delivery-open-in-tab="1"]')!.click()
    })
    expect(onOpenFile).toHaveBeenCalledWith('C:/tmp/real.txt', undefined)

    await act(async () => {
      root.unmount()
    })
  })

  it('参考来源点击后也在气泡内展开网页预览，右上角按钮才交内容浏览器/外链打开', async () => {
    await mockStorage()
    setLiveLearnStore(fixtureStore())
    const opened: string[] = []
    setWebLinkHandler((url) => opened.push(url))
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: {
            files: [],
            sources: [{ title: '官方文档', url: 'https://example.com/spec' }],
          },
          goalId: 'gA',
        }),
      )
    })

    const sourceButton = div.querySelector<HTMLButtonElement>('[data-delivery-source="1"]')!
    expect(sourceButton).toBeTruthy()
    await act(async () => {
      sourceButton.click()
    })
    expect(opened).toHaveLength(0)
    const preview = div.querySelector('[data-delivery-preview="web"]')
    expect(preview).toBeTruthy()
    expect(preview?.textContent).toContain('官方文档')
    expect(preview?.querySelector('webview')?.getAttribute('src')).toBe('https://example.com/spec')
    expect(sourceButton.getAttribute('aria-expanded')).toBe('true')

    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-delivery-open-in-tab="1"]')!.click()
    })
    expect(opened).toEqual(['https://example.com/spec'])

    await act(async () => {
      root.unmount()
    })
    setWebLinkHandler(null)
  })

  it('来源链接不是 http(s) 时同样降级为裸文本', async () => {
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

    await act(async () => {
      root.unmount()
    })
  })

  it('交付行与参考来源按内容/文件类型显示对应图标（节点类型、文件扩展名、网页来源）', async () => {
    await mockStorage()
    const store = fixtureStore()
    store.nodes['sdoc'] = fileNode('sdoc', '单摆周期与能量实验', 'gA', '@files/superdocs/单摆周期与能量实验.html', {
      viewer: 'superdoc',
    })
    store.nodes['paper'] = fileNode('paper', '小测', 'gA', '@files/exams/小测.exam.xml', { viewer: 'exam' })
    store.nodes['lesson'] = fileNode('lesson', '课堂', 'gA', '@files/classrooms/课堂.lesson.xml', {
      viewer: 'classroom',
    })
    setLiveLearnStore(store)

    const delivery: DeliveryRecord = {
      files: [
        { path: '@docs/childA', action: 'created', note: '教学文档' },
        { path: '@files/superdocs/单摆周期与能量实验.html', action: 'updated', note: '超级文档' },
        { path: '@files/exams/小测.exam.xml', action: 'updated', note: '试卷' },
        { path: '@files/classrooms/课堂.lesson.xml', action: 'updated', note: '课堂' },
        { path: '@files/brief.md', action: 'created', note: '简报' },
        { path: '@files/pelican-bike-3d/src/rig/pose.ts', action: 'created', note: '代码' },
        { path: 'C:/external/photo.png', action: 'created', note: '图片' },
        { path: '@docs/deleted-node-id', action: 'deleted', title: '已删除的教学文档' },
        { path: '高等数学/并不存在的章节', action: 'updated', note: '降级行也要有图标' },
      ],
      sources: [{ title: '官方文档', url: 'https://example.com/spec' }],
    }

    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(React.createElement(DeliveryBlock, { delivery, goalId: 'gA' }))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    const rowIcons = [...div.querySelectorAll('[data-delivery-row="1"] [data-delivery-icon]')].map((el) =>
      el.getAttribute('data-delivery-icon'),
    )
    expect(rowIcons).toEqual(['teach', 'super', 'exam', 'classroom', 'markdown', 'code', 'image', 'teach'])
    for (const icon of div.querySelectorAll('[data-delivery-icon]')) {
      expect(icon.querySelector('svg')).toBeTruthy()
    }
    // 打不开的降级行仍保留图标（无法从路径识别时回退到普通文件图标）
    expect(div.querySelector('[data-delivery-unopenable="1"] [data-delivery-icon="unknown"] svg')).toBeTruthy()
    // 每个参考来源行也有对应的网页图标（不再是只有标题和域名）
    expect(div.querySelector('[data-delivery-source="1"] [data-delivery-icon="web"] svg')).toBeTruthy()

    await act(async () => {
      root.unmount()
    })
  })

  it('files 别名交付路径经 files 区落盘后仍可点开（磁盘存在性复核通过）', async () => {
    const userAbs = 'C:/data/users/u1/goals/gB/files/browser-api-test.md'
    const stat = await mockStorage((p) => p === userAbs)

    setLiveLearnStore(fixtureStore())
    const onOpenFile = vi.fn()
    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: {
            files: [{ path: '@files/browser-api-test.md', action: 'created', note: 'browser 全接口实测清单' }],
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

    expect(stat.mock.calls.map(([p]) => p)).toEqual([userAbs])
    const button = div.querySelector<HTMLButtonElement>('button')
    expect(button).toBeTruthy()
    expect(button!.getAttribute('title')).toBe(userAbs)

    await act(async () => {
      button!.click()
    })
    expect(onOpenFile).not.toHaveBeenCalled()
    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-delivery-open-in-tab="1"]')!.click()
    })
    expect(onOpenFile).toHaveBeenCalledWith(userAbs, 'browser 全接口实测清单')

    await act(async () => {
      root.unmount()
    })
  })
})