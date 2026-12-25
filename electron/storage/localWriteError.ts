/**
 * Translate Node write errors into actionable messages for the user.
 *
 * On Windows, "file open in Word / WPS" is not a permission problem but a sharing lock
 * (EBUSY / ETXTBSY); saying only "save failed" does not tell the user which program to close.
 * Kept as a standalone pure function shared by the main process and tests.
 */
export interface LocalWriteFailure {
  /** The English dictionary key, matching the convention in electron/i18n */
  key: string
  params?: Array<string | number>
}

export function describeLocalWriteError(err: unknown): LocalWriteFailure {
  const e = err as NodeJS.ErrnoException | undefined
  const code = e?.code ?? ''
  if (code === 'EBUSY' || code === 'ETXTBSY') {
    return { key: 'The file is open in another program (e.g. WPS / Word). Close it and try again.' }
  }
  if (code === 'EPERM' || code === 'EACCES') {
    return { key: 'No write permission, or the file is in use by another program' }
  }
  if (code === 'EROFS') return { key: 'The file location is read-only' }
  if (code === 'ENOSPC') return { key: 'Not enough disk space; save failed' }
  return { key: 'Save failed ({0})', params: [code || e?.message || 'Unknown error'] }
}
