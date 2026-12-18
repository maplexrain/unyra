/**
 * Host implementation of agentSchedule.* (role layer only).
 * Schedules belong to the calling agent entity; the host persists them, ticks due entries and
 * injects the purpose directly into the agent's role layer without going through chat channels.
 */
export interface AgentScheduleOps {
  list: () => Promise<unknown> | unknown
  create: (input: unknown) => Promise<unknown> | unknown
  cancel: (id: string) => Promise<unknown> | unknown
}