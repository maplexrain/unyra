/**
 * Top-level pagination of the settings page (General / Agents).
 *
 * The two panels used to each occupy their own document tab; after the merge there is one
 * settings tab, and the pagination state lives here. Opening the 'agent settings' entry
 * only switches to the agent pagination instead of opening a second tab. The default is
 * always 'General'; only the global agents entry explicitly switches to agent.
 */
export type SettingsSection = 'general' | 'agent'

function read(): SettingsSection {
  // Do not read the previous choice: the settings page defaults to General. The global agents entry explicitly calls setSettingsSection('agent') before opening.
  return 'general'
}

let current: SettingsSection = read()
const listeners = new Set<() => void>()

export function getSettingsSection(): SettingsSection {
  return current
}

export function subscribeSettingsSection(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setSettingsSection(section: SettingsSection): void {
  if (current === section) return
  current = section
  for (const listener of listeners) listener()
}
