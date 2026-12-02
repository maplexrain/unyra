/**
 * work 系统提示词的组装用例（buildWorkSystem，见 src/learn/ai/workSystem）。
 *
 * 领域规则与围栏语法都属于 work：role 只负责沟通与调度，不再背这些执行细节。
 * **教学文档 / 笔记 / 超级文档 / 试卷之外的交付物统一进 workspace 目录**——
 * 规则在 work 系统提示词（每轮必在场，不靠按需注入）。
 */
import { describe, expect, it } from 'vitest'

import { buildWorkSystem } from '../src/learn/ai/workSystem'

const system = buildWorkSystem('tutor')

describe('产物归属规则（用户定的）', () => {
  it('非文档类产物统一归位到工作区：规则在系统提示词里，且给了准确路径出处', () => {
    expect(system).toContain('产物归位')
    expect(system).toContain('非文档类产物')
    // 准确的「怎么写」出处：api.workspace 组速查里的寻址规则
    expect(system).toContain('api.workspace.*')
    expect(system).toContain('省略 `path` 即当前工作区')
  })

  it('路径索引里也有节点工作区一行（executeGuide 的组索引给出 api.workspace）', () => {
    expect(system).toContain('api.workspace — 工作区')
  })
})

describe('work 能力缺口与跨 role 转交', () => {
  it('work 明确知道自己缺能力时要交回 role，不能硬做；交接协议写进提示词', () => {
    // 交接从「text 里写【需要转交】」升级成协议字段：kind:'handoff' + handoff 三件套
    expect(system).toContain('kind: "handoff"')
    expect(system).toContain('missingCapability')
    expect(system).toContain('suggestedRole')
    expect(system).toContain('expectedResult')
    // 联网能力按能力描述判断，不写死某家供应商的函数名
    expect(system).toContain('<web_search_policy>')
    expect(system).not.toContain('deepseek_web_search')
    // 转交后仍需发最终交付，而不是把交接当成交付
    expect(system).toContain('继续做完再发最终交付')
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
    expect(system).toContain('### 1. 交互链接、跳转与根节点大纲')
    expect(system).toContain('### 2. 富媒体动画')
    expect(system).not.toContain('通用参数化可交互教学仿真卡片（PISC）')
  })
})
