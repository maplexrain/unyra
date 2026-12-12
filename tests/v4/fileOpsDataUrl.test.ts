import { describe, expect, it } from 'vitest'
import { arrayBufferToDataUrl } from '../../src/learn/v4/fileOps'

describe('arrayBufferToDataUrl', () => {
  it('带 charset 的 MIME 只保留主类型，主进程才认得出 base64', () => {
    const bytes = new TextEncoder().encode('hello')
    expect(arrayBufferToDataUrl(bytes, 'text/markdown;charset=utf-8')).toBe(
      'data:text/markdown;base64,aGVsbG8=',
    )
    expect(arrayBufferToDataUrl(bytes, 'text/plain;charset=utf-8')).toBe('data:text/plain;base64,aGVsbG8=')
  })

  it('没有 MIME 时退回二进制流', () => {
    expect(arrayBufferToDataUrl(new Uint8Array([0, 255]).buffer, '')).toBe(
      'data:application/octet-stream;base64,AP8=',
    )
  })

  it('空文件也产出合法 data URL，主进程按 0 字节落盘', () => {
    expect(arrayBufferToDataUrl(new Uint8Array(), 'text/plain;charset=utf-8')).toBe(
      'data:text/plain;base64,',
    )
  })
})
