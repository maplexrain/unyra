/**
 * Why this module exists: the dev-password unlock segment (password input + 'unlock' button +
 * 'wrong password' hint) was written twice, once in the super-mentor settings and once in the
 * developer tab of global settings, even with verbatim-identical button class names; it was
 * extracted here.
 *
 * The shells at the two call sites (panel container, explanatory text, post-unlock content)
 * differ and stay where they are; this component only owns password input and submit. The
 * credential and validation still go through the single lib/devMode copy.
 */
import { useState } from 'react'
import { unlockDevMode } from '../lib/devMode'
import { NO_AUTOFILL_SECRET } from '../lib/autofill'
import { t } from '../i18n'

interface Props {
  /** Input class name: the two sites write it differently (one a full literal, one assembled from inputBase in settings/fields), passed in verbatim */
  inputClass: string
  /** Password validated: what to show after unlock is decided by the caller */
  onUnlocked: () => void
}

export default function DevUnlock({ inputClass, onUnlocked }: Props) {
  const [password, setPassword] = useState('')
  const [failed, setFailed] = useState(false)
  const submit = () => {
    if (!password) return
    if (!unlockDevMode(password)) {
      setFailed(true)
      setPassword('')
      return
    }
    setFailed(false)
    setPassword('')
    onUnlocked()
  }
  return (
    <>
      <div className="flex items-center gap-2">
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            setFailed(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              submit()
            }
          }}
          placeholder={t('Passphrase')}
          spellCheck={false}
          className={inputClass}
          {...NO_AUTOFILL_SECRET}
        />
        <button
          type="button"
          onClick={submit}
          disabled={!password}
          className="rounded-lg bg-ink px-3.5 py-1.5 text-[12px] font-medium text-paper shadow-sm transition hover:bg-ink-strong disabled:pointer-events-none disabled:opacity-40"
        >
          {t('Unlock')}
        </button>
      </div>
      {failed && <p className="mt-2 text-[11.5px] text-seal-deep">{t('Incorrect passphrase')}</p>}
    </>
  )
}
