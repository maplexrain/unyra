// @vitest-environment happy-dom
/**
 * Watch position of message videos (per device, localStorage).
 *
 * The inline player has no controls until the message is opened, so resuming where you stopped is
 * the only way back into a clip. Contract: written at most every few seconds by the tile, a finished
 * clip is forgotten instead of resumed at the tail, and a corrupted map never breaks the list.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearVideoPositions,
  rememberVideoPosition,
  savedVideoPosition,
  VIDEO_PROGRESS_MAX,
  videoProgressKey,
} from '../src/components/agent/panel/videoPlayback'
import type { MessageFile } from '../src/agent/types'

const KEY = 'moji:video-progress:v1'
const clip: MessageFile = { name: 'clip.mp4', bytes: 1, rel: 'goals/g1/files/clip.mp4' }

beforeEach(() => {
  clearVideoPositions()
})

describe('消息视频的播放记录', () => {
  it('rel 优先做键：同一份文件换个消息也能接着看', () => {
    expect(videoProgressKey(clip)).toBe('goals/g1/files/clip.mp4')
    expect(videoProgressKey({ name: 'a.mp4', bytes: 1, path: 'D:/x/a.mp4' })).toBe('D:/x/a.mp4')
    expect(videoProgressKey({ name: 'a.mp4', bytes: 1 })).toBe('a.mp4')
  })

  it('写入后能读回，整秒保存（不存浮点噪声）', () => {
    rememberVideoPosition('goals/g1/files/clip.mp4', 42.87, 300)
    expect(savedVideoPosition('goals/g1/files/clip.mp4')).toBe(42)
  })

  it('不到 1 秒不写：开头那一瞬不值得一条记录', () => {
    rememberVideoPosition('k', 0.4, 300)
    expect(savedVideoPosition('k')).toBe(0)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('看到结尾就忘掉：下次从头播，而不是从尾部续 3 秒', () => {
    rememberVideoPosition('k', 100, 300)
    expect(savedVideoPosition('k')).toBe(100)
    rememberVideoPosition('k', 298, 300)
    expect(savedVideoPosition('k')).toBe(0)
  })

  it('键为空 / 时间非法时安静跳过', () => {
    rememberVideoPosition('', 10, 300)
    rememberVideoPosition('k', Number.NaN, 300)
    expect(savedVideoPosition('k')).toBe(0)
  })

  it('表被写坏时当作没有记录，不抛错', () => {
    localStorage.setItem(KEY, '{not json')
    expect(savedVideoPosition('k')).toBe(0)
    localStorage.setItem(KEY, '[1,2,3]')
    expect(savedVideoPosition('k')).toBe(0)
  })

  it('条目上限：超出后丢最旧的，表不会无限增长', () => {
    for (let i = 0; i < VIDEO_PROGRESS_MAX + 20; i++) rememberVideoPosition(`k${i}`, 5, 300)
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    expect(Object.keys(all).length).toBe(VIDEO_PROGRESS_MAX)
    expect(all.k0).toBeUndefined()
    expect(all[`k${VIDEO_PROGRESS_MAX + 19}`]).toBeDefined()
  })
})