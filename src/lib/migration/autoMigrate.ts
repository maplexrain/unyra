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
      logger(`用户已配置关闭自动迁移 (autoMigrate=false)，保持当前数据序号 #${currentStep}`)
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
        `[注意] 数据序号 (#${currentStep}) 比当前代码 (#${targetStep}) 还新：` +
          `可能是装回了旧版本，或本机跑过尚未发布的迁移。不会自动处理，请确认数据形状。`,
      )
      return { migrated: false, fromStep: currentStep, toStep: currentStep }
    }

    if (plan.isUpToDate || plan.scripts.length === 0) {
      return { migrated: false, fromStep: currentStep, toStep: currentStep }
    }

    logger(
      `检测到数据落后 (第 ${currentStep} 次 → 第 ${targetStep} 次)，正在启动启动期自动链式迁移（共 ${plan.scripts.length} 个阶段）…`,
    )

    const res = await runChain(uid, plan.scripts, undefined, logger)

    if (res.ok) {
      logger(`自动链式迁移成功完成，数据已对齐至第 ${targetStep} 次。`)
      return { migrated: true, fromStep: currentStep, toStep: targetStep }
    }

    logger(`自动迁移执行遇到异常中断：${res.error}`)
    return { migrated: false, fromStep: currentStep, toStep: currentStep, error: res.error }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    logger(`自动迁移探测失败：${msg}`)
    return { migrated: false, error: msg }
  }
}
