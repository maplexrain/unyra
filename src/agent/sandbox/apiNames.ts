/**
 * The api list actually mounted in this session.
 *
 * Why it is computed separately: the Worker side previously built api facades from the **full
 * registry**, so unmounted groups still looked available (api.exam has create, and __help
 * prints them), and only the real call reported "this api is not in the sandbox" on the host
 * side — the model assumes it misspelled the name and repeatedly tries different spellings.
 *
 * Here we reverse-enumerate **recursively** from the api object actually assembled by buildApi:
 * a three-level group like design.component.list must be enumerated down to the leaf, otherwise
 * the Worker only builds two empty objects, design / design.component, and
 * api.design.component.list is still not callable.
 *
 * `visibleApiNames` / `visibleGroupKeys` are then filtered by apiAllow: assembled does not mean
 * open in this layer. Otherwise the role's help lists design and the work's help lists role-only
 * groups, and the model calling them is only blocked by apiAllow.
 */
export function mountedApiNames(api: Record<string, unknown>): string[] {
  const names: string[] = []
  const walk = (prefix: string, value: Record<string, unknown> | ((...args: never[]) => unknown)) => {
    for (const [key, child] of Object.entries(value)) {
      if (key === '__help') continue
      const full = prefix ? prefix + '.' + key : key
      if (typeof child === 'function') {
        names.push(full)
        // api.node is a callable facade that also carries methods like get / update: keep both.
        // Only the function's own enumerable properties let us reach leaves such as node.get.
        walk(full, child as unknown as Record<string, unknown>)
      } else if (child && typeof child === 'object') {
        walk(full, child as Record<string, unknown>)
      }
    }
  }
  walk('', api)
  return names
}

/** The root help lists only groups **actually open in this layer**; core is always present (help is always available, not listed in apiAllow) */
export function visibleGroupKeys(api: Record<string, unknown>, allow?: readonly string[]): string[] {
  const keys = mountedGroupKeys(api)
  if (!allow?.length) return keys
  const always = new Set(['help', 'log', 'core'])
  return keys.filter((key) => always.has(key) || allow.includes(key))
}

/** api names actually open in this layer that the Worker needs to build facades for; help / log are always available */
export function visibleApiNames(api: Record<string, unknown>, allow?: readonly string[]): string[] {
  const names = mountedApiNames(api)
  if (!allow?.length) return names
  const always = new Set(['help', 'log'])
  return names.filter((name) => always.has(name) || allow.includes(name.split('.')[0]))
}

/** Root help group list (by assembly result only, no permission filter; used by the settings page catalog) */
export function mountedGroupKeys(api: Record<string, unknown>): string[] {
  return Object.keys(api).filter((key) => key !== '__help')
}
