/**
 * Dynamic compilation of external TSX modules.
 *
 * Shared by the renderer and the built-in 'design preview' service: Sucrase strips TypeScript,
 * turns JSX into React calls, and converts imports to require; it does no type checking and
 * is not part of the Vite bundle. External files may import react / react/jsx-runtime; no other
 * packages are injected, so internal app modules or arbitrary Node capabilities are not
 * exposed to user files.
 */
import { transform } from 'sucrase'
import * as React from 'react'
import * as JSXRuntime from 'react/jsx-runtime'
import * as JSXDevRuntime from 'react/jsx-dev-runtime'

export interface CompiledExternalModule {
  def?: Record<string, unknown>
  error?: string
}

/** Whitelist require for external files only; unknown dependencies return undefined instead of probing Node modules. */
function externalRequire(id: string): unknown {
  if (id === 'react') return React
  if (id === 'react/jsx-runtime') return JSXRuntime
  if (id === 'react/jsx-dev-runtime') return JSXDevRuntime
  throw new Error(`Unsupported external dependency: ${id} (only react / react/jsx-runtime are allowed)`)
}

/**
 * Compile and execute one TSX. The returned def is the object from the source file's
 * `export default`. The filename is used only for error messages and sourceURL, not for path
 * resolution.
 */
export function compileExternalTsx(source: string, fileName: string): CompiledExternalModule {
  let code: string
  try {
    code = transform(source, {
      transforms: ['typescript', 'jsx', 'imports'],
      jsxRuntime: 'automatic',
      jsxImportSource: 'react',
      production: true,
    }).code
  } catch (err) {
    return { error: `TSX compile failed: ${err instanceof Error ? err.message : String(err)}` }
  }

  const mod = { exports: {} as Record<string, unknown> }
  try {
    const run = new Function(
      'require',
      'module',
      'exports',
      'React',
      `${code}\n//# sourceURL=unyra-external:///${encodeURI(fileName)}`,
    )
    run(externalRequire, mod, mod.exports, React)
  } catch (err) {
    return { error: `TSX run failed: ${err instanceof Error ? err.message : String(err)}` }
  }

  const raw = (mod.exports.default ?? mod.exports) as unknown
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'The module must export an object as default' }
  }
  return { def: raw as Record<string, unknown> }
}
