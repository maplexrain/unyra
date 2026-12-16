/**
 * What this file owns: the rexecute tool itself — re-run the most recent execute or rexecute,
 * and locally replace code content via regex (or literal) match before running, greatly cutting
 * token cost and round-trip latency.
 */
import type { AgentContext, AgentTool, AgentToolResult } from '../types'
import { clip } from './api'
import { asText } from './refs'
import type { SandboxCall } from './types'

export interface ExecutionState {
  lastBody: string
  lastDescription: string
  lastResult?: AgentToolResult
  lastCalls: SandboxCall[]
  lastFailure: string
}

export interface ReplaceRule {
  pattern: string
  replacement: string
  flags?: string
}

export interface ApplyResult {
  ok: boolean
  body: string
  count: number
  details: string[]
  error?: string
}

export const REXECUTE_PARAMETERS = {
  type: 'object',
  properties: {
    description: {
      type: 'string',
      description: 'Purpose of this rerun or modification (one short sentence, shown on the UI tool card)',
    },
    pattern: {
      type: 'string',
      description:
        'Regular expression or target string matching the original code (regex syntax supported; if regex does not match, literal exact match is tried automatically). ' +
        'If previous business calls already took effect, use it to locate and remove those executed sections.',
    },
    replacement: {
      type: 'string',
      description:
        'Replacement code content. Do not keep calls that already succeeded as-is (comment out / delete / add idempotency checks). ' +
        'Leaving it empty without replacements means rerun verbatim — only allowed when confirming no business operation took effect last time.',
    },
    flags: {
      type: 'string',
      description: 'Regular expression flags, default "g" (global replace); optional "i", "m", etc.',
    },
    replacements: {
      type: 'array',
      description: 'List of batch replacement rules. Each item is { pattern, replacement, flags? } and rules apply in order; also remove already-effective calls first',
      items: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regular expression or target string' },
          replacement: { type: 'string', description: 'Replacement content' },
          flags: { type: 'string', description: 'Flags, default "g"' },
        },
        required: ['pattern', 'replacement'],
      },
    },
  },
  additionalProperties: true,
}

/** Extract and normalize replacement rules from the tool arguments (tolerate various aliases to raise fault tolerance for large models) */
export function extractReplaceRules(args: Record<string, unknown>): ReplaceRule[] {
  const rules: ReplaceRule[] = []

  // 1. Prefer the replacements / edits / patches array
  const list =
    args.replacements ??
    args.edits ??
    args.patches ??
    (Array.isArray(args.replace) ? args.replace : undefined)

  if (Array.isArray(list)) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const pat = asText(rec.pattern ?? rec.search ?? rec.find ?? rec.regex ?? rec.target ?? rec.old)
      const rep = asText(rec.replacement ?? rec.replace ?? rec.new ?? rec.to)
      const flags = rec.flags ? asText(rec.flags) : undefined
      if (pat) rules.push({ pattern: pat, replacement: rep, flags })
    }
    if (rules.length > 0) return rules
  }

  // 2. Check a single replace object
  if (args.replace && typeof args.replace === 'object' && !Array.isArray(args.replace)) {
    const rec = args.replace as Record<string, unknown>
    const pat = asText(rec.pattern ?? rec.search ?? rec.find ?? rec.regex ?? rec.target ?? rec.old)
    const rep = asText(rec.replacement ?? rec.replace ?? rec.new ?? rec.to)
    const flags = rec.flags ? asText(rec.flags) : undefined
    if (pat) rules.push({ pattern: pat, replacement: rep, flags })
    if (rules.length > 0) return rules
  }

  // 3. Check top-level direct arguments (pattern / search / find / regex / target)
  const pat = asText(args.pattern ?? args.search ?? args.find ?? args.regex ?? args.target ?? args.old)
  if (pat) {
    const rep = asText(args.replacement ?? args.replace ?? args.new ?? args.to)
    const flags = args.flags ? asText(args.flags) : undefined
    rules.push({ pattern: pat, replacement: rep, flags })
  }

  return rules
}

/** Apply regex and literal replacements to the source code in turn */
export function applyReplacements(source: string, rules: ReplaceRule[]): ApplyResult {
  let current = source
  let count = 0
  const details: string[] = []

  for (let i = 0; i < rules.length; i++) {
    const { pattern, replacement, flags: rawFlags } = rules[i]
    if (!pattern) continue
    const flags = typeof rawFlags === 'string' && rawFlags ? rawFlags : 'g'
    let matched = false

    // 1. Try matching as RegExp
    try {
      const regex = new RegExp(pattern, flags)
      if (regex.test(current)) {
        regex.lastIndex = 0
        const next = current.replace(regex, replacement)
        matched = true
        count++
        details.push(`Rule ${i + 1}: regex /${pattern}/${flags} replaced successfully`)
        current = next
        continue
      }
    } catch {
      // The pattern has invalid regex syntax (e.g. unmatched parentheses, unescaped special chars); fall back to literal match
    }

    // 2. Fall back to literal exact match
    if (current.includes(pattern)) {
      if (flags.includes('g') || !rawFlags) {
        current = current.split(pattern).join(replacement)
      } else {
        current = current.replace(pattern, replacement)
      }
      matched = true
      count++
      details.push(`Rule ${i + 1}: literal match replaced successfully`)
      continue
    }

    if (!matched) {
      return {
        ok: false,
        body: source,
        count,
        details,
        error:
          `Target #${i + 1} was not found in the original code.\n- Target to replace: ${pattern}\n` +
          'Check the previous code carefully and verify the literal or regex matches exactly.',
      }
    }
  }

  return {
    ok: true,
    body: current,
    count,
    details,
  }
}

/** Create the rexecute tool, sharing context state with its companion execute */
export function createRexecuteTool(
  state: ExecutionState,
  executeBody: (body: string, description: string, ctx?: AgentContext) => Promise<AgentToolResult>,
): AgentTool {
  return {
    name: 'rexecute',
    description:
      'Re-execute the code of the most recent execute or rexecute call. Before running, pass pattern and replacement for regex/literal replacement. ' +
      '**When the previous run errored or needs local fixes, you must prefer this tool** — no need to resend the full long code, greatly saving tokens and speeding execution; may be called repeatedly until it succeeds. ' +
      '⚠️ **Before rerunning, always check the call list in the previous receipt**: if the previous run errored overall / threw midway but some business calls already succeeded ' +
      '(the receipt shows ok:true for that call, or the file was written, message sent, state changed), never rerun verbatim — first use pattern / replacement to remove those **succeeded calls** ' +
      '(or add idempotency checks), and rerun only the failed step and what follows. Rerunning the whole block verbatim will duplicate file writes, messages, and data, causing irreversible duplicate side effects.',
    parameters: REXECUTE_PARAMETERS,
    run: async (args, ctx) => {
      if (!state.lastBody) {
        return {
          ok: false,
          content:
            'Cannot run rexecute: this session has not executed execute or rexecute yet, so there is no reusable prior code. Call execute first.',
        }
      }

      const rules = extractReplaceRules(args)
      const description =
        asText(args.description).trim() ||
        (state.lastDescription ? `Retry: ${state.lastDescription}` : 'Re-execute code')

      if (rules.length === 0) {
        // No replacement rule: re-run the last code verbatim
        const result = await executeBody(state.lastBody, description, ctx)
        return {
          ...result,
          content: clip(`[rexecute verbatim rerun]\n${result.content}`),
        }
      }

      const rep = applyReplacements(state.lastBody, rules)
      if (!rep.ok) {
        const preview = state.lastBody.length > 240 ? state.lastBody.slice(0, 240) + '...' : state.lastBody
        return {
          ok: false,
          content: `rexecute replacement did not take effect:\n${rep.error}\n\nPrevious code preview kept:\n${preview}`,
        }
      }

      const result = await executeBody(rep.body, description, ctx)
      const headNotice = `[rexecute replacement rerun (${rep.count} replacement(s) applied)]\n`
      return {
        ...result,
        content: clip(headNotice + result.content),
      }
    },
  }
}
