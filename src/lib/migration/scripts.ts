/**
 * Data migration script registry.
 *
 * ## Step numbers (do not write version numbers again)
 *
 * Every script only has `step` (which migration run), no `fromVersion / toVersion`. Add a migration
 * by appending the next number; **releasing a version does not bump the number** — the number only
 * tracks how many times the data shape changed.
 *
 * ## How to merge migrations before release
 *
 * During development the data shape often changes several times in a row (runs 4, 5, 6) but none
 * has shipped. Merge them into one before release:
 *
 * 1. Merge only scripts with `step > RELEASED_SCHEMA_STEP` — shipped ones cannot be touched; user
 *    data already holds a record of them;
 * 2. Combine their `migrate` logic in order into one function, **keep the smallest number** (4),
 *    delete the rest;
 * 3. `LATEST_SCHEMA_STEP` is computed from this table, so it drops automatically after deletion;
 *    no need to hand-edit the constant;
 * 4. After release, set `RELEASED_SCHEMA_STEP` to the latest number at that time, freezing this batch.
 *
 * The only criterion for merge-before/after is: **has this batch of scripts shipped with a public
 * version?** As long as it has not shipped, merging any way is safe (no user data has run them).
 *
 * ## Adding a migration
 *
 * 1. Append a script to `MIGRATION_SCRIPTS` with `step = LATEST_SCHEMA_STEP + 1`;
 * 2. The script must be idempotent on its own (rerunning must not wipe what the user arranged);
 * 3. Add a test (see the 'step number' section in `tests/migration.test.ts`).
 */

import type { MigrationScript } from './types'
import { outlineToStructure, structureTopology } from './outlineStructure'
import { nodeFiles } from './v3Nodes'
import { flattenGoalNodes } from './flattenGoalNodes'
import { v4FlatGraph } from './v4FlatGraph'
import { flattenOutlineLayer } from './flattenOutlines'
import { notesToFilesMigration } from './notesToFiles'
import { superdocsClassroomsToFilesMigration } from './superdocsClassroomsToFiles'
import { examsToFilesMigration } from './examsToFiles'

/**
 * Migration script list.
 *
 * Order is execution order, but **sorting is by `step`** (sorted once below); list order is only
 * for humans.
 */
export const MIGRATION_SCRIPTS: MigrationScript[] = [
  outlineToStructure,
  structureTopology,
  nodeFiles,
  flattenGoalNodes,
  v4FlatGraph,
  flattenOutlineLayer,
  notesToFilesMigration,
  superdocsClassroomsToFilesMigration,
  examsToFilesMigration,
].sort((a, b) => a.step - b.step)

/**
 * Current latest migration number = the maximum in the list.
 *
 * **Deliberately computed rather than a hand-written constant**: a hand-written constant will one
 * day be forgotten, a computed one will not. `LATEST_SCHEMA_STEP` is a snapshot taken at startup
 * (for UI display); after dynamically registering scripts at runtime, recompute with `latestStep()`
 * — `planChain`'s default target is that.
 */
export function latestStep(): number {
  return MIGRATION_SCRIPTS.reduce((max, s) => Math.max(max, s.step), 0)
}

export const LATEST_SCHEMA_STEP: number = latestStep()

/**
 * Last number already shipped with a **public version**.
 *
 * Scripts with `step <= this value` cannot be changed or merged — user data already holds their
 * execution record. Update it to the latest number after each release.
 */
export const RELEASED_SCHEMA_STEP = 2

/** For external or plugins to register migration scripts dynamically (duplicate numbers are rejected, otherwise execution order is meaningless) */
export function registerMigrationScript(script: MigrationScript): void {
  if (MIGRATION_SCRIPTS.some((s) => s.step === script.step || s.id === script.id)) return
  MIGRATION_SCRIPTS.push(script)
  MIGRATION_SCRIPTS.sort((a, b) => a.step - b.step)
}
