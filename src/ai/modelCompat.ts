/**
 * 模型级兼容判断：有些 OpenAI 推理模型只接受默认 temperature（1），
 * 传 0.5 会直接 400。这个判断同时服务于 Chat Completions 与 Responses，
 * 避免两条协议各自维护一份模型名单。
 */

/**
 * 是否是 OpenAI 系「温度锁定」的推理模型。
 *
 * 覆盖：
 * - o1 / o1-mini / o1-preview、o3 / o3-mini、o4-mini …
 * - gpt-5 / gpt-5.1 / gpt-5-codex、gpt-6 / gpt-6.2-astra …
 * - codex-mini-latest 这类独立 codex 模型
 *
 * 允许带 OpenRouter 风格的 `openai/` 前缀；大小写不敏感。
 * 只按模型名判断，不绑定提供商 id——中转站与官方同名的模型规则一致。
 */
export function isOpenAiReasoningModel(model: string): boolean {
  const id = model.trim().toLowerCase().split('/').pop() ?? ''
  return (
    /^o[1-9](?:$|[.-])/.test(id) ||
    /^gpt-[5-9](?:$|[.-])/.test(id) ||
    /^codex(?:$|-)/.test(id)
  )
}

/** temperature 是否应该整个不发：显式 quirk 优先，其次按推理模型自动判断 */
export function shouldOmitTemperature(model: string, omit?: boolean): boolean {
  return omit === true || isOpenAiReasoningModel(model)
}
