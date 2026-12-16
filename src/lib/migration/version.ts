/**
 * **Sequence number** detection and metadata management for the data schema.
 *
 * ## From version strings to sequence numbers (2026-10-22)
 *
 * Previously this held `LATEST_SCHEMA_VERSION = '0.7.1'`, and each migration script wrote
 * `fromVersion → toVersion`. The consequence: **every data-shape change bumped the version** — by
 * the third migration the release version was pushed to 0.8, while production was still 0.6.7. Once
 * version numbers were kidnapped by migrations, they could neither express what this release changed
 * nor merge several migrations before launch.
 *
 * Now:
 * - `schema.json` records `schemaStep` (which migration has been applied), not a version string;
 * - the version number belongs only to app releases; data recognizes sequence numbers only;
 * - `schemaVersion` in old data is **read-only**, converted to a number via `stepOfLegacyVersion`,
 *   and written back in the new shape afterward.
 *
 * ## How to bucket users with no marker
 *
 * Three cases handled separately (see `detectSchemaStep`):
 * 1. Has `schemaStep` — use it directly;
 * 2. Only `schemaVersion` (written for 0.7.1 and earlier) — convert to a number;
 * 3. Nothing at all — **check whether there is data in `docs/`**: data means a very old user, run
 *    all migrations from 0; empty means a brand-new user, land directly on the latest number (no need
 *    to rerun migrations).
 *
 * Case 3 fixes a pitfall fixed along the way: previously unmarked users were all treated as latest
 * version, so pre-0.6.3 users never migrated and their data shape stayed on the old set.
 */

import { DOCS_DIR } from './_legacy/layout'
import { listDir, readJson, userRel, writeJson } from '../storage'
import { LATEST_SCHEMA_STEP } from './scripts'
import type { SchemaMeta } from './types'

export { LATEST_SCHEMA_STEP }

export const SCHEMA_FILE = 'schema.json'
export const STATE_FILE = 'state.json'

/** Version comparison: v1 < v2 returns -1, v1 === v2 returns 0, v1 > v2 returns 1 */
export function compareVersions(v1: string, v2: string): number {
  const p1 = v1.split('.').map((n) => parseInt(n, 10) || 0)
  const p2 = v2.split('.').map((n) => parseInt(n, 10) || 0)
  const len = Math.max(p1.length, p2.length)
  for (let i = 0; i < len; i++) {
    const a = p1[i] ?? 0
    const b = p2[i] ?? 0
    if (a < b) return -1
    if (a > b) return 1
  }
  return 0
}

/**
 * Old version string → sequence number.
 *
 * This table is used once only, when **reading back old data** (0.7.1 and earlier `schema.json`).
 * Data written later carries `schemaStep` and never reaches here again.
 */
const LEGACY_VERSION_STEPS: ReadonlyArray<readonly [version: string, step: number]> = [
  ['0.7.0', 1],
  ['0.7.1', 2],
]

export function stepOfLegacyVersion(version: string): number {
  const v = version.trim()
  if (!v) return 0
  let step = 0
  for (const [legacy, s] of LEGACY_VERSION_STEPS) {
    if (compareVersions(v, legacy) >= 0) step = s
  }
  return step
}

/** Read `schema.json`, tolerant of 'old files with only schemaVersion' */
async function readSchemaMeta(uid: string): Promise<SchemaMeta | null> {
  const raw = await readJson<Partial<SchemaMeta>>(userRel(uid, SCHEMA_FILE))
  if (!raw || typeof raw !== 'object') return null
  return {
    schemaStep: typeof raw.schemaStep === 'number' && Number.isFinite(raw.schemaStep) ? raw.schemaStep : -1,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    ...(typeof raw.autoMigrate === 'boolean' ? { autoMigrate: raw.autoMigrate } : {}),
    history: Array.isArray(raw.history) ? raw.history : [],
    ...(typeof raw.schemaVersion === 'string' ? { schemaVersion: raw.schemaVersion } : {}),
  }
}

/**
 * Which bucket a user with nothing at all falls into.
 *
 * Has `docs/` content = a very old user (no schema.json before 0.6.3), run all migrations from 0;
 * empty directory = brand-new user, compute latest directly; do not make them rerun for nothing.
 */
async function stepForBareUser(uid: string): Promise<number> {
  const entries = await listDir(userRel(uid, DOCS_DIR))
  return entries.length ? 0 : LATEST_SCHEMA_STEP
}

/** Detect and ensure the migration sequence number for the given user's data */
export async function detectSchemaStep(uid: string): Promise<{
  step: number
  isExplicit: boolean
  meta?: SchemaMeta
}> {
  // 1. New shape: schemaStep directly usable
  const meta = await readSchemaMeta(uid)
  if (meta && meta.schemaStep >= 0) {
    return { step: meta.schemaStep, isExplicit: true, meta }
  }

  // 2. Old shape: only schemaVersion — convert once, then write back in the new shape (no more conversion next time)
  if (meta && meta.schemaVersion) {
    const step = stepOfLegacyVersion(meta.schemaVersion)
    const next: SchemaMeta = { ...meta, schemaStep: step, updatedAt: Date.now() }
    await saveSchemaMeta(uid, next)
    return { step, isExplicit: true, meta: next }
  }

  // 3. state.json may still hold the legacy marker
  const state = await readJson<Record<string, unknown>>(userRel(uid, STATE_FILE))
  const legacy = typeof state?.schemaVersion === 'string' ? state.schemaVersion : ''
  const step = legacy ? stepOfLegacyVersion(legacy) : await stepForBareUser(uid)

  const initial: SchemaMeta = {
    schemaStep: step,
    updatedAt: Date.now(),
    history: meta?.history ?? [],
    ...(meta?.autoMigrate === false ? { autoMigrate: false } : {}),
  }
  await saveSchemaMeta(uid, initial)
  return { step, isExplicit: true, meta: initial }
}

/**
 * Save `schema.json`, and stamp a `schemaStep` in `state.json` too (double check).
 *
 * **No more `schemaVersion` written**: version numbers are bound to app releases; data recognizes
 * sequence numbers only.
 * (Downgrading to an older app version is out of scope: old code judges by version string and then
 * reads new data with the old parser.)
 */
export async function saveSchemaMeta(uid: string, meta: SchemaMeta): Promise<boolean> {
  const schemaPath = userRel(uid, SCHEMA_FILE)
  const ok = await writeJson(schemaPath, meta)

  const statePath = userRel(uid, STATE_FILE)
  const state = await readJson<Record<string, unknown>>(statePath)
  if (state && typeof state === 'object') {
    await writeJson(statePath, {
      ...state,
      schemaStep: meta.schemaStep,
      schemaUpdatedAt: meta.updatedAt,
    })
  }

  return ok
}
