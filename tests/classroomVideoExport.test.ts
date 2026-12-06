// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  classroomVideoExtension,
  pickClassroomVideoMime,
} from '../src/components/learn/classroom/useClassroomVideoExport'

describe('课堂视频导出格式选择', () => {
  it('优先 MP4（H.264 + AAC），不支持时才退 WebM', () => {
    const all = new Set([
      'video/webm;codecs=vp9,opus',
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    ])
    expect(pickClassroomVideoMime((mime) => all.has(mime))).toBe(
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    )
    expect(pickClassroomVideoMime((mime) => mime === 'video/webm')).toBe('video/webm')
    expect(pickClassroomVideoMime(() => false)).toBeNull()
  })

  it('扩展名跟 MIME 走：MP4 / WebM', () => {
    expect(classroomVideoExtension('video/mp4;codecs=avc1.42E01E,mp4a.40.2')).toBe('mp4')
    expect(classroomVideoExtension('video/webm;codecs=vp9,opus')).toBe('webm')
  })
})
