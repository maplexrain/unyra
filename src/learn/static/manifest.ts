/** This file owns: resource manifest serialization and deserialization — manifestText writes, parseManifest reads back (unrecognized entries dropped, not guessed). */

import { typeOfExt } from './ext'
import type { StaticResource } from './types'

/**
 * Constants for the resource directory name and manifest file name live in files.ts —
 * that is the single source of the on-disk layout; and reading the circular-dependency
 * bindings on that side from the top level would directly TDZ-crash under some evaluation
 * orders (see the note there).
 */
/** Manifest version; so migration can proceed when the structure changes */
export const MANIFEST_VERSION = 1

/* ---------- Manifest (serialization) ---------- */

export const manifestText = (resources: StaticResource[]): string =>
  JSON.stringify({ version: MANIFEST_VERSION, resources }, null, 2) + '\n'

/** Manifest fields may be hand-edited; unrecognized entries are dropped directly, not guessed */
function normalizeResource(raw: unknown): StaticResource | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const uuid = typeof r.uuid === 'string' ? r.uuid.trim() : ''
  if (!uuid || /[^A-Za-z0-9_-]/.test(uuid)) return null
  const ext = typeof r.ext === 'string' ? r.ext.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() : ''
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  const createdAt = num(r.createdAt)
  return {
    uuid,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : uuid.slice(0, 8),
    ext,
    // Type is inferred from the extension everywhere: in a hand-edited manifest type is the most easily written wrong, while the extension is an objective fact of the file
    type: typeOfExt(ext),
    description: typeof r.description === 'string' ? r.description : '',
    createdAt: createdAt || num(r.updatedAt),
    updatedAt: num(r.updatedAt) || createdAt,
    bytes: num(r.bytes),
    hash: typeof r.hash === 'string' ? r.hash : '',
  }
}

/** A resource list (from on-disk manifest or imported data) → valid entries; unrecognized dropped, not guessed */
export function normalizeResourceList(raw: unknown): StaticResource[] {
  if (!Array.isArray(raw)) return []
  return raw.map(normalizeResource).filter((r): r is StaticResource => r !== null)
}

export function parseManifest(text: string | undefined): StaticResource[] {
  if (!text) return []
  try {
    return normalizeResourceList((JSON.parse(text) as { resources?: unknown } | null)?.resources)
  } catch {
    return []
  }
}
