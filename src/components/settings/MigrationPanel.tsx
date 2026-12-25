import { useCallback, useEffect, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Copy,
  Database,
  FileCode2,
  History,
  Play,
  RefreshCw,
  Terminal,
  Trash2,
} from 'lucide-react'
import { activeUserId } from '../../user/store'
import { LATEST_SCHEMA_STEP, MIGRATION_SCRIPTS, RELEASED_SCHEMA_STEP } from '../../lib/migration/scripts'
import { planChain, runChain, runSingleScript } from '../../lib/migration/engine'
import { detectSchemaStep, saveSchemaMeta } from '../../lib/migration/version'
import type { MigrationScript, SchemaMeta } from '../../lib/migration/types'
import Switch from '../Switch'
import { pane } from '../Pane'
import { t } from '../../i18n'

interface Props {
  onToast: (msg: string) => void
}

/** Format a timestamp */
const fmtTime = (ts: number): string =>
  new Date(ts).toLocaleString([], {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

/** Old history records only carry version ranges; new records carry a serial number */
const historyLabel = (h: { step?: number; fromVersion?: string; toVersion?: string }): string =>
  typeof h.step === 'number'
    ? t('Attempt {0}', String(h.step))
    : h.fromVersion && h.toVersion
      ? `v${h.fromVersion} → v${h.toVersion}`
      : t('Early migration')

export function MigrationPanel({ onToast }: Props) {
  const uid = activeUserId() || 'default'

  // Current data state (serial, not version)
  const [currentStep, setCurrentStep] = useState<number>(LATEST_SCHEMA_STEP)
  const [meta, setMeta] = useState<SchemaMeta | undefined>()
  const [loading, setLoading] = useState<boolean>(true)

  // Run state
  const [running, setRunning] = useState<boolean>(false)
  const [activeStepId, setActiveStepId] = useState<string | null>(null)
  const [logs, setLogs] = useState<string[]>([])
  const [copiedLog, setCopiedLog] = useState<boolean>(false)

  const appendLog = useCallback((msg: string) => {
    setLogs((prev) => [...prev, msg])
  }, [])

  // Probe the current data serial
  const refreshStatus = useCallback(async () => {
    setLoading(true)
    try {
      const res = await detectSchemaStep(uid)
      setCurrentStep(res.step)
      setMeta(res.meta)
    } finally {
      setLoading(false)
    }
  }, [uid])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  // Plan chained migration
  const chainPlan = planChain(currentStep, LATEST_SCHEMA_STEP)

  // Toggle startup auto-migration
  const toggleAutoMigrate = async (enabled: boolean) => {
    if (!meta) return
    const nextMeta: SchemaMeta = {
      ...meta,
      autoMigrate: enabled,
      updatedAt: Date.now(),
    }
    setMeta(nextMeta)
    await saveSchemaMeta(uid, nextMeta)
    onToast(enabled ? t('Startup auto-migration enabled') : t('Auto-migration disabled (run manually here after upgrading)'))
  }

  // Run a single-step migration
  const handleRunSingle = async (script: MigrationScript) => {
    if (running) return
    setRunning(true)
    setActiveStepId(script.id)
    appendLog(t('>>> Running migration step {0}: {1}', script.step, script.title))

    try {
      const res = await runSingleScript(uid, script, appendLog)
      if (res.ok) {
        onToast(t('Migration script "{0}" succeeded', script.title))
        await refreshStatus()
      } else {
        onToast(t('Migration failed: {0}', res.error || t('Unknown error')))
      }
    } finally {
      setRunning(false)
      setActiveStepId(null)
    }
  }

  // Run the full chain migration
  const handleRunChain = async () => {
    if (running) return
    if (chainPlan.scripts.length === 0) {
      onToast(t('Data is up to date; no chained migration needed'))
      return
    }

    setRunning(true)
    appendLog(t('>>> Starting chained data migration (step {0} → step {1})', chainPlan.currentStep, chainPlan.targetStep))

    try {
      const res = await runChain(
        uid,
        chainPlan.scripts,
        (cur, total, script) => {
          setActiveStepId(script.id)
          appendLog(t('--- [Stage {0}/{1}] Migration step {2}: {3} ---', cur, total, script.step, script.title))
        },
        appendLog,
      )

      if (res.ok) {
        onToast(t('Chained migration complete! Data is now at step {0}', String(LATEST_SCHEMA_STEP)))
        await refreshStatus()
      } else {
        onToast(t('Migration interrupted: {0}', res.error || t('Unknown error')))
      }
    } finally {
      setRunning(false)
      setActiveStepId(null)
    }
  }

  // Copy logs
  const handleCopyLogs = () => {
    if (!logs.length) return
    navigator.clipboard.writeText(logs.join('\n')).catch(() => {})
    setCopiedLog(true)
    setTimeout(() => setCopiedLog(false), 1500)
  }

  const ahead = currentStep > LATEST_SCHEMA_STEP
  const upToDate = currentStep === LATEST_SCHEMA_STEP

  return (
    <div className={pane(4, true)}>
      {/* Header intro card */}
      <div className="shrink-0 flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Database size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('Data migration')}</h2>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading || running}
            onClick={() => void refreshStatus()}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-paper px-2.5 py-1 text-[11px] font-medium text-ink-soft transition hover:bg-paper-deep hover:text-ink disabled:opacity-40 shadow-2xs"
            title={t('Recheck current migration index')}
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            <span>{t('Refresh status')}</span>
          </button>
          <div className="flex items-center gap-1.5 rounded-full border border-seal/30 bg-seal/10 px-2.5 py-1 text-[11px] text-seal-deep">
            <span className="font-mono font-bold">{t('Attempt {0}', String(LATEST_SCHEMA_STEP))}</span>
            <span>{t('Latest migration index')}</span>
          </div>
        </div>
      </div>

      {/* 1. Current data step and marker */}
      <section className="shrink-0 rounded-xl border border-line bg-card/60 p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FileCode2 size={15} className="text-seal" />
              <h3 className="text-[13px] font-medium text-ink-strong">{t('Data migration index')}</h3>
            </div>
            <p className="mt-1 text-[11.5px] text-ink-faint">
              {t(
                'schema.json records only the last applied migration, not a version; versions now belong to app releases.',
              )}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                ahead
                  ? 'border-red-500/30 bg-red-500/10 text-red-700'
                  : upToDate
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-700'
              }`}
              title={
                ahead
                  ? t(
                      'Data index is newer than this code: you may have downgraded or run an unreleased migration. This code may not read the data.',
                    )
                  : undefined
              }
            >
              <CheckCircle2 size={12} />
              <span>
                {ahead
                  ? t('Data index is ahead of code (step {0} > step {1})', String(currentStep), String(LATEST_SCHEMA_STEP))
                  : upToDate
                    ? t('Data is up to date (step {0})', String(currentStep))
                    : t('Pending migration: step {0} → step {1}', String(currentStep), String(LATEST_SCHEMA_STEP))}
              </span>
            </span>
          </div>
        </div>

        {/* Detailed metrics row */}
        <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-3 border-t border-line/60">
          <div className="rounded-lg border border-line bg-paper-deep/50 p-2.5">
            <span className="text-[10.5px] text-ink-faint">{t('Current data index')}</span>
            <div className="mt-0.5 font-mono text-[13px] font-bold text-ink-strong">
              {t('Attempt {0}', String(currentStep))}
            </div>
          </div>

          <div className="rounded-lg border border-line bg-paper-deep/50 p-2.5">
            <span className="text-[10.5px] text-ink-faint">{t('Marker file')}</span>
            <div className="mt-0.5 truncate font-mono text-[11.5px] text-ink-soft" title="schema.json">
              users/{uid}/schema.json
            </div>
          </div>

          <div className="rounded-lg border border-line bg-paper-deep/50 p-2.5">
            <span className="text-[10.5px] text-ink-faint">{t('Last updated')}</span>
            <div className="mt-0.5 font-mono text-[11.5px] text-ink-soft">
              {meta?.updatedAt ? fmtTime(meta.updatedAt) : t('Recorded')}
            </div>
          </div>
        </div>

        {/* Startup auto-migration policy toggle */}
        <div className="mt-3.5 pt-3 border-t border-line/60">
          <Switch
            on={meta?.autoMigrate !== false}
            onChange={(next) => void toggleAutoMigrate(next)}
            label={t('Detect and upgrade data schema automatically on launch')}
            hint={t('When on, pending migrations run in order before startup loading on future upgrades—no manual click needed.')}
          />
        </div>
      </section>

      {/* 2. Data migration script list */}
      <section className="shrink-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database size={15} className="text-seal" />
            <h3 className="text-[13px] font-semibold text-ink-strong">{t('Migration script library')}</h3>
          </div>

          {chainPlan.scripts.length > 0 && (
            <button
              type="button"
              disabled={running}
              onClick={() => void handleRunChain()}
              className="flex items-center gap-1.5 rounded-xl bg-seal px-3.5 py-1.5 text-[11.5px] font-medium text-white shadow-2xs hover:bg-seal-deep disabled:opacity-40"
            >
              <Play size={12} className={running ? 'animate-pulse' : ''} />
              <span>{t('Migrate to step {0} in one click', String(LATEST_SCHEMA_STEP))}</span>
            </button>
          )}
        </div>

        {MIGRATION_SCRIPTS.length === 0 ? (
          <div className="rounded-xl border border-line bg-card/60 p-6 text-center shadow-2xs">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
              <CheckCircle2 size={20} />
            </div>
            <h4 className="mt-3 text-[13px] font-semibold text-ink-strong">
              {t('No pending migration scripts')}
            </h4>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-faint max-w-[480px] mx-auto">
              {t(
                'Data is at migration step {0}. Add a numbered step in scripts.ts whenever the data shape changes; it appears here automatically.',
                String(LATEST_SCHEMA_STEP),
              )}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {MIGRATION_SCRIPTS.map((script) => {
              const isApplied = currentStep >= script.step
              const isPending = chainPlan.scripts.some((s) => s.id === script.id)
              const isStepActive = activeStepId === script.id
              const isDraft = script.step > RELEASED_SCHEMA_STEP

              return (
                <div
                  key={script.id}
                  className={`rounded-xl border p-3.5 transition shadow-2xs ${
                    isStepActive
                      ? 'border-seal bg-seal/5 ring-2 ring-seal/20'
                      : isApplied
                        ? 'border-line bg-card/60'
                        : 'border-line/80 bg-paper-deep/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/60 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-paper-deep px-2 py-0.5 font-mono text-[11px] font-bold text-ink-strong">
                        {t('Attempt {0}', String(script.step))}
                      </span>
                      <h5 className="text-[12.5px] font-bold text-ink-strong">{t(script.title)}</h5>
                      {isDraft && (
                        <span
                          className="rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-700"
                          title={t('This step has not shipped publicly; it can be merged into the previous migration before release')}
                        >
                          {t('Unreleased · mergeable')}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isApplied
                            ? 'bg-emerald-500/15 text-emerald-700'
                            : isPending
                              ? 'bg-amber-500/15 text-amber-700'
                              : 'bg-line/60 text-ink-faint'
                        }`}
                      >
                        {isApplied ? t('Applied') : isPending ? t('Pending') : t('Rerunnable')}
                      </span>

                      <button
                        type="button"
                        disabled={running}
                        onClick={() => void handleRunSingle(script)}
                        className="flex items-center gap-1 rounded-lg border border-line bg-paper px-2.5 py-1 text-[11px] font-medium text-ink-soft transition hover:bg-paper-deep hover:text-ink disabled:opacity-40 shadow-2xs"
                      >
                        <Play size={10} className={isStepActive ? 'animate-spin' : ''} />
                        <span>{isStepActive ? t('Running…') : isApplied ? t('Run again') : t('Run step')}</span>
                      </button>
                    </div>
                  </div>

                  <div className="mt-2.5">
                    <p className="text-[11.5px] leading-relaxed text-ink-soft">{t(script.summary)}</p>
                    {script.changes.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5 pl-4 text-[11px] text-ink-faint list-disc">
                        {script.changes.map((c, i) => (
                          <li key={i}>{t(c)}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* 3. Migration history */}
      <section className="shrink-0 rounded-xl border border-line bg-card/60 p-4 shadow-2xs">
        <div className="flex items-center gap-2 mb-2">
          <History size={14} className="text-seal" />
          <h3 className="text-[13px] font-medium text-ink-strong">{t('Migration history')}</h3>
        </div>

        {meta?.history && meta.history.length > 0 ? (
          <ul className="divide-y divide-line/60 text-[11.5px]">
            {meta.history.map((h, idx) => (
              <li key={idx} className="flex items-center justify-between py-2 text-ink-soft">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-ink-strong">{historyLabel(h)}</span>
                  <span className="text-ink-faint">{h.details ? t(h.details) : t('Migration complete')}</span>
                </div>
                <span className="font-mono text-[10.5px] text-ink-faint">{fmtTime(h.migratedAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[11.5px] text-ink-faint">
            {t('No migration history (data initialized at step {0}).', String(currentStep))}
          </p>
        )}
      </section>

      {/* 4. Migration run log (Console) */}
      {logs.length > 0 && (
        <section className="shrink-0 rounded-xl border border-line bg-sunken p-3.5 shadow-sm">
          <div className="flex items-center justify-between pb-2 border-b border-line/60">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-ink-strong">
              <Terminal size={13} className="text-seal" />
              <span>{t('Migration logs (Console)')}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyLogs}
                className="flex items-center gap-1 rounded-md border border-line bg-paper px-2 py-0.5 text-[10.5px] text-ink-soft hover:bg-paper-deep"
                title={t('Copy logs')}
              >
                {copiedLog ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                <span>{copiedLog ? t('Copied') : t('Copy')}</span>
              </button>
              <button
                type="button"
                onClick={() => setLogs([])}
                className="flex items-center gap-1 rounded-md border border-line bg-paper px-2 py-0.5 text-[10.5px] text-ink-soft hover:bg-paper-deep"
                title={t('Clear logs')}
              >
                <Trash2 size={11} />
                <span>{t('Clear')}</span>
              </button>
            </div>
          </div>

          <div className="mt-2.5 max-h-[140px] overflow-y-auto rounded-lg bg-paper/60 p-2.5 font-mono text-[11px] leading-relaxed text-ink-soft">
            {logs.map((log, i) => (
              <div key={i} className="whitespace-pre-wrap">
                {log}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
