/**
 * web（网页节点）——一张网页自己的卡，**不再是 file 的一种 fileKind**。
 *
 * 为什么单独成一种：
 * - 网页的「绑定」语义和文件不一样。文件可以换路径、换 url；网页选定就定了——
 *   地址变了就是另一篇东西，不该在同一张卡上漂移。所以 url 只在创建时写，
 *   `validateUpdate` 明确拒绝改写（这条规则就放在这里，不靠调用方自觉）。
 * - 网页会自己长内容：加载完成后回写标题与 favicon，另有正文快照与页面截图。
 *   这些字段都属于「这张卡自足」的一部分，跟着节点落盘、跟着拓扑图分享走。
 *
 * 画布上它比普通卡高一截：标题行下面是页面截图（低画质 JPEG），不再显示 url。
 */

import type { NodeKindSpec } from '../types'
import type { WebData } from '../model'
import { sanitizeWebAnnots } from '../../../../shared/webMarks'
import type { Annotation } from '../../types/node'
import { webCardHeight, WEB_CARD_W } from '../canvasMetrics'
import { isRecord, trimmed } from './shared'

const URL_RE = /^(https?):\/\/\S+$/i

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** 把输入整理成 WebData：除 url 外全部可选，且一律以「新的优先、旧的兜底」为准 */
function toData(raw: unknown, prev: WebData | null): WebData {
  const src = isRecord(raw) ? raw : {}
  return {
    url: (typeof src.url === 'string' ? src.url : (prev?.url ?? '')).trim(),
    ...(src.titleCustomized === true || (src.titleCustomized === undefined && prev?.titleCustomized)
      ? { titleCustomized: true }
      : {}),
    ...(str(src.icon) ?? prev?.icon ? { icon: (str(src.icon) ?? prev?.icon) as string } : {}),
    ...(str(src.shot) ?? prev?.shot ? { shot: (str(src.shot) ?? prev?.shot) as string } : {}),
    ...(typeof (src.shotAspect ?? prev?.shotAspect) === 'number'
      ? { shotAspect: (src.shotAspect ?? prev?.shotAspect) as number }
      : {}),
    ...(typeof (src.shotAt ?? prev?.shotAt) === 'number' ? { shotAt: (src.shotAt ?? prev?.shotAt) as number } : {}),
    ...(typeof (src.cachedContent ?? prev?.cachedContent) === 'string'
      ? { cachedContent: (src.cachedContent ?? prev?.cachedContent) as string }
      : {}),
    ...(typeof (src.cachedAt ?? prev?.cachedAt) === 'number' ? { cachedAt: (src.cachedAt ?? prev?.cachedAt) as number } : {}),
    /*
     * 页内标注：显式给了就整批替换（删除标注也走这里），没给就沿用旧的。
     * 逐条过 sanitizeMarks——数据可能来自磁盘 / 分享来的拓扑图，不可信。
     */
    ...((): { annotations?: Annotation[] } => {
      if (src.annotations === undefined) return prev?.annotations && prev.annotations.length ? { annotations: prev.annotations } : {}
      const next = sanitizeWebAnnots(src.annotations)
      return next ? { annotations: next as Annotation[] } : {}
    })(),
  }
}

export const webKindSpec: NodeKindSpec<'web'> = {
  kind: 'web',
  label: '网页',
  maxParents: Infinity,
  allowedChildren: ['outline', 'doc', 'note', 'superdoc', 'exam'],

  createData(input) {
    const data = toData(input, null)
    /*
     * 地址**可以留空**：从顶部节点列表拖出来的就是一张「待绑定」的网页卡，
     * 地址在卡面上那条输入框里写（写一次就锁死，见 validateUpdate）。
     * 空白卡实体要有意义，所以这里只校验「给了就得是 http(s)」。
     */
    if (!trimmed(data.url)) return { ok: true, data }
    if (!URL_RE.test(data.url)) return { ok: false, error: '网页节点的 url 必须是 http(s) 链接' }
    return { ok: true, data }
  },

  /**
   * url 一旦写上就不可改：这是网页节点与文件节点最本质的区别（见文件头）。
   * 唯一允许的写是「从空到有」——那是把待绑定的卡绑上地址。
   * 想指向另一个地址就新建一张卡，别让一张卡的历史飘走。
   */
  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'web 的 data 必须是对象' }
    if (patch.data.url !== undefined) {
      if (typeof patch.data.url !== 'string') return { ok: false, error: 'web 的 url 必须是字符串' }
      const next = trimmed(patch.data.url)
      const bound = trimmed(prev.data.url)
      if (bound && next !== bound) {
        return { ok: false, error: '网页节点的 url 绑定后不能修改：换一页请新建节点' }
      }
      if (!bound && !next) return { ok: false, error: 'web 的 url 不能为空' }
      if (next && !URL_RE.test(next)) return { ok: false, error: '网页节点的 url 必须是 http(s) 链接' }
    }
    return { ok: true, data: toData(patch.data, prev.data) }
  },

  agentDoc: {
    summary:
      '网页节点——一张网页（url 写一次就锁死，之后不可改）。标题、favicon、正文快照与页面截图都会随节点落盘，分享拓扑图也带得走。',
    createFields: 'title、data.url（http(s)；可从空白卡起，之后再绑一次）',
    updateFields: 'title、data.url（只在原本为空时可绑一次）、data.icon、data.shot、data.cachedContent、data.annotations（整批替换，与文档页同一口径）',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      url: node.data.url,
      hasIcon: !!node.data.icon,
      hasShot: !!node.data.shot,
      cached: !!node.data.cachedContent,
      annotations: node.data.annotations?.length ?? 0,
    }
  },

  canvas: {
    width: WEB_CARD_W,
    measureHeight(node) {
      return webCardHeight(node.data.shotAspect)
    },
    present(node) {
      return {
        title: node.title,
        // 不显示 url：卡面上说的是「这是哪一页」（标题 + 截图），不是它从哪来
        subtitle: '',
        web: {
          // url 只给「待绑定」判断用（空串 → 卡面出地址输入框），卡面并不画它
          url: node.data.url,
          ...(node.data.icon ? { icon: node.data.icon } : {}),
          ...(node.data.shot ? { shot: node.data.shot } : {}),
          ...(node.data.shotAspect ? { shotAspect: node.data.shotAspect } : {}),
        },
      }
    },
  },
}
