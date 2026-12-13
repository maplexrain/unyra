/**
 * 回执折节点对象：节点对象（__node 门面）的 content 是吐 Promise 的 getter、方法都是
 * 函数——结构化克隆必炸（真沙箱），进 safeJson 也只会变成 {}（进程内）。返回值里遇到
 * 就折成一份**纯数据快照**（uuid/kind/title/relations）：回执照样可读，模型要再用这个
 * 节点就按 uuid 重新 get。
 *
 * 两份运行时各自自包含：真沙箱的副本在 sandboxRuntime.js（结构守卫
 * tests/sandboxRuntimeFacade.test.ts 钉住两份都在），本文件服务进程内直调。
 */
/**
 * 嵌套字符串的折叠阈值。
 *
 * 这个数不是「上下文上限」，只是「单个字段大到不值得原样塞回」的止损线：
 * - 太小会把 2~5k 的 schema / 文档正文折断，模型被迫反复分片（真实反馈里的 2400 字被折）；
 * - 太大则一份对象里多个大字段仍可能把整次回执顶到 32k，由 clip 兜底。
 * 取 6000：常见 schema（约 4.7k）与短讲义（约 5.5k）能一次读完，再大就明确提示分片。
 */
const MAX_NESTED_STRING_CHARS = 6000

/** 折叠时保留的首尾长度：够模型判断内容是什么，又不把整段塞回上下文 */
const FOLD_HEAD_CHARS = 300
const FOLD_TAIL_CHARS = 100

export function foldNodes(v: unknown, seen: Set<unknown> = new Set(), isRoot: boolean = true): unknown {
  if (!v || typeof v !== 'object') {
    if (typeof v === 'string' && !isRoot && v.length > MAX_NESTED_STRING_CHARS && !v.startsWith('data:image/')) {
      return (
        v.slice(0, FOLD_HEAD_CHARS) +
        `\n... [折叠: 字段内容共 ${v.length} 字符；只保留前 ${FOLD_HEAD_CHARS} / 后 ${FOLD_TAIL_CHARS}，未落盘。需要全文请分片读取或缩小查询] ...\n` +
        v.slice(-FOLD_TAIL_CHARS)
      )
    }
    return v
  }
  // __node 判定放在 seen 之前：节点对象折成快照就返回（终结点），不进路径也不该挡后面再次出现
  if ((v as { __node?: unknown }).__node === true) {
    const n = v as { uuid?: unknown; kind?: unknown; title?: unknown; relations?: unknown }
    return { __node: true, uuid: n.uuid, kind: n.kind, title: n.title, relations: n.relations }
  }
  if (seen.has(v)) return '［循环引用］'
  seen.add(v)
  // seen 记的是「当前路径」而不是「见过的全部」：同一对象出现两次是重复，不是循环
  if (Array.isArray(v)) {
    const out = v.map((x) => foldNodes(x, seen, false))
    seen.delete(v)
    return out
  }
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(v as Record<string, unknown>)) {
    out[k] = foldNodes((v as Record<string, unknown>)[k], seen, false)
  }
  seen.delete(v)
  return out
}
