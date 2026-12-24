import { describe, expect, it } from 'vitest'
import { workflowDispatchOf } from '../src/components/agent/panel/workflowDispatch'

describe('workflowDispatchOf', () => {
  it('识别中文工作流派发文案并取出索引名 / 标签', () => {
    const info = workflowDispatchOf(
      '@导师龟 用户触发了「Start lecture」工作流，启动数据在数据中转站 wf.teach-node.mf8k2x9a：先 await api.relay.get({ name: "wf.teach-node.mf8k2x9a" }) 读出 params / nodeId，再按 skill「workflow-teach-node」执行。',
    )
    expect(info).toEqual({ relayName: 'wf.teach-node.mf8k2x9a', label: 'Start lecture' })
  })

  it('识别英文文案', () => {
    const info = workflowDispatchOf(
      '@Tutor The user started the "Start lecture" workflow. Its startup data is in the relay under wf.teach-node.abc123: await api.relay.get({ name: "wf.teach-node.abc123" }) to read params / nodeId, then follow skill "workflow-teach-node".',
    )
    expect(info).toEqual({ relayName: 'wf.teach-node.abc123', label: 'Start lecture' })
  })

  it('普通消息不误判', () => {
    expect(workflowDispatchOf('帮我看看这个节点')).toBeNull()
    expect(workflowDispatchOf('api.relay.get({ name: "notes.limits" })')).toBeNull()
  })
})