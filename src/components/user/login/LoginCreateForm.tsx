import { useState } from 'react'
import { ArrowRight, Eye, EyeOff, KeyRound, LoaderCircle, Sparkles, UserRound } from 'lucide-react'
import type { UserProfile } from '../../../user/types'
import { t } from '../../../i18n'
import { NO_AUTOFILL, NO_AUTOFILL_SECRET } from '../../../lib/autofill'

interface Props {
  /** Whether local explorers already exist (drives the heading and the "back" action) */
  hasUsers: boolean
  onCreate: (profile?: Partial<UserProfile>, apiKey?: string) => void | Promise<unknown>
  onBack: () => void
}

/**
 * New-explorer form: nickname (required) + optional AI API Key with a reveal toggle. Enter submits
 * from either field; the primary action is disabled until a nickname is present. The form owns its
 * field state and is re-mounted per mode change, so leaving and re-entering starts clean.
 */
export default function LoginCreateForm({ hasUsers, onCreate, onBack }: Props) {
  const [nickname, setNickname] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [loading, setLoading] = useState(false)

  const submitNew = async () => {
    const name = nickname.trim()
    if (!name || loading) return
    setLoading(true)
    try {
      await onCreate({ nickname: name }, apiKey.trim() || undefined)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-form">
      <div className="login-form__title">
        <Sparkles size={14} />
        <span>{hasUsers ? t('Start a new journey') : t('Create initial explorer')}</span>
      </div>

      <div className="login-field">
        <label htmlFor="moji-login-nickname" className="login-field__label">
          <span className="login-field__label-main">{t('Nickname')}</span>
        </label>
        <div className="login-field__box">
          <UserRound size={15} className="login-field__icon" />
          <input
            id="moji-login-nickname"
            value={nickname}
            autoFocus
            onChange={(e) => setNickname(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submitNew()
            }}
            placeholder={t('e.g. Xiao Ming')}
            className="login-field__input"
            {...NO_AUTOFILL}
          />
        </div>
      </div>

      <div className="login-field">
        <label htmlFor="moji-login-key" className="login-field__label">
          <span className="login-field__label-main">
            <KeyRound size={12} />
            <span>AI API Key</span>
          </span>
          <span className="login-field__opt">{t('Optional; the Super Tutor needs it to work')}</span>
        </label>
        <div className="login-field__box">
          <input
            id="moji-login-key"
            type={showKey ? 'text' : 'password'}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submitNew()
            }}
            placeholder="sk-…"
            spellCheck={false}
            className="login-field__input login-field__input--mono"
            {...NO_AUTOFILL_SECRET}
          />
          <button
            type="button"
            title={showKey ? t('Hide') : t('Show')}
            aria-label={showKey ? t('Hide') : t('Show')}
            onClick={() => setShowKey((v) => !v)}
            className="login-field__reveal"
          >
            {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <p className="login-field__links">
          <span>
            {t('Top up:')}{' '}
            <a href="https://platform.deepseek.com/top_up" target="_blank" rel="noreferrer">
              https://platform.deepseek.com/top_up
            </a>
          </span>
          <span>
            {t('Create key:')}{' '}
            <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer">
              https://platform.deepseek.com/api_keys
            </a>
          </span>
        </p>
      </div>

      <div className="login-form__actions">
        <button
          type="button"
          className="login-cta"
          onClick={() => void submitNew()}
          disabled={!nickname.trim() || loading}
        >
          {loading ? (
            <LoaderCircle size={15} className="login-cta__spin" />
          ) : (
            <ArrowRight size={15} className="login-cta__arrow" />
          )}
          <span>{t('Enter Unyra')}</span>
        </button>

        {hasUsers && (
          <button type="button" className="login-ghost" onClick={onBack}>
            {t('Back')}
          </button>
        )}
      </div>
    </div>
  )
}