/**
 * Cases for assembling the work system prompt (buildWorkSystem, see src/learn/ai/workSystem).
 *
 * Domain rules and fence syntax belong to work: the role handles only communication and dispatch,
 * no longer carrying these execution details. **Deliverables other than teaching docs / notes /
 * super docs / exams go into the workspace directory uniformly** — the rule lives in the work system
 * prompt (present every turn, not injected on demand).
 */
import { describe, expect, it } from 'vitest'

import { buildWorkSystem } from '../src/learn/ai/workSystem'

const system = buildWorkSystem('tutor')

describe('产物归属规则（用户定的）', () => {
  it('非文档类产物统一归位到工作区：规则在系统提示词里，且给了准确路径出处', () => {
    expect(system).toContain('Put artifacts in place')
    expect(system).toContain('non-document artifacts')
    // The precise "how to write" source: the addressing rules in the api.workspace group cheat sheet
    expect(system).toContain('files.*')
  })

  it('路径索引里也有节点工作区一行（executeGuide 的组索引给出 api.workspace）', () => {
    expect(system).toContain('api.files —')
  })
})

describe('work 能力缺口与跨 role 转交', () => {
  it('work 明确知道自己缺能力时要交回 role，不能硬做；交接协议写进提示词', () => {
    // Handoff upgraded from "writing 【需要转交】 in text" to a protocol field: kind:'handoff' + the handoff trio
    expect(system).toContain('kind: "handoff"')
    expect(system).toContain('missingCapability')
    expect(system).toContain('suggestedRole')
    expect(system).toContain('expectedResult')
    // Online capability judged from the capability description, not hardcoding one vendor's function name
    expect(system).toContain('<web_search_policy>')
    expect(system).not.toContain('deepseek_web_search')
    // After handoff the final delivery still must be sent; a handoff is not treated as a delivery
    expect(system).toContain('finish the task and then send the final delivery')
    expect(system).toContain('internalNotes')
  })
})

describe('领域语法已迁入设计资源组件目录', () => {
  it('导师 work 不再背 plot / pisc / mermaid / videos / quote / aiqa 语法，改为动态查询 component', () => {
    expect(system).not.toContain('```plot')
    expect(system).not.toContain('```pisc')
    expect(system).not.toContain('```mermaid')
    expect(system).not.toContain('```videos')
    expect(system).not.toContain('```quote')
    expect(system).not.toContain('```aiqa')
    expect(system).not.toContain('@文件路径(行范围)')
    expect(system).toContain('api.design.component.list')
    expect(system).toContain('Plot')
    expect(system).toContain('### 1. Interactive links, jumps, and root-node learning structure')
    expect(system).toContain('### 2. Rich-media animation')
    expect(system).not.toContain('通用参数化可交互教学仿真卡片（PISC）')
  })
})
