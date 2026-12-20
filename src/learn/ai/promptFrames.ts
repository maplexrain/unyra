/**
 * Semantic chunking helpers for the system prompt.
 *
 * Rule: chunk first, then assemble. Every class of constraint the model sees gets an explicit XML
 * boundary, so a long Markdown list does not mix identity, execution, tools, and delivery together.
 * Empty blocks are always dropped, so a voice does not leave an empty wrapper tag just because a
 * section is missing.
 *
 * It only wraps content, never changes it: the copy stays with each module; a tag only answers
 * 'what this section belongs to'.
 */
export function promptBlock(
  tag: string,
  ...parts: Array<string | false | null | undefined>
): string {
  const body = parts
    .filter((part): part is string => Boolean(part && part.trim()))
    .join('\n\n')
    .trim()
  if (!body) return ''
  return `<${tag}>\n${body}\n</${tag}>`
}

/**
 * Assembly options for conditional prompt blocks. Every flag defaults to true when omitted, so
 * settings previews, tests, and full static builds keep showing the complete prompt; the runtime
 * passes the real turn facts (compact turn / file-content task / skills mounted) to skip blocks
 * that cannot apply to this turn and save tokens.
 */
export interface PromptAssemblyOptions {
  /** Role layer: include `<compaction_rules>` (true only on the compact turn) */
  compactTurn?: boolean
  /** Work layer: include `<file_content_rules>` (true only when the work runs a file-content task) */
  fileContent?: boolean
  /** Work layer: include `<skill_rules>` (true only when the agent has skills mounted) */
  skills?: boolean
}
