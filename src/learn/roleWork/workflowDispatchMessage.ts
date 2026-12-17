/**
 * Shared builder for user-visible workflow dispatch tickets.
 *
 * Every external channel dispatch that carries workflow parameters uses the same shape:
 * a group message that @-mentions the receiving Agent, plus one collapsible `extra` block
 * holding the workflow instruction and its startup parameters. Keeping the builder in one
 * place prevents channels from drifting in wording or dropping parameters.
 */
import type { ChannelExtra } from '../../agent/types'
import { t } from '../../i18n'

export interface WorkflowDispatchPayload {
  /** The user-visible group message body (already localized) */
  body: string
  /** Collapsible block under the bubble: full workflow instruction + startup parameters */
  extra: ChannelExtra
}

export function buildWorkflowDispatchMessage(input: {
  roleName: string
  label: string
  instruction: string
  params?: Record<string, string | number>
}): WorkflowDispatchPayload {
  const paramLines = Object.entries(input.params ?? {}).map(([key, value]) => {
    const text = String(value)
    const omitted = text.length - 500
    const shown = omitted > 0 ? text.slice(0, 500) + t('…（省略 {0} 字符）', omitted) : text
    return `- ${key}: ${shown}`
  })
  const detail = paramLines.length
    ? `${input.instruction}\n\n### ${t('启动参数')}\n\n${paramLines.join('\n')}`
    : input.instruction
  return {
    body: t('@{0} 【外部工作流 · {1}】已由分发器派给你，请处理。', input.roleName, input.label),
    extra: {
      title: t('工作流指令 · {0}', input.label),
      text: detail,
    },
  }
}