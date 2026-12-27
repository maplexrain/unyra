/**
 * Streaming contract for local media (`moji-media://`).
 *
 * The bug this pins: a 338 MB lesson recording could not play at all, because `<video src>` was fed
 * a base64 data URL read through a channel capped at 200 MB. Media now streams from a Range-capable
 * custom protocol; the pure parts (URL shape, allowlist, mime) live in shared/media-stream and are
 * asserted here — the protocol handler in electron/media-protocol is the same three checks.
 */
import { describe, expect, it } from 'vitest'
import {
  isStreamableMedia,
  mediaExtOf,
  mediaStreamPathOf,
  mediaStreamUrl,
  streamableMediaMime,
  STREAMABLE_MEDIA_EXTS,
} from '../shared/media-stream'

describe('本地媒体流地址', () => {
  it('绝对路径编成一个不透明段，能原样还原（含 Windows 盘符与空格）', () => {
    const path = 'C:\\Users\\maxwell\\AppData\\Roaming\\unyra\\users\\u\\goals\\g\\files\\Ada Wong 1.mp4'
    const url = mediaStreamUrl(path)
    expect(url.startsWith('moji-media://file/')).toBe(true)
    expect(url).not.toContain('\\')
    expect(url).not.toContain(' ')
    expect(mediaStreamPathOf(url)).toBe(path)
  })

  it('不是本协议 / 残缺的地址返回空串，交给调用方当"读不到"', () => {
    expect(mediaStreamPathOf('moji-media://file/%E0%A4%A')).toBe('')
    expect(mediaStreamPathOf('https://example.com/a.mp4')).toBe('')
    expect(mediaStreamPathOf('moji-pdf://doc/x.pdf')).toBe('')
  })

  it('后缀白名单只放视频与音频，图片仍走 data URL', () => {
    for (const p of ['a.mp4', 'b.MOV', 'c.webm', 'd.mkv', 'e.m4v', 'f.mp3', 'g.flac', 'h.m4a']) {
      expect(isStreamableMedia(p)).toBe(true)
    }
    for (const p of ['shot.png', 'paper.pdf', 'notes.md', 'old.avi', 'theora.ogv', 'noext']) {
      expect(isStreamableMedia(p)).toBe(false)
    }
  })

  it('mime 跟着后缀走：播放器拿到 video/* 才会画第一帧', () => {
    expect(streamableMediaMime('x.mp4')).toBe('video/mp4')
    expect(streamableMediaMime('x.MKV')).toBe('video/x-matroska')
    expect(streamableMediaMime('x.mov')).toBe('video/quicktime')
    expect(streamableMediaMime('x.mp3')).toBe('audio/mpeg')
    expect(streamableMediaMime('x.unknown')).toBe('application/octet-stream')
    expect(new Set(STREAMABLE_MEDIA_EXTS).size).toBe(STREAMABLE_MEDIA_EXTS.length)
  })

  it('后缀提取只认最后一段，目录里的点不当后缀', () => {
    expect(mediaExtOf('C:/a.b/clip.mp4')).toBe('.mp4')
    expect(mediaExtOf('C:/a.b/clip')).toBe('')
    expect(mediaExtOf('.gitignore')).toBe('')
    expect(mediaExtOf('clip.mp4?x=1')).toBe('.mp4')
  })
})