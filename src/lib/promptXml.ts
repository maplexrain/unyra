/**
 * XML chunking of prompt body: it only recognizes **top-level tags at line start**, splitting each
 * `<tag>…</tag>` into a block for the left outline of the prompt browser page. Markdown inside
 * tags is not parsed here; that goes to renderNote.
 *
 * No full XML parser: a prompt is 'Markdown wrapped in a layer of semantic tags', not strict XML;
 * line-level scanning suffices to avoid `<div>` inside code fences and to keep tag body from being
 * treated as markup.
 */

export interface PromptXmlBlock {
  /** Top-level tag name; empty string when there is no tag */
  tag: string
  /** Short name shown in the outline and block header */
  title: string
  /** Body inside the tag (without the outer tags) */
  body: string
  /** Raw text including the outer tags (source mode does not use it; only for locating) */
  raw: string
}

const TAG_TITLES: Readonly<Record<string, string>> = {
  agent_common: 'Common base',
  collaboration_rules: 'Team collaboration',
  channel_rules: 'Channel discipline',
  compaction_rules: 'Compaction rules',
  tool_capabilities: 'API capabilities',
  identity: 'Role identity',
  duties: 'Role duties',
  delegated_capabilities: 'Delegatable capabilities',
  boundaries: 'Boundaries',
  role: 'Work identity',
  execution_rules: 'Execution discipline',
  sandbox_and_tools: 'Tools and sandbox',
  delivery_rules: 'Delivery rules',
  work_role: 'Work division',
  content_layout: 'Content layout',
  content_syntax: 'Domain syntax',
  workflow_procedures: 'Workflow procedure',
  work_discipline: 'Domain discipline',
  user_extra: 'Extra instructions',
}

const OPEN_TAG = /^<([A-Za-z][A-Za-z0-9._:-]*)(?:\s[^<>]*)?>$/
const CLOSE_TAG = /^<\/([A-Za-z][A-Za-z0-9._:-]*)>$/
const FENCE = /^(```|~~~)/

function titleOf(tag: string): string {
  return TAG_TITLES[tag] ?? tag
}

/** Top-level XML blocks of one prompt; when there are no top-level tags, the whole prompt is one 'full text' block */
export function parsePromptXml(content: string): PromptXmlBlock[] {
  const lines = content.split('\n')
  const blocks: PromptXmlBlock[] = []
  const stack: string[] = []
  let start = -1
  let startTag = ''
  let fenced = false

  for (let i = 0; i < lines.length; i += 1) {
    const trim = lines[i]!.trim()
    if (FENCE.test(trim)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue

    const open = OPEN_TAG.exec(trim)
    if (open) {
      if (!stack.length) {
        start = i
        startTag = open[1]!
      }
      stack.push(open[1]!)
      continue
    }

    const close = CLOSE_TAG.exec(trim)
    if (!close || !stack.length || stack[stack.length - 1] !== close[1]) continue
    stack.pop()
    if (stack.length || start < 0) continue

    blocks.push({
      tag: startTag,
      title: titleOf(startTag),
      body: lines.slice(start + 1, i).join('\n').trim(),
      raw: lines.slice(start, i + 1).join('\n'),
    })
    start = -1
    startTag = ''
  }

  if (!blocks.length) {
    const body = content.trim()
    return body ? [{ tag: '', title: 'Full text', body, raw: content }] : []
  }
  return blocks
}
