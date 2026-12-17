/**
 * The work api list and execute parameter docs.
 *
 * The work api plane is derived from the role's capability plane (see WORK_API_PLANES in
 * agent/agentProfile), rather than hand-written by the role at create time; this file only
 * renders the group list into execute parameter docs.
 */
import { SANDBOX_API_CATALOG } from '../apiCatalog'

export function apiBriefForGroups(groups: string[]): string {
  const allow = new Set(groups)
  const lines: string[] = []
  for (const group of SANDBOX_API_CATALOG) {
    for (const item of group.items) {
      const dot = item.name.indexOf('.')
      const g = dot < 0 ? item.name : item.name.slice(0, dot)
      if (!allow.has(g)) continue
      lines.push(item.name + '(' + item.signature.slice(item.signature.indexOf('(') + 1) + '): ' + item.summary)
    }
  }
  return lines.join(';\n') + '.'
}
