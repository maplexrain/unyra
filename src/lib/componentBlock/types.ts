/**
 * Type definitions for the structured teaching component fence (```component)
 */

/** Component slot / field node */
export interface ComponentSlotNode {
  /** Node tag name (div / p / span, etc.) */
  tag: string
  /** Slot name (e.g. #title -> title, #describe -> describe) */
  slotName: string
  /** Key-value attributes carried on the node (e.g. type="warn" label="STAGE 01") */
  attrs: Record<string, string>
  /** Text or child content (kept lightweight inline HTML and Markdown; reprocessed by the renderer) */
  content: string
  /** Declared explicitly via #slot; false for ordinary HTML child tags (ul/li/strong, etc.) */
  explicitSlot?: boolean
}

/** Top-level component node */
export interface ComponentNode {
  /** Component tag name (e.g. Notice / Compare / Steps, etc.) */
  tag: string
  /** Top-level component attributes (e.g. type="warn" ratio="3:2") */
  attrs: Record<string, string>
  /** Named slot dictionary (list indexed by slotName; supports repeated slots such as multiple #step / #item) */
  slots: Record<string, ComponentSlotNode[]>
  /** Ordered child node list (kept in written order) */
  children: ComponentSlotNode[]
  /** Direct content not assigned to a slot */
  rawText: string
  /**
   * Raw source between the open and close tags (newlines and `<` chars preserved).
   * Built-in visual components (Plot / Chart / AIQA / Videos / Quote / Pisc) use it as payload,
   * so the parser does not treat JSON, Mermaid, or angle brackets in code as child tags.
   */
  rawContent?: string
}

/** Renderer context utility interface */
export interface ComponentRenderCtx {
  escape: (text: string) => string
  renderInline?: (text: string) => string
  /** Field names this component declares as Markdown (attribute name / slot name / body alias); undeclared text is treated as plain text */
  markdown?: ReadonlySet<string>
  /** Field names this component declares as math; kept separate from Markdown so LaTeX underscores are not read as emphasis */
  math?: ReadonlySet<string>
}

export const COMPONENT_LANG = 'component'
