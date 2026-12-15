/**
 * esbuild / vite `?raw` import: yields the file's raw source as a string.
 * Only the shape actually used is declared, to avoid pulling in the whole vite/client types.
 */
declare module '*?raw' {
  const content: string
  export default content
}

/**
 * Asset imports: `?url` yields the **bundled address** (in dev it points at the dev server;
 * after bundling, at assets/...). Currently used only by oniguruma's wasm (see
 * src/syntax/GrammarRegistry.ts), fetched the same way as the wasm in
 * lib/voice/whisper/runtime.ts.
 */
declare module '*?url' {
  const url: string
  export default url
}

declare module '*.jpg' {
  const src: string
  export default src
}

declare module '*.png' {
  const src: string
  export default src
}

declare module '*.svg' {
  const src: string
  export default src
}

declare module '*.webp' {
  const src: string
  export default src
}
