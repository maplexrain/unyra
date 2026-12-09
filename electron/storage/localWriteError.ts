/**
 * 把 Node 的写入错误翻成用户能据以行动的文案。
 *
 * Windows 上「文件被 Word / WPS 打开」不是权限问题，而是共享冲突（EBUSY / ETXTBSY）；
 * 只说“保存失败”用户不知道该关哪个程序。这里单独成纯函数，主进程和测试共用。
 */
export interface LocalWriteFailure {
  /** 中文原文即键，与 electron/i18n 的约定一致 */
  key: string
  params?: Array<string | number>
}

export function describeLocalWriteError(err: unknown): LocalWriteFailure {
  const e = err as NodeJS.ErrnoException | undefined
  const code = e?.code ?? ''
  if (code === 'EBUSY' || code === 'ETXTBSY') {
    return { key: '文件正被其他程序打开（例如 WPS / Word），请关闭它后重试' }
  }
  if (code === 'EPERM' || code === 'EACCES') {
    return { key: '没有写入权限，或文件正被其他程序占用' }
  }
  if (code === 'EROFS') return { key: '文件所在位置是只读的' }
  if (code === 'ENOSPC') return { key: '磁盘空间不足，保存失败' }
  return { key: '保存失败（{0}）', params: [code || e?.message || '未知错误'] }
}
