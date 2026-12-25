/**
 * Settings → About: version number, core principles and local-data note.
 */

import { BookOpen, Copy, Cpu, Info, ShieldCheck } from 'lucide-react'
import Logo from '../Logo'
import { pane } from '../Pane'
import { t } from '../../i18n'

export function AboutPanel({ onToast }: { onToast: (msg: string) => void }) {
  const copy = (text: string, label: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => onToast(t('{0} copied', label)))
      .catch(() => onToast(t('Copy failed; please select and copy manually')))
  }

  return (
    <div className={pane(5, true)}>
      {/* Brand hero card */}
      <section className="flex flex-col items-center justify-center rounded-2xl border border-line bg-card/70 p-6 text-center shadow-xs">
        {/* The mark is a wide horizontal wordmark: the baseplate fixes its height, width is free (width = height × 440/270) */}
        <div className="flex h-16 items-center justify-center rounded-2xl border border-line-strong/40 bg-paper-deep px-3 shadow-xs">
          <Logo size={38} />
        </div>

        <h1 className="mt-3 text-[17px] font-bold text-ink-strong tracking-tight">
          {t('Unyra · Exploratory learning')}
        </h1>

        {/* Version copy strip */}
        <div className="mt-4 flex items-center gap-2 rounded-full border border-line-strong/60 bg-paper px-3 py-1 text-[11.5px]">
          <span className="text-ink-faint">{t('Current version')}</span>
          <code className="font-mono font-semibold text-ink-strong">v{__APP_VERSION__}</code>
          <button
            type="button"
            onClick={() => copy(__APP_VERSION__, t('Version number'))}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-seal hover:bg-seal/10 transition"
            title={t('Copy version number')}
          >
            <Copy size={11} />
            <span>{t('Copy')}</span>
          </button>
        </div>
      </section>

      {/* Core features and architecture principles mini cards */}
      <section className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="flex flex-col justify-between rounded-xl border border-line bg-card/60 p-3.5">
          <div className="flex items-center gap-2 text-seal">
            <ShieldCheck size={16} />
            <span className="text-[12.5px] font-semibold text-ink-strong">{t('Local-first')}</span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-soft">
            {t('Notes, profile, and chat history are kept entirely on your computer, available offline and never uploaded to cloud.')}
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-line bg-card/60 p-3.5">
          <div className="flex items-center gap-2 text-seal">
            <Cpu size={16} />
            <span className="text-[12.5px] font-semibold text-ink-strong">{t('Multi-model support')}</span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-soft">
            {t('Freely combine any mainstream provider like DeepSeek, OpenAI, Claude, Ollama, or local private LLMs.')}
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-line bg-card/60 p-3.5">
          <div className="flex items-center gap-2 text-seal">
            <BookOpen size={16} />
            <span className="text-[12.5px] font-semibold text-ink-strong">{t('Paper & ink aesthetic')}</span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-soft">
            {t('Typography tuned for immersive deep reading with antique paper and warm ink tones — easy on the eyes and focused on contemplation.')}
          </p>
        </div>
      </section>

      {/* Feedback and upgrade notice */}
      <div className="rounded-xl border border-line bg-card/60 p-3.5 text-[11px] leading-relaxed text-ink-soft">
        <div className="flex items-center gap-1.5 font-medium text-ink-strong">
          <Info size={13} className="text-seal" />
          <span>{t('About feedback & upgrades')}</span>
        </div>
        <p className="mt-1">
          {t('When reporting issues, please include the copied version number above. Upgrades never affect your data directory; old and new versions mix seamlessly.')}
        </p>
      </div>
    </div>
  )
}
