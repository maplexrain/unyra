/**
 * 值稳定下来之后再交给下游。
 *
 * 给的是渲染重活：整份 `.tex` 排版一次要几百毫秒，如果编辑栏每敲一个字就重排一遍，
 * 打字本身就会一顿一顿的（预览追不上、光标也跟着迟）。停手一小会儿再算，
 * 看到的内容没有区别，敲键盘的手感回来了。
 *
 * `enabled` 为假时原样透传，调用方不必为轻量的内容（markdown）也背一个延迟。
 */
import { useEffect, useState } from 'react'

export function useDebouncedValue<T>(value: T, delay: number, enabled = true): T {
  const [settled, setSettled] = useState(value)

  useEffect(() => {
    if (!enabled) {
      setSettled(value)
      return
    }
    const timer = window.setTimeout(() => setSettled(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay, enabled])

  return enabled ? settled : value
}
