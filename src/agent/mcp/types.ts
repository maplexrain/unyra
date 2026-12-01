/**
 * 对外 MCP 服务（应用本身当 MCP server，外部 harness 当外设智能体）的设置类型。
 *
 * 本文件只保留「对外」这一方向；「应用去消费外部 MCP 服务」那组已随导师龟能力面裁剪下线。
 */

export interface McpServeSettings {
  /** 总开关：关掉后主进程管道与端点文件立即收起，外部连接当场失败 */
  enabled: boolean
}

export const DEFAULT_MCP_SERVE_SETTINGS: McpServeSettings = {
  enabled: true,
}
