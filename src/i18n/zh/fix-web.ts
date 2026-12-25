/**
 * 修正分片（web）：英文默认语言反转后，同一英文键在不同调用点需要不同中文时，
 * 在这里补更精确的键或覆盖旧分片里已不合适的译文。本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // Web 工具卡运行态：旧键 'In progress' 在考试语境被译为「正在考」，这里需要「进行中」
  'Tool in progress': '进行中',
  // 整页翻译完成态：旧键 'Done' 在他处译为「完成」，这里需要「已完成」
  'Translation completed': '已完成',
  // 网页页签右键菜单：旧键 'Create node' 在他处译为「创建节点」，这里需要「生成节点」
  'Make node': '生成节点',
}

export default fix
