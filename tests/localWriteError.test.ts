import { describe, expect, it } from 'vitest'
import { describeLocalWriteError } from '../electron/storage/localWriteError'

describe('外部文件写回错误 → 用户文案', () => {
  it('EBUSY（WPS / Word 正打开原文件）要说清是哪个程序占着', () => {
    const err = Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' })
    expect(describeLocalWriteError(err).key).toBe('文件正被其他程序打开（例如 WPS / Word），请关闭它后重试')
  })

  it('ETXTBSY 与 EBUSY 同义', () => {
    expect(describeLocalWriteError({ code: 'ETXTBSY' }).key).toBe(
      '文件正被其他程序打开（例如 WPS / Word），请关闭它后重试',
    )
  })

  it('EPERM / EACCES 说可能是权限也可能被占用', () => {
    expect(describeLocalWriteError({ code: 'EPERM' }).key).toBe('没有写入权限，或文件正被其他程序占用')
    expect(describeLocalWriteError({ code: 'EACCES' }).key).toBe('没有写入权限，或文件正被其他程序占用')
  })

  it('其它错误保留错误码，便于继续排查', () => {
    const failure = describeLocalWriteError({ code: 'EIO' })
    expect(failure.key).toBe('保存失败（{0}）')
    expect(failure.params?.[0]).toBe('EIO')
  })
})
