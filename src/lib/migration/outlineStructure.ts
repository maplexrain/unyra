/**
 * This file owns the placeholders for the two historical migrations from **old outline tree →
 * structure diagram** (full-canvas refactor, 2026-10-24).
 *
 * Structure diagram v2 keeps only the coordinate table in its canvas state, and cards with no
 * stored coordinates are laid out automatically by deriveCanvas from relationships (entry on
 * the left, tree drops into columns by depth) — so 'lay out an initial diagram from the old
 * outline tree' no longer needs a migration script: the first time the structure page opens
 * after a legacy library upgrade, the canvas arranges itself. The two historical migrations are
 * therefore retired to placeholders (the registry still requires them to be present; rerunning
 * them does nothing).
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import { t } from '../../i18n'

export async function migrateOutlineToStructure(ctx: MigrationContext): Promise<MigrationStepResult> {
  ctx.log('Canvas is already v2 (coordinate table + auto layout); nothing to migrate here')
  return { ok: true, step: 1, modifiedFiles: [], details: t('The canvas lays out automatically, no migration needed') }
}

export async function migrateStructureTopology(ctx: MigrationContext): Promise<MigrationStepResult> {
  ctx.log('Canvas is already v2 (edges all derived); nothing to rebuild here')
  return { ok: true, step: 2, modifiedFiles: [], details: t('Edges derive from the store, no rebuild needed') }
}

export const outlineToStructure: MigrationScript = {
  step: 1,
  id: 'm1-outline-to-structure',
  title: 'Outline tree → structure graph',
  summary: 'Legacy migration (retired): structure view moved from a computed outline tree to a dragged node graph.',
  changes: ['Since v2, canvas coordinates are laid out by deriveCanvas; this retired migration no longer writes structure.json'],
  migrate: migrateOutlineToStructure,
}

export const structureTopology: MigrationScript = {
  step: 2,
  id: 'm2-structure-topology',
  title: 'Rebuild structure topology',
  summary: 'Legacy migration (retired): rebuilt persisted graphs using a document-then-outline topology.',
  changes: ['Since v2 all edges derive from the store (tree / ownership / goal binding); this retired migration no longer rebuilds'],
  migrate: migrateStructureTopology,
}
