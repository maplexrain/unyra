/**
 * Contract for the chained data migration system.
 *
 * ## Why a 'sequence number' instead of a 'version'
 *
 * Earlier each migration script wrote `fromVersion → toVersion`, so **every new migration had
 * to bump the version** — data format changed three times and the release number was pushed to
 * 0.8 / 0.9 while production was still 0.6.7. Once the version number is held hostage by
 * migrations, it can no longer express 'what this release changed', and merging a few
 * migrations before release means rearranging version ranges.
 *
 * Now it is a **plain sequence number**:
 * - `step` starts at 1, monotonically increasing; it only means 'which migration', fully
 *   decoupled from release numbers;
 * - the data records `schemaStep` (which step has been applied), not a version string;
 * - to merge migrations before release, combine scripts with `step > RELEASED_SCHEMA_STEP` and
 *   keep the smallest number among them (rules at the top of `scripts.ts`).
 *
 * From now on version numbers belong to app releases only; data recognizes sequence numbers.
 *
 * ## Three invariants
 *
 * 1. **Numbers are unique and increasing**: only one script per number; execution order follows
 *    number order.
 * 2. **Released scripts must not change**: user data already holds their execution record;
 *    changing them means two sets of behavior.
 * 3. **Each script is idempotent on its own**: rerunning must not wipe what the user has
 *    arranged.
 */

import type { StorageEntry } from '../native'

export interface MigrationContext {
  uid: string
  userDir: string
  storage: {
    readJson: <T>(rel: string) => Promise<T | null>
    writeJson: (rel: string, data: unknown) => Promise<boolean>
    readYaml: <T>(rel: string) => Promise<T | null>
    writeYaml: (rel: string, data: unknown) => Promise<boolean>
    readText: (rel: string) => Promise<string | null>
    writeText: (rel: string, content: string) => Promise<boolean>
    listDir: (rel: string) => Promise<StorageEntry[]>
    removePath: (rel: string) => Promise<boolean>
    mkdir: (rel: string) => Promise<boolean>
    movePath?: (from: string, to: string) => Promise<boolean>
  }
  log: (msg: string) => void
}

export interface MigrationStepResult {
  ok: boolean
  /** This step's number (matches `MigrationScript.step`) */
  step: number
  modifiedFiles: string[]
  details?: string
  error?: string
}

export interface MigrationScript {
  /**
   * Sequence number: starts at 1, monotonically increasing, decides execution order.
   *
   * **It does not follow release numbers**: +1 per migration, not per release. When merging
   * migrations before release, keep the smallest number.
   */
  step: number
  /** Stable identifier: history and logs only; it no longer encodes a version range */
  id: string
  title: string
  summary: string
  changes: string[]
  /** Migration execution logic */
  migrate: (ctx: MigrationContext) => Promise<MigrationStepResult>
}

export interface MigrationHistoryItem {
  /** New records always have a sequence number; old records written by 0.7.1 and earlier do not, only the fromVersion/toVersion below */
  step?: number
  scriptId: string
  /** Legacy field, only kept to read old history records for display */
  fromVersion?: string
  toVersion?: string
  migratedAt: number
  success: boolean
  modifiedFiles: string[]
  details?: string
  error?: string
}

export interface SchemaMeta {
  /** Which migration has been applied; 0 = none run yet */
  schemaStep: number
  updatedAt: number
  /** Whether data migration is detected and run automatically on app launch (on by default) */
  autoMigrate?: boolean
  history: MigrationHistoryItem[]
  /**
   * Legacy field: 0.7.1 and earlier wrote version numbers here.
   *
   * **Read-only**: used to convert old data to `schemaStep` (see `stepOfLegacyVersion` in
   * `version.ts`); after conversion it is written back in the new shape and this field is no
   * longer produced.
   */
  schemaVersion?: string
}

export interface ChainPlan {
  currentStep: number
  targetStep: number
  scripts: MigrationScript[]
  isUpToDate: boolean
  /**
   * Data sequence number is newer than the current code (`currentStep > targetStep`).
   *
   * Two sources: ① the user reinstalled an older app version; ② a dev machine ran an
   * unreleased step, which was later merged into an earlier migration before release. In both
   * cases it must **not be silently treated as 'already up to date'** — the data shape may be
   * unknown to the code, and it must be visible.
   */
  dataAhead: boolean
}
