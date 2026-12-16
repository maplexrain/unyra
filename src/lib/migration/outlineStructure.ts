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

export async function migrateOutlineToStructure(ctx: MigrationContext): Promise<MigrationStepResult> {
  ctx.log('结构图已是 v2（坐标表 + 自动铺排）：这一步没有要搬的东西')
  return { ok: true, step: 1, modifiedFiles: [], details: '结构图由画布自动铺排，无需迁移' }
}

export async function migrateStructureTopology(ctx: MigrationContext): Promise<MigrationStepResult> {
  ctx.log('结构图已是 v2（连线全部派生）：这一步没有要重建的东西')
  return { ok: true, step: 2, modifiedFiles: [], details: '连线由 store 派生，无需重建' }
}

export const outlineToStructure: MigrationScript = {
  step: 1,
  id: 'm1-outline-to-structure',
  title: '大纲树 → 结构图',
  summary: '历史迁移（已退役）：结构页从「算出来的大纲树」改成「拖出来的节点图」。',
  changes: ['v2 起画布坐标由 deriveCanvas 自动铺排，本迁移（已退役）不再产出 structure.json'],
  migrate: migrateOutlineToStructure,
}

export const structureTopology: MigrationScript = {
  step: 2,
  id: 'm2-structure-topology',
  title: '结构图拓扑重建',
  summary: '历史迁移（已退役）：按「先文档再大纲」的拓扑重建存盘的图。',
  changes: ['v2 起连线全部由 store 派生（树边 / 归属 / 目标绑定），本迁移（已退役）不再重建'],
  migrate: migrateStructureTopology,
}
