/**
 * 本会话实际挂载的 api 名单。
 *
 * 为什么要单独算：Worker 侧原先按**全量注册表**建 api 门面，于是没挂载的组也长得
 * 出来（api.exam 有 create、__help 也能打印），真正调用才在宿主侧报「沙箱里没有
 * 这个 api」——模型会以为是自己名字写错，反复换写法。
 *
 * 这里从 buildApi 真正装配出来的 api 对象**递归**反向枚举：像 design.component.list
 * 这种三层组也必须枚举到叶子，否则 Worker 只建出 design / design.component 两个
 * 空对象，api.design.component.list 仍然不可调用。
 *
 * `visibleApiNames` / `visibleGroupKeys` 再按 apiAllow 过滤：装配出来不等于本层开放。
 * 否则 role 的 help 会列 design、work 的 help 会列 role-only 组，模型照着调只会被
 * apiAllow 拦下。
 */
export function mountedApiNames(api: Record<string, unknown>): string[] {
  const names: string[] = []
  const walk = (prefix: string, value: Record<string, unknown> | ((...args: never[]) => unknown)) => {
    for (const [key, child] of Object.entries(value)) {
      if (key === '__help') continue
      const full = prefix ? prefix + '.' + key : key
      if (typeof child === 'function') {
        names.push(full)
        // api.node 是可调用门面，同时挂着 get / update 等方法：两条都要保留。
        // 递归函数自身的可枚举属性，才能拿到 node.get 这类叶子。
        walk(full, child as unknown as Record<string, unknown>)
      } else if (child && typeof child === 'object') {
        walk(full, child as Record<string, unknown>)
      }
    }
  }
  walk('', api)
  return names
}

/** 根 help 只列**本层真正开放**的组；core 恒在场（help 恒可用，不列进 apiAllow） */
export function visibleGroupKeys(api: Record<string, unknown>, allow?: readonly string[]): string[] {
  const keys = mountedGroupKeys(api)
  if (!allow?.length) return keys
  const always = new Set(['help', 'log', 'core'])
  return keys.filter((key) => always.has(key) || allow.includes(key))
}

/** 本层真正开放、Worker 需要建门面的 api 名；help / log 恒可用 */
export function visibleApiNames(api: Record<string, unknown>, allow?: readonly string[]): string[] {
  const names = mountedApiNames(api)
  if (!allow?.length) return names
  const always = new Set(['help', 'log'])
  return names.filter((name) => always.has(name) || allow.includes(name.split('.')[0]))
}

/** 根 help 的组列表（只按装配结果，不做权限过滤；设置页目录用） */
export function mountedGroupKeys(api: Record<string, unknown>): string[] {
  return Object.keys(api).filter((key) => key !== '__help')
}
