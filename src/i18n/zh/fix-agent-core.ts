/**
 * 修正分片（agent-core）：英文默认语言反转后，同一英文键在不同调用点需要不同中文时，
 * 在这里补更精确的键或覆盖旧分片里已不合适的译文。本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // 模型页思考档位：'Reasoning effort' 在旧分片是「思考等级」，模型页这一处语义是「思考强度」，改用精确键。
  'Thinking effort': '思考强度',
  // Execute API 行内层名（小写键）：区块标题 'Role layer'/'Work layer' 仍是 'Role 层'/'Work 层'。
  'work layer': 'work 层',
  // 内置提示词页签标题：英文源串 'Execution base'，中文回退到「执行基座」。
  'Execution base': '执行基座',
}

export default fix
