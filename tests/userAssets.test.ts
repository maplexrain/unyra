/**
 * Discipline for user static assets (assets/) and the avatar field.
 *
 * This group guards the same thing: **profile fields must not carry bytes**. Previously
 * `avatar` only accepted `data:image/...`, so a 256KB base64 string bloated user.yaml into a
 * big file; now it accepts only URLs, capped at 255. Both gates are pinned here — especially
 * the "workarounds to smuggle base64" cases, which are the reason for this change.
 */
import { describe, expect, it } from 'vitest'
import {
  ASSETS_DIR,
  assetFileOf,
  assetRelOf,
  assetUrl,
  isAssetFile,
  isAssetUrl,
} from '../src/user/assets'
import { normalizeAvatar } from '../src/user/profile'
import { AVATAR_MAX_URL } from '../src/user/types'

/** Build a data URL that looks like a real avatar (a small fake base64, but complete in shape) */
const FAKE_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='

describe('用户静态资源目录 (assets)', () => {
  it('目录名就是需求要的 assets', () => {
    expect(ASSETS_DIR).toBe('assets')
  })

  it('文件名与 URL 之间来回换算', () => {
    expect(assetUrl('avatar-1730000000000.png')).toBe('asset:avatar-1730000000000.png')
    expect(assetUrl('assets/avatar-1.jpg')).toBe('asset:avatar-1.jpg')
    expect(assetFileOf('asset:avatar-1.jpg')).toBe('avatar-1.jpg')
    expect(assetRelOf('asset:avatar-1.jpg')).toBe('assets/avatar-1.jpg')
  })

  it('只认图片扩展名（与主进程的写入白名单同一组）', () => {
    for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']) {
      expect(isAssetFile(`avatar-1.${ext}`)).toBe(true)
    }
    // Other binaries must not go this way: the avatar channel once relied on the extension whitelist to block "writing an exe into the avatar path"
    expect(isAssetFile('avatar-1.exe')).toBe(false)
    expect(isAssetFile('avatar-1.sh')).toBe(false)
    expect(isAssetFile('avatar-1')).toBe(false)
  })

  it('名字里不许有路径成分——它来自可手改的 user.yaml，路径穿越在这里就该断了', () => {
    expect(isAssetFile('../secret.png')).toBe(false)
    expect(isAssetFile('a/b.png')).toBe(false)
    expect(isAssetFile('a\\b.png')).toBe(false)
    expect(isAssetFile('..png')).toBe(false)
    expect(assetRelOf('asset:../secret.png')).toBeNull()
    expect(assetRelOf('asset:sub/secret.png')).toBeNull()
    // Wrong prefix, or not this protocol at all
    expect(isAssetUrl('https://example.com/a.png')).toBe(false)
    expect(isAssetUrl('avatar-1.png')).toBe(false)
    expect(isAssetUrl('asset:')).toBe(false)
  })
})

describe('头像字段 (normalizeAvatar)', () => {
  it('接受内置资源地址', () => {
    expect(normalizeAvatar('asset:avatar-1730000000000.png')).toBe('asset:avatar-1730000000000.png')
    expect(normalizeAvatar('  asset:avatar-1.webp  ')).toBe('asset:avatar-1.webp')
  })

  it('接受 http / https 外链', () => {
    expect(normalizeAvatar('https://example.com/a.png')).toBe('https://example.com/a.png')
    expect(normalizeAvatar('http://example.com/a.png')).toBe('http://example.com/a.png')
  })

  it('拒绝 base64 / 任何 data URI——这次改动的由头', () => {
    expect(normalizeAvatar(FAKE_DATA_URL)).toBe('')
    // Uppercase, with parameters, other mime: anything with a data: prefix is rejected,
    // "smuggling in via a different spelling" is exactly the "other means" named in the requirements
    expect(normalizeAvatar('DATA:image/png;base64,AAAA')).toBe('')
    expect(normalizeAvatar('data:image/svg+xml;charset=utf-8,<svg/>')).toBe('')
    expect(normalizeAvatar('data:text/html;base64,AAAA')).toBe('')
  })

  it('长度卡在 255：就算形态绕过去了，体积也放不下一张图', () => {
    expect(AVATAR_MAX_URL).toBe(255)
    // A **shape-valid** but over-long external URL: the length gate works on its own
    const long = 'https://example.com/' + 'a'.repeat(400) + '.png'
    expect(long.length).toBeGreaterThan(AVATAR_MAX_URL)
    expect(normalizeAvatar(long)).toBe('')
    // One that fits within the cap is accepted
    const fit = 'https://example.com/' + 'a'.repeat(AVATAR_MAX_URL - 'https://example.com/'.length - 4) + '.png'
    expect(fit.length).toBe(AVATAR_MAX_URL)
    expect(normalizeAvatar(fit)).toBe(fit)
  })

  it('拒绝其余协议与写不通的值', () => {
    // These are "address-looking" things: javascript: is a script, file: reads the disk, relative addresses have no base
    expect(normalizeAvatar('javascript:alert(1)')).toBe('')
    expect(normalizeAvatar('file:///C:/secret.png')).toBe('')
    expect(normalizeAvatar('//example.com/a.png')).toBe('')
    expect(normalizeAvatar('example.com/a.png')).toBe('')
    expect(normalizeAvatar('asset:../secret.png')).toBe('')
    expect(normalizeAvatar('')).toBe('')
    expect(normalizeAvatar('   ')).toBe('')
    expect(normalizeAvatar(undefined)).toBe('')
    expect(normalizeAvatar(123)).toBe('')
  })
})
