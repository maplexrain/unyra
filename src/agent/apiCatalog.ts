/**
 * The api catalog for the execute sandbox: **derived from apiRegistry**, no hand-maintained
 * second list.
 *
 * Consumers are work's apiBrief (work/groups, which renders the available signatures of that
 * plane into execute parameter docs), the role prompt's workflow delegation summary, and the
 * external-agent api group validation. The registry is the single entry point: signatures,
 * usage, and examples live in `sandbox/apiRegistry.ts`; this file only projects them once.
 */
import { catalogGroups } from './sandbox/apiRegistry'

export interface ApiEntry {
  name: string
  signature: string
  summary: string
}

export interface ApiGroup {
  key: string
  label: string
  intro: string
  items: ApiEntry[]
}

/** Catalog view shared by the settings page and the work brief (same source as the Worker list, reconciled by probes) */
export const SANDBOX_API_CATALOG: ApiGroup[] = catalogGroups().map((group) => ({
  key: group.key,
  label: group.label,
  intro: group.intro,
  items: group.items,
}))
