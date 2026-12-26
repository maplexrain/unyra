/**
 * What this file owns: the sandbox type contract's **web (web search and page fetch)** group —
 * the WebOps host implementation (see learn/webDocs).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are unchanged
 * and everything is re-exported verbatim through the src/agent/sandbox/types.ts facade, so
 * callers keep their import paths.
 */

/**
/**
 * Web search and page fetch (based on the official DeepSeek Search API and Fetch API).
 */
export interface WebOps {
  /** Fetch one page (fully supports the DeepSeek Fetch API): url or { url } → { title, content } */
  fetch: (arg: unknown) => Promise<unknown>
  /**
   * Web search (fully supports the DeepSeek Search API):
   * query/opts or { query, count?, ori_question?, localization?, need_content? }
   */
  search?: (queryOrArgs: unknown, opts?: Record<string, unknown>) => Promise<unknown>
  /**
   * Picture hunting for documents: search (or one given page) → harvest `<img>` / og:image →
   * **download into the goal files area** and return `@files/<fileName>` refs.
   * `{ query | url | image, maxImages?, minWidth?, minHeight?, attach? }`.
   */
  images?: (arg: unknown) => Promise<unknown>
}

