/**
 * This file owns the IPC contract for the **plugin directory ({root}/plugins/)** channel group.
 *
 * Since 2026-12 a plugin is a directory rather than a single file:
 *   plugins/{uuid}/
 *     manifest.json
 *     main.{js|jsx|ts|tsx}
 *     src/                     optional module directory (any depth)
 *     unyra.d.ts               host API type declarations (rebuildable from settings)
 *     cover.{png|jpg|jpeg|webp|svg}
 *     assets/
 *     data.jsonl
 *     kv.json                  small key/value store (pluginExtras channel)
 *
 * The main process only scans the directory, serves source (the entry plus the sources it imports),
 * reads covers, and reads/writes the enabled list, data.jsonl and kv.json. Plugin code is compiled
 * and executed in the renderer (see src/lib/plugins.ts).
 */

/**
 * Permissions a plugin may declare. Today this is a **product boundary, not a sandbox**: plugins
 * still share the renderer context with the app (see the permissions section of docs/plugins.md),
 * but newer APIs are gated on the declaration and undeclared calls throw on the spot. At least
 * 'what the plugin quietly uses' becomes visible in the manifest.
 *
 * This list is the single source of truth: the main process reuses it for the manifest whitelist,
 * so the two sides cannot drift and leave a newly declared permission dropped as unknown.
 */
export const PLUGIN_PERMISSIONS = [
  'network',
  'notifications',
  'openExternal',
  'files',
  'clipboard',
  'docs',
  'page',
  'speech',
] as const

export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number]

export interface PluginManifest {
  /** Human-readable name; defaults to the directory name (uuid) */
  name?: string
  version?: string
  description?: string
  author?: string
  /** Optional entry filename; defaults to the first of main.tsx / main.ts / main.jsx / main.js */
  main?: string
  /**
   * Major version of the host API the plugin requires (e.g. '2'). Missing means compatible; a
   * requirement above the host's current version fails at load time and tells the user to update,
   * instead of discovering a missing API halfway through.
     */
  apiVersion?: string
  /** Extra runtime permissions; undeclared means the matching API is unavailable (see PluginPermission) */
  permissions?: PluginPermission[]
}

/** One plugin directory inside the plugin root. */
export interface PluginEntry {
  /** Directory name, also the plugin's unique id (uuid) */
  id: string
  /** Absolute directory path (shown in settings and used by 'open in file manager') */
  dir: string
  /** Parsed manifest.json; empty object when the file is missing or broken */
  manifest: PluginManifest
  /** Display name: manifest.name or the uuid */
  name: string
  version?: string
  description?: string
  author?: string
  /** Entry filename (relative to the plugin directory); null when no usable entry exists */
  main: string | null
  /** Major API version declared by the manifest; empty means 'treat as compatible' */
  apiVersion?: string
  /** Runtime permissions declared by the manifest (known ones only; older entries may lack the field) */
  permissions?: PluginPermission[]
  /** Cover data URL (cover.*; absent when unreadable) */
  cover?: string
  /** Size of the entry file in bytes */
  bytes: number
  /** Entry file modification time (ms timestamp) */
  mtime: number
  enabled: boolean
  /** Structural problems (missing entry, broken manifest …); when set, this row must not be enabled */
  error?: string
}

/** Result of listing the plugin directory. */
export type PluginListResult =
  | { ok: true; dir: string; entries: PluginEntry[] }
  | { ok: false; error: string }

/** One file of plugin source (path is a forward-slash path relative to the plugin directory). */
export interface PluginSourceFile {
  path: string
  content: string
}

/**
 * Result of reading plugin source.
 *
 * `content` is the entry file, kept for older callers; `files` is the entry plus every module it
 * imports (including .json data modules). The renderer resolves imports by relative path, so a
 * plugin can span multiple files and directories.
 */
export type PluginSourceResult =
  | { ok: true; content: string; files: PluginSourceFile[] }
  | { ok: false; error: string }

/** Result of reading plugins/{uuid}/data.jsonl: one JSON value per line. */
export type PluginDataResult = { ok: true; values: unknown[] } | { ok: false; error: string }

/** Result of scaffolding a plugin. */
export type PluginCreateResult =
  | { ok: true; id: string; dir: string }
  | { ok: false; error: string }

/** Write the built-in unyra.d.ts template into the plugin directory. */
export type PluginWriteTypesResult =
  | { ok: true; path: string }
  | { ok: false; error: string }

/** One npm script from the plugin's package.json. */
export interface PluginScript {
  name: string
  command: string
}

/** Local tooling and package.json environment the plugin detail page needs. */
export interface PluginEnvironment {
  node: { available: boolean; version?: string; error?: string }
  npm: { available: boolean; version?: string; error?: string }
  /** Whether node_modules exists in the plugin directory; if not, show 'install dependencies' first */
  nodeModules: boolean
  packageJson: { exists: boolean; path: string; scripts: PluginScript[]; error?: string }
}

export type PluginEnvironmentResult = { ok: true; env: PluginEnvironment } | { ok: false; error: string }

/** Result of installing a dropped .uxt; installed but disabled by default. */
export type PluginInstallResult =
  | { ok: true; id: string; name: string; dir: string; enabled: false }
  | { ok: false; error: string }

/** Result of deleting the plugin directory. */
export type PluginDeleteResult = { ok: true } | { ok: false; error: string }

/** Result of running one npm script; output is truncated for the detail page. */
export interface PluginScriptRunResult {
  ok: boolean
  code: number
  output: string
  error?: string
}

/** Cookies read by `unyra.WebView` (only from the plugin's own persist:plugin-uuid partition). */
export interface PluginWebViewCookie {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  session: boolean
  expirationDate?: number
  sameSite?: string
}

export type PluginWebViewCookiesResult =
  | { ok: true; cookies: PluginWebViewCookie[] }
  | { ok: false; error: string }

/* ---------- Plugin KV (plugins/{uuid}/kv.json) ---------- */

/** Read one key; value promises nothing beyond JSON (only JSON-serializable values are possible) */
export type PluginKvGetResult = { ok: true; value?: unknown } | { ok: false; error: string }
export type PluginKvKeysResult = { ok: true; keys: string[] } | { ok: false; error: string }

/* ---------- Plugin HTTP (plugins:http) ---------- */

export type PluginHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'

export interface PluginHttpRequest {
  url: string
  method?: PluginHttpMethod
  /** Request headers; hop-by-hop headers (host / content-length etc.) are dropped by the main process */
  headers?: Record<string, string>
  /** Text request body; 1 MB limit */
  body?: string
  /** Timeout in ms, default 20s, range 1–60s */
  timeoutMs?: number
}

export type PluginHttpResult =
  | { ok: true; status: number; finalUrl: string; body: string; truncated?: boolean }
  | { ok: false; error: string }

/* ---------- Plugin files (plugins/{uuid}/files/ and user-picked handles) ---------- */

/** One entry in the plugin's private file directory; path is a forward-slash path relative to files/. */
export interface PluginFileEntry {
  name: string
  path: string
  kind: 'file' | 'dir'
  size: number
  mtime: number
}

/** Native dialog parameters for files.pick / files.save. */
export interface PluginFilePickerOptions {
  mode?: 'open' | 'save'
  title?: string
  /** Default filename in the save dialog */
  defaultName?: string
  multiple?: boolean
  filters?: Array<{ name: string; extensions: string[] }>
}

/** A file the user picked through the system dialog; token is a capability handle in the main process, not a path. */
export interface PluginFileHandleInfo {
  token: string
  name: string
  mode: 'open' | 'save'
}

export type PluginFilesHomeResult =
  | { ok: true; root: string; maxBytes: number; fileMaxBytes: number }
  | { ok: false; error: string }

export type PluginFilesListResult =
  | { ok: true; entries: PluginFileEntry[] }
  | { ok: false; error: string }

export type PluginFilesTextResult = { ok: true; text: string } | { ok: false; error: string }

export type PluginFilesPickResult =
  | { ok: true; handles: PluginFileHandleInfo[] }
  | { ok: false; error: string }

export type PluginFileHandleStatResult =
  | { ok: true; name: string; mode: 'open' | 'save'; size: number; mtime: number }
  | { ok: false; error: string }
