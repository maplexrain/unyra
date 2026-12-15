/**
 * Workflow domain types (moved verbatim from learn/types.ts, still forwarded under the original
 * name by the learn/types facade): one workflow (WorkflowEntry) and the workflow registry
 * (WorkflowBook). This file depends on no other types/ submodule.
 */

/**
 * One workflow (see learn/workflows): a task template **not driven directly by a user message**.
 * The key boundary matches mind — it **does not enter the system prompt**; when triggered, the
 * instruction enters the context as one whole user message (hidden message, shown as a divider
 * bar in the UI).
 */
export interface WorkflowEntry {
  /** Stable id (wf_ prefix); trigger and deletion recognize it, and the name can also designate it (case-insensitive) */
  id: string
  /** Name shown in the list and divider bar; unique among siblings, registering a same-name entry overwrites */
  name: string
  /** One-line description of what it does (list display + wf.list for the model) */
  description: string
  /** Full task instruction entering the context as a user-role whole segment on trigger */
  instruction: string
  /**
   * Rule prompt (**optional**, dynamic prompt injection): stable knowledge of 'how this flow works'
   * that must be present on every trigger, kept separate from the instruction — it is injected
   * keyed by wf:<id>, **once per context**; later triggers send only the instruction (see
   * useAgent.runWorkflow and learn/ai/promptModules). This block is absent when not written.
   */
  prompt?: string
  createdAt: number
  updatedAt: number
}

/**
 * Workflow registry: global is the **cross-goal** layer (follows the user, stored in state.json);
 * byGoal is archived per goal (stored in each goal directory's workflow.json, same layer and
 * discipline as method.json). Built-in workflows are not here — their instructions live in code
 * (BUILTIN_DEFS in learn/workflows). Effort level once had a per-workflow three-state config
 * (workflows.efforts), removed 2026-10-25: level is applied only from the global slider (flipping
 * it makes the provider swap caches wholesale, see learn/effortGuard).
 */
export interface WorkflowBook {
  global: WorkflowEntry[]
  byGoal: Record<string, WorkflowEntry[]>
}
