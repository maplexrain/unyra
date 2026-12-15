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
