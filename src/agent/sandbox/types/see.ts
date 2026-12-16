/**
 * What this file owns: the sandbox type contract's **see (view image)** group — the input for
 * the top-level see api (see learn/see).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are unchanged
 * and everything is re-exported verbatim through the src/agent/sandbox/types.ts facade, so
 * callers keep their import paths.
 */

/**
 * see input (top-level api, see SandboxOptions.see and learn/see).
 *
 * raw is the string form: an http(s) image URL, `data:image/...;base64,…`, or bare base64; the
 * object form splits the fields apart and can add mime (used when bare base64 has no prefix, or
 * via magic-number sniffing) and name. The pdf branch views a page of a PDF: pdf accepts an
 * http(s) URL / moji:static/<uuid> / user-relative path; page starts at 1 (single or array, at
 * most 4 pages at once), rendered to an image only, no text-layer extraction.
 */
export interface SeeRequest {
  raw?: string
  url?: string
  base64?: string
  mime?: string
  name?: string
  pdf?: string
  page?: number | number[]
  /** Image description or caption (e.g. 'Figure 3 overall architecture'), written straight into static-asset metadata */
  caption?: string
  /** Sort index (e.g. 1, 2, 3), written straight into static-asset metadata */
  order?: number
}

