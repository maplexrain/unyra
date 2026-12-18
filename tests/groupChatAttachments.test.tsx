// @vitest-environment happy-dom
/**
 * Group chat with attachments: the bridge saves files into the goal temp directory, then drops
 * metadata-only refs (alias path + type/size) into the group message and role inbound. The agent
 * reads contents on demand via tools; the saving itself is covered by tempFiles tests.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/learn/agent/tempFiles', () => ({
  savePendingToTemp: vi.fn(async (goalId: string, images: { name: string }[], files: { name: string }[]) => ({
    images: images.map((p, i) => ({
      id: `stored-img-${i}`,
      name: p.name,
      rel: `goals/${goalId}/files/temp/stored-img-${i}.png`,
      path: `@files/temp/stored-img-${i}.png`,
      mime: 'image/png',
      bytes: 10,
    })),
    files: files.map((p, i) => ({
      name: p.name,
      rel: `goals/${goalId}/files/temp/stored-file-${i}.txt`,
      path: `@files/temp/stored-file-${i}.txt`,
      mime: 'text/plain',
      bytes: 20,
      binary: false,
    })),
    error: undefined,
  })),
}))

import { getGroupChatMessages } from '../src/learn/groupChat'
import type { PendingFile, PendingImage } from '../src/agent/types'
import { resetChannelRegistry, setRoleWorkDispatcher, type RoleTurnRequest } from '../src/learn/roleWork/dispatch'
import { setGroupTriageRunner } from '../src/learn/roleWork/groupTriage'
import { savePendingToTemp } from '../src/learn/agent/tempFiles'
import type { LearnStore } from '../src/learn/types'
import { useGroupChatBridge, type GroupChatBridge } from '../src/components/learn/workspace/useGroupChatBridge'

const pendingImage: PendingImage = {
  id: 'p-img',
  name: '猫.png',
  bytes: 10,
  file: new File([new Uint8Array([1, 2, 3])], '猫.png', { type: 'image/png' }),
  previewUrl: '',
}
const pendingFile: PendingFile = { id: 'p-doc', name: '说明.txt', bytes: 20, text: '正文' }

describe('群聊附件', () => {
  afterEach(() => {
    setRoleWorkDispatcher(null)
    setGroupTriageRunner(null)
    resetChannelRegistry()
  })

  it('带附件发送：先落到临时目录，再把 images / files 元信息引用放进群消息与 role 入站', async () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))

    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-attach',
            agents: [{ id: 'tutor', name: '导师龟' }],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    const ok = await bridge!.send('@导师龟 看附件', ['tutor'], undefined, {
      images: [pendingImage],
      files: [pendingFile],
    })
    expect(ok).toBe(true)
    expect(savePendingToTemp).toHaveBeenCalledWith('g-attach', [pendingImage], [pendingFile])
    expect(started).toHaveLength(1)
    expect(started[0]!.images?.map((i) => i.name)).toEqual(['猫.png'])
    expect(started[0]!.images?.[0]?.path).toBe('@files/temp/stored-img-0.png')
    expect(started[0]!.files?.map((f) => f.name)).toEqual(['说明.txt'])
    expect(started[0]!.files?.[0]?.path).toBe('@files/temp/stored-file-0.txt')
    const logged = getGroupChatMessages().find((m) => m.goalId === 'g-attach')
    expect(logged?.attachments?.images?.[0]?.rel).toBe('goals/g-attach/files/temp/stored-img-0.png')
    expect(logged?.attachments?.images?.[0]?.path).toBe('@files/temp/stored-img-0.png')
    expect(logged?.attachments?.files?.[0]?.rel).toBe('goals/g-attach/files/temp/stored-file-0.txt')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('附件转存失败：拒绝发送并保留原话，不落一条没有附件的群消息', async () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-attach-fail',
            agents: [{ id: 'tutor', name: '导师龟' }],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    vi.mocked(savePendingToTemp).mockResolvedValueOnce({ images: [], files: [], error: '图片存盘失败' })

    await expect(
      bridge!.send('@导师龟 看附件', ['tutor'], undefined, { images: [pendingImage] }),
    ).rejects.toThrow('图片存盘失败')
    expect(getGroupChatMessages().some((m) => m.goalId === 'g-attach-fail')).toBe(false)

    act(() => {
      root.unmount()
    })
    host.remove()
  })
})