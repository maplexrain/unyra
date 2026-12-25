/**
 * Startup-time automatic data migration scheduler.
 *
 * When the app updates and starts on a new version, if the user's data lags behind the migration
 * index of the current code, trigger the chained migration automatically before loading the
 * teaching docs (hydrateLearnStore), for a seamless upgrade. This avoids new code failing to read
 * the old structure because the user never opened the settings page to run the migration manually.
 *
 * Failure does not block startup: it only logs and returns `migrated: false`. The old data stays
 * on disk as-is and the old parser can still read it — this is the last safety net for migration,
 * do not turn it into a throw.
 */

import { planChain, runChain } from './engine'
import { latestStep } from './scripts'
import { detectSchemaStep } from './version'

export interface AutoMigrateResult {
  migrated: boolean
  fromStep?: number
  toStep?: number
  error?: string
}

/**
 * Check and run migrations automatically when the user scope initializes.
 * Auto-migration is on by default; it can be disabled with autoMigrate: false in schema.json.
 */
export async function autoMigrateIfNeeded(
  uid: string,
  onLog?: (msg: string) => void,
): Promise<AutoMigrateResult> {
  const logger = onLog || ((msg: string) => console.log(`[auto-migrate] ${msg}`))

  try {
    const { step: currentStep, meta } = await detectSchemaStep(uid)
    const targetStep = latestStep()

    // The user explicitly disabled auto-migration
    if (meta?.autoMigrate === false) {
      logger(`User disabled auto-migration (autoMigrate=false); keeping current schema step #${currentStep}`)
      return { migrated: false, fromStep: currentStep, toStep: currentStep }
    }

    const plan = planChain(currentStep, targetStep)

    /**
     * Data is newer than the code: the install was downgraded to an older version, or this machine
     * once ran an unpublished index that was later merged out.
     * It must not be silently treated as 'already up to date' — the code may not understand this
     * data, so it has to be visible to the user.
     */
    if (plan.dataAhead) {
      logger(
        `[Note] Schema step (#${currentStep}) is newer than this build (#${targetStep}): possibly downgraded to an older version, or this machine ran an unpublished migration. Not handled automatically; please verify the data shape.`,
      )
      return { migrated: false, fromStep: currentStep, toStep: currentStep }
    }

    if (plan.isUpToDate || plan.scripts.length === 0) {
      return { migrated: false, fromStep: currentStep, toStep: currentStep }
    }

    logger(
      `Data is behind (step ${currentStep} → step ${targetStep}); starting startup chained auto-migration (${plan.scripts.length} stage(s))…`,
    )

    const res = await runChain(uid, plan.scripts, undefined, logger)

    if (res.ok) {
      logger(`Chained auto-migration completed; data aligned to step ${targetStep}.`)
      return { migrated: true, fromStep: currentStep, toStep: targetStep }
    }

    logger(`Auto-migration aborted with an error: ${res.error}`)
    return { migrated: false, fromStep: currentStep, toStep: currentStep, error: res.error }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    logger(`Auto-migration probe failed: ${msg}`)
    return { migrated: false, error: msg }
  }
}
