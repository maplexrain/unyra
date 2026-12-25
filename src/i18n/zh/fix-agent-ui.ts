/**
 * 修正分片（agent-ui）：英文默认语言反转后，同一英文键在不同调用点需要不同中文时，
 * 在这里补更精确的键或覆盖旧分片里已不合适的译文。本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // MindInspector 工作分区行内层名（小写键）；策略页区块标题 'Work layer'/'Role layer' 仍保持 'Work 层'/'Role 层'。
  'work layer': 'work 层',
  // 消息卡组上一条 / 下一条切换按钮（与测验 'Previous'/'Next' 的「上一题/下一题」撞键，改用精确键）。
  'Previous card': '上一条',
  'Next card': '下一条',
  // 顶栏拓扑图按钮 aria-label（'Topology' 在别处是概念级「拓扑」，按钮语义是「拓扑图」）。
  'Topology graph': '拓扑图',
}

export default fix
