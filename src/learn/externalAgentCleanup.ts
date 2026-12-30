/**
 * Runtime-data cleanup when an external agent is deleted. Its declarative config lives in
 * `agents/{id}/` and disappears with the directory; long-term memory (state.json via the live
 * learn store) and scheduled starts (agent-schedules.json) are user-level data keyed by agent
 * id and must be dropped explicitly so a later agent reusing the id cannot inherit them.
 */
import { removeAgentSchedules } from './agentSchedule/store'
import { updateLiveLearnStore } from './store/live'

export function purgeExternalAgentData(agentId: string): void {
  removeAgentSchedules(agentId)
  updateLiveLearnStore((store) => {
    const memory = store.memory
    if (!memory?.personal?.[agentId]) return store
    const personal = { ...memory.personal }
    delete personal[agentId]
    return { ...store, memory: { ...memory, personal } }
  })
}
