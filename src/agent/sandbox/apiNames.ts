/**
 * 本会话实际挂载的 api 名单。
 *
 * 为什么要单独算：Worker 侧原先按**全量注册表**建 api 门面，于是没挂载的组也长得
 * 出来（api.exam 有 create、__help 也能打印），真正调用才在宿主侧报「沙箱里没有
 * 这个 api」——模型会以为是自己名字写错，反复换写法。这里从 buildApi 真正装配出来
 * 的 api 对象反向枚举，Worker 只建这份名单里的门面，没有的组从根上就不存在。
 */
export function mountedApiNames(api: Record<string, unknown>): string[] {
  const names: string[] = []
  for (const [key, value] of Object.entries(api)) {
    if (key === '__help') continue
    if (typeof value === 'function') {
      names.push(key)
      // api.node 是可调用门面，同时挂着 get / update 等方法：两条都要保留
      for (const [sub, fn] of Object.entries(value)) {
        if (sub !== '__help' && typeof fn === 'function') names.push(key + '.' + sub)
      }
      continue
    }
    if (value && typeof value === 'object') {
      for (const [sub, fn] of Object.entries(value)) {
        if (sub !== '__help' && typeof fn === 'function') names.push(key + '.' + sub)
      }
    }
  }
  return names
}

/** 根 help 只列**本会话真的挂载**的组；core 恒在场 */
export function mountedGroupKeys(api: Record<string, unknown>): string[] {
  return Object.keys(api).filter((key) => key !== '__help')
}
