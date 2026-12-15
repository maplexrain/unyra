/**
 * Translate Node write errors into actionable messages for the user.
 *
 * On Windows, "file open in Word / WPS" is not a permission problem but a sharing lock
 * (EBUSY / ETXTBSY); saying only "save failed" does not tell the user which program to close.
 * Kept as a standalone pure function shared by the main process and tests.
 */
export interface LocalWriteFailure {
  /** The Chinese source text is the key, matching the convention in electron/i18n */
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
