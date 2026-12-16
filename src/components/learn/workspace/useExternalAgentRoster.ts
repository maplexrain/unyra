import { useSyncExternalStore } from 'react'
import { getExternalAgents, subscribeExternalAgents } from '../../../agent/externalAgentStore'

/** The current user's external agent roster (file as source of truth; subscribes to changes in externalAgentStore) */
export function useExternalAgentRoster() {
  return useSyncExternalStore(subscribeExternalAgents, getExternalAgents, getExternalAgents)
}
