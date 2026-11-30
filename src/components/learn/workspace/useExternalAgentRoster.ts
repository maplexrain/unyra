import { useSyncExternalStore } from 'react'
import { getExternalAgents, subscribeExternalAgents } from '../../../agent/externalAgentStore'

/** 当前用户的外部智能体名册（文件即真相，订阅 externalAgentStore 的变更） */
export function useExternalAgentRoster() {
  return useSyncExternalStore(subscribeExternalAgents, getExternalAgents, getExternalAgents)
}
