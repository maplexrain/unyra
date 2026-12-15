/**
 * Model-level compatibility check: some OpenAI reasoning models only accept the default
 * temperature (1); sending 0.5 yields a straight 400. This check serves both Chat
 * Completions and Responses, so the two protocols do not each maintain their own model list.
 */

/**
 * Whether this is an OpenAI-family reasoning model with a locked temperature.
 *
 * Covers:
 * - o1 / o1-mini / o1-preview, o3 / o3-mini, o4-mini ...
 * - gpt-5 / gpt-5.1 / gpt-5-codex, gpt-6 / gpt-6.2-astra ...
 * - standalone codex models such as codex-mini-latest
 *
 * An OpenRouter-style `openai/` prefix is allowed; matching is case-insensitive.
 * The decision is based on the model name only, not the provider id — relay hosts and the
 * official API follow the same rules for models with the same name.
 */
export function isOpenAiReasoningModel(model: string): boolean {
  const id = model.trim().toLowerCase().split('/').pop() ?? ''
  return (
    /^o[1-9](?:$|[.-])/.test(id) ||
    /^gpt-[5-9](?:$|[.-])/.test(id) ||
    /^codex(?:$|-)/.test(id)
  )
}

/** Whether temperature should be omitted entirely: explicit quirks take priority, otherwise reason from the reasoning-model check */
export function shouldOmitTemperature(model: string, omit?: boolean): boolean {
  return omit === true || isOpenAiReasoningModel(model)
}
