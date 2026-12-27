// @vitest-environment happy-dom
/**
 * 'An agent sends a video into the message channel': the bubble side of that promise.
 *
 * The send path (chat.send → resolveChatAttachments → MessageFile) is covered elsewhere; here we
 * pin what the reader actually sees — in the desktop app a lone clip is **streamed** from
 * `moji-media://` (a 338 MB recording must never be read as one base64 string), a real <video>
 * element appears, a lone clip takes its own aspect ratio instead of being cropped to 4:3, and a
 * container Chromium cannot play never claims to be a video at all.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

const readLocalMediaFile = vi.fn(
  async (_path: string): Promise<{ ok: boolean; mime?: string; dataUrl?: string; error?: string }> => ({
    ok: true,
    mime: 'video/mp4',
    dataUrl: 'data:video/mp4;base64,AAAA',
  }),
)
/** Desktop vs plain-browser mode: the streaming protocol only exists in the Electron app */
const env = { electron: false }

vi.mock('../src/lib/localFiles', () => ({
  readLocalMediaFile: (path: string) => readLocalMediaFile(path),
}))
vi.mock('../src/lib/storage', () => ({
  userAbsPath: (rel: string) => 'C:/data/users/u/' + rel,
}))
vi.mock('../src/lib/native', () => ({
  isElectron: () => env.electron,
}))

import { MessageMediaGrid } from '../src/components/agent/panel/MessageMedia'
import { VideoLightbox } from '../src/components/agent/panel/VideoLightbox'
import { clampVideoRatio, isVideoFile, videoRefOf } from '../src/components/agent/panel/messageMediaLayout'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function mount(element: ReturnType<typeof createElement>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(element)
  })
  // let the readLocalMediaFile promise settle
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return { host, root: { unmount: () => act(() => root.unmount()) } }
}

describe('消息气泡里的视频', () => {
  it('桌面端直接给 moji-media:// 流地址，不读字节（大文件也不再被 200MB 上限卡住）', async () => {
    env.electron = true
    readLocalMediaFile.mockClear()
    const { host } = await mount(
      createElement(MessageMediaGrid, {
        files: [{ name: 'recording.mp4', bytes: 338 * 1024 * 1024, rel: 'goals/g1/files/recording.mp4' }],
      }),
    )
    expect(readLocalMediaFile).not.toHaveBeenCalled()
    const video = host.querySelector('video')!
    expect(video.getAttribute('src')).toBe(
      'moji-media://file/' + encodeURIComponent('C:/data/users/u/goals/g1/files/recording.mp4'),
    )
    expect(video.getAttribute('preload')).toBe('metadata')
    env.electron = false
  })

  it('纯浏览器模式没有自定义协议，退回 data URL', async () => {
    env.electron = false
    readLocalMediaFile.mockClear()
    const { host } = await mount(
      createElement(MessageMediaGrid, {
        files: [{ name: 'clip.mp4', bytes: 1024, rel: 'goals/g1/files/clip.mp4' }],
      }),
    )
    expect(readLocalMediaFile).toHaveBeenCalledWith('C:/data/users/u/goals/g1/files/clip.mp4')
    const video = host.querySelector('video')
    expect(video).not.toBeNull()
    expect(video!.getAttribute('src')).toBe('data:video/mp4;base64,AAAA')
    // Collapsed by default: native chrome off, only the hairline progress bar.
    expect(video!.hasAttribute('controls')).toBe(false)
    expect(video!.hasAttribute('muted')).toBe(true)
    expect(host.querySelector('[data-video-progress]')).not.toBeNull()
  })

  it('点视频打开预览窗口：原生控件回来，气泡本身不再变宽', async () => {
    env.electron = true
    const { host } = await mount(
      createElement(MessageMediaGrid, {
        files: [{ name: 'clip.mp4', bytes: 2048, rel: 'goals/g1/files/clip.mp4' }],
      }),
    )
    const tile = host.querySelector('[data-video-tile]') as HTMLElement
    expect(tile).not.toBeNull()
    // Feed state: chrome-free.
    expect(host.querySelector('video')!.hasAttribute('controls')).toBe(false)

    await act(async () => {
      tile.click()
    })
    const frame = document.body.querySelector('[data-lightbox="video"]') as HTMLElement
    expect(frame).not.toBeNull()
    // Over the app, not inside the message DOM (a transformed bubble would clip a fixed layer).
    expect(frame.className).toContain('fixed')
    expect(frame.className).toContain('z-[80]')
    const stage = frame.querySelector('video[data-video-lightbox]') as HTMLVideoElement
    expect(stage).not.toBeNull()
    expect(stage.hasAttribute('controls')).toBe(true)
    // 播放只发生在这个窗口，而且是它自己开始
    expect(stage.hasAttribute('autoplay')).toBe(true)
    expect(stage.getAttribute('src')).toContain('moji-media://')

    // Clicking the clip itself must not close the window — the controls live there.
    await act(async () => {
      stage.click()
    })
    expect(document.body.querySelector('[data-lightbox="video"]')).not.toBeNull()

    // Clicking the mask does.
    await act(async () => {
      frame.click()
    })
    expect(document.body.querySelector('[data-lightbox="video"]')).toBeNull()
    env.electron = false
  })

  it('预览窗口里按 Esc 也能关掉', async () => {
    env.electron = true
    const { host } = await mount(
      createElement(MessageMediaGrid, {
        files: [{ name: 'clip.mp4', bytes: 1, rel: 'goals/g1/files/clip.mp4' }],
      }),
    )
    await act(async () => {
      ;(host.querySelector('[data-video-tile]') as HTMLElement).click()
    })
    expect(document.body.querySelector('[data-lightbox="video"]')).not.toBeNull()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(document.body.querySelector('[data-lightbox="video"]')).toBeNull()
    env.electron = false
  })

  it('预览窗口从气泡里的播放位置接着播，不从 0 开始', async () => {
    env.electron = true
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        createElement(VideoLightbox, {
          file: { name: 'clip.mp4', bytes: 1, rel: 'goals/g1/files/clip.mp4' },
          startAt: 42,
          onClose: () => {},
        }),
      )
    })
    const stage = document.body.querySelector('video[data-video-lightbox]') as HTMLVideoElement
    Object.defineProperty(stage, 'duration', { value: 100, configurable: true })
    await act(async () => {
      stage.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(Number(stage.currentTime)).toBeCloseTo(42, 1)
    await act(async () => {
      root.unmount()
    })
    host.remove()
    env.electron = false
  })

  it('气泡里不自动播放，鼠标经过才静音播；移开即停', async () => {
    env.electron = true
    const { host } = await mount(
      createElement(MessageMediaGrid, {
        files: [{ name: 'clip.mp4', bytes: 1024, rel: 'goals/g1/files/clip.mp4' }],
      }),
    )
    const video = host.querySelector('video')!
    expect(video.hasAttribute('autoplay')).toBe(false)
    expect(video.hasAttribute('controls')).toBe(false)
    expect(video.getAttribute('preload')).toBe('metadata')
    expect(host.querySelector('[data-video-progress]')).not.toBeNull()

    // 挂上去就自己播 = 噪音；这里必须一次都没播
    const play = vi.fn(async () => {})
    const pause = vi.fn()
    video.play = play as unknown as HTMLMediaElement['play']
    video.pause = pause as unknown as HTMLMediaElement['pause']
    expect(play).not.toHaveBeenCalled()

    const tile = host.querySelector('[data-video-tile]') as HTMLElement
    await act(async () => {
      tile.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    expect(play).toHaveBeenCalledTimes(1)
    expect(video.muted).toBe(true)

    await act(async () => {
      tile.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    })
    expect(pause).toHaveBeenCalled()
    env.electron = false
  })

  it('单条视频取自身比例并 contain，不裁切画面', async () => {
    const { host } = await mount(
      createElement(MessageMediaGrid, {
        files: [{ name: 'wide.mp4', bytes: 1024, rel: 'goals/g1/files/wide.mp4' }],
      }),
    )
    const video = host.querySelector('video')!
    expect(video.className).toContain('object-contain')
    Object.defineProperty(video, 'videoWidth', { value: 1920, configurable: true })
    Object.defineProperty(video, 'videoHeight', { value: 1080, configurable: true })
    await act(async () => {
      video.dispatchEvent(new Event('loadedmetadata', { bubbles: true }))
    })
    const frame = video.parentElement as HTMLElement
    // happy-dom normalizes `aspect-ratio: 1.77` to `1.77 / 1`; only the ratio number matters.
    expect(frame.style.aspectRatio.startsWith(String(1920 / 1080))).toBe(true)
  })

  it('多条视频仍走统一宫格（缩略图 cover）', async () => {
    const { host } = await mount(
      createElement(MessageMediaGrid, {
        files: [
          { name: 'a.mp4', bytes: 1, rel: 'goals/g1/files/a.mp4' },
          { name: 'b.mp4', bytes: 1, rel: 'goals/g1/files/b.mp4' },
        ],
      }),
    )
    const videos = [...host.querySelectorAll('video')]
    expect(videos.length).toBe(2)
    expect(videos.every((v) => v.className.includes('object-cover'))).toBe(true)
  })

  it('读不到字节时老老实实显示"读不到"，不假装能播', async () => {
    readLocalMediaFile.mockImplementationOnce(async () => ({ ok: false, error: 'gone' }))
    const { host } = await mount(
      createElement(MessageMediaGrid, {
        files: [{ name: 'lost.mp4', bytes: 1, rel: 'goals/g1/files/lost.mp4' }],
      }),
    )
    expect(host.querySelector('video')).toBeNull()
    expect(host.textContent).toContain('lost.mp4')
  })
})

describe('视频后缀口径与比例夹取', () => {
  it('只有 Chromium 真能播的后缀进气泡播放器', () => {
    for (const name of ['a.mp4', 'b.M4V', 'c.mov', 'd.webm', 'e.mkv']) {
      expect(isVideoFile({ name, bytes: 0 })).toBe(true)
    }
    // 主进程读不到 / Chromium 解不了：当普通文件挂气泡外，不开一个只能报错的播放框
    for (const name of ['old.avi', 'theora.ogv', 'audio.ogg']) {
      expect(isVideoFile({ name, bytes: 0 })).toBe(false)
    }
  })

  it('路径还原：rel 优先，绝对路径其次，@ 别名不算可播放路径', () => {
    expect(videoRefOf({ name: 'a.mp4', bytes: 0, rel: 'goals/g/files/a.mp4' })).toEqual({
      kind: 'userRel',
      value: 'goals/g/files/a.mp4',
    })
    expect(videoRefOf({ name: 'a.mp4', bytes: 0, path: 'D:/clip/a.mp4' })).toEqual({
      kind: 'absolute',
      value: 'D:/clip/a.mp4',
    })
    expect(videoRefOf({ name: 'a.mp4', bytes: 0, path: '@files/a.mp4' })).toBeNull()
    expect(videoRefOf({ name: 'a.mp4', bytes: 0 })).toBeNull()
  })

  it('比例夹在 9:16 与 2.4:1 之间，非法尺寸返回 null', () => {
    expect(clampVideoRatio(1920, 1080)).toBe(1920 / 1080)
    expect(clampVideoRatio(1080, 1920)).toBe(9 / 16)
    expect(clampVideoRatio(3840, 1000)).toBe(2.4)
    expect(clampVideoRatio(0, 1080)).toBeNull()
    expect(clampVideoRatio(Number.NaN, 1080)).toBeNull()
  })
})