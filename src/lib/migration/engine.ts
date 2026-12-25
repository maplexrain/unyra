/**
 * Chained data migration execution engine.
 *
 * Responsibilities:
 * 1. Plan which steps run by **sequence number** (all with `step > current number`, ascending);
 * 2. Build an isolated migration runtime context (MigrationContext);
 * 3. Execute step by step, write audit history, advance `schemaStep`.
 *
 * The only difference from the earlier version: planning is no longer 'find scripts chained head to
 * tail within the version range', but 'pick those with a number greater than current'. The fallback
 * branch is gone, and a step can no longer be skipped due to misaligned version numbers.
 */

import {
  listDir,
  mkdir,
  movePath,
  readJson,
  readText,
  readYaml,
  removePath,
  userRel,
  writeJson,
  writeText,
  writeYaml,
} from '../storage'
import { latestStep, MIGRATION_SCRIPTS } from './scripts'
import type {
  ChainPlan,
  MigrationContext,
  MigrationHistoryItem,
  MigrationScript,
  MigrationStepResult,
  SchemaMeta,
} from './types'
import { detectSchemaStep, saveSchemaMeta } from './version'

/**
 * Plan the migration chain: scripts with a number greater than `fromStep`, ascending by number.
 *
 * **No knowledge of the installed app version is needed here** — only 'which step has already run';
 * the unrun steps are filled in order. Skipping generations or versions does not matter: the
 * scripts are linear, so 1, 2, 3 run in sequence.
 */
export function planChain(fromStep: number, toStep: number = latestStep()): ChainPlan {
  const scripts = MIGRATION_SCRIPTS.filter((s) => s.step > fromStep && s.step <= toStep).sort(
    (a, b) => a.step - b.step,
  )
  return {
    currentStep: fromStep,
    targetStep: toStep,
    scripts,
    isUpToDate: scripts.length === 0,
    dataAhead: fromStep > toStep,
  }
}

/** Build the migration context */
export function createMigrationContext(uid: string, onLog: (msg: string) => void): MigrationContext {
  return {
    uid,
    userDir: userRel(uid),
    storage: {
      readJson: (rel: string) => readJson(rel),
      writeJson: (rel: string, data: unknown) => writeJson(rel, data),
      readYaml: (rel: string) => readYaml(rel),
      writeYaml: (rel: string, data: unknown) => writeYaml(rel, data),
      readText: (rel: string) => readText(rel),
      writeText: (rel: string, content: string) => writeText(rel, content),
      listDir: (rel: string) => listDir(rel),
      removePath: (rel: string) => removePath(rel),
      mkdir: (rel: string) => mkdir(rel),
      movePath: (from: string, to: string) => movePath(from, to),
    },
    log: (msg: string) => {
      const time = new Date().toLocaleTimeString()
      onLog(`[${time}] ${msg}`)
    },
  }
}

/** Execute a single migration script */
export async function runSingleScript(
  uid: string,
  script: MigrationScript,
  onLog: (msg: string) => void,
): Promise<MigrationStepResult> {
  const ctx = createMigrationContext(uid, onLog)
  ctx.log(`========== Running migration step ${script.step}: ${script.title} (${script.id}) ==========`)

  try {
    const res = await script.migrate(ctx)
    if (!res.ok) {
      ctx.log(`[Error] Migration step ${script.step} failed: ${res.error || 'unknown reason'}`)
      return res
    }

    const { step: prevStep, meta: prevMeta } = await detectSchemaStep(uid)
    const historyItem: MigrationHistoryItem = {
      step: script.step,
      scriptId: script.id,
      migratedAt: Date.now(),
      success: true,
      modifiedFiles: res.modifiedFiles,
      details: res.details,
    }

    /**
     * The number only advances, never goes back: rerunning an earlier single script (there is a
     * 're-run' in the UI) must not move the number backward, or the next startup would rerun the later
     * scripts again.
     */
    const nextMeta: SchemaMeta = {
      ...(prevMeta ?? {}),
      schemaStep: Math.max(prevStep, script.step),
      updatedAt: Date.now(),
      history: [...(prevMeta?.history ?? []), historyItem],
    }

    await saveSchemaMeta(uid, nextMeta)
    ctx.log(`[Done] Migration step ${script.step} succeeded; current schema step = ${nextMeta.schemaStep}.`)
    return res
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err)
    ctx.log(`[Exception] Uncaught exception in migration step ${script.step}: ${errorMsg}`)
    return {
      ok: false,
      step: script.step,
      modifiedFiles: [],
      error: errorMsg,
    }
  }
}

/** Run the full chained migration flow */
export async function runChain(
  uid: string,
  scripts: MigrationScript[],
  onProgress?: (current: number, total: number, script: MigrationScript) => void,
  onLog?: (msg: string) => void,
): Promise<{ ok: boolean; executed: MigrationStepResult[]; error?: string }> {
  const logger = onLog || (() => {})
  logger(`>>> Starting chained data migration, ${scripts.length} stage(s) in total`)
  const executed: MigrationStepResult[] = []

  for (let i = 0; i < scripts.length; i++) {
    const script = scripts[i]
    if (onProgress) onProgress(i + 1, scripts.length, script)

    const res = await runSingleScript(uid, script, logger)
    executed.push(res)

    if (!res.ok) {
      const err = `Chained migration aborted at step ${i + 1} (migration step ${script.step} · ${script.title}): ${res.error}`
      logger(`[Aborted] ${err}`)
      return { ok: false, executed, error: err }
    }
  }

  logger(`>>> Chained data migration completed; all ${scripts.length} stage(s) succeeded!`)
  return { ok: true, executed }
}
