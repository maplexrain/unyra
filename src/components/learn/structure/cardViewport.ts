/*
 * 画布可视区域的纯几何：把相机与视口换成世界坐标包围盒，再判断卡片是否露头。
 *
 * 与 `StructureCanvas` 里做性能裁剪的 `viewportBox` 不同，这里**不加** 500px 缓冲垫：
 * 那个盒子用来保留边缘附近的 DOM，防闪烁；自动已读要的是「人真实看得到的范围」，
 * 加垫会把屏幕外一圈的新节点也误标成已读。两个盒子各算各的。
 */

export interface CanvasViewportBox {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ViewportCard {
  uuid: string
  x: number
  y: number
  width: number
  height: number
  isNew?: boolean
}

/** 相机 + 视口 → 世界坐标里真正可见的矩形；还没量到尺寸时返回 null */
export function canvasViewportOf(
  camera: { x: number; y: number; zoom: number },
  view: { width: number; height: number },
): CanvasViewportBox | null {
  if (!view.width || !view.height) return null
  const z = Math.max(camera.zoom, 0.05)
  return {
    left: -camera.x / z,
    top: -camera.y / z,
    right: (-camera.x + view.width) / z,
    bottom: (-camera.y + view.height) / z,
  }
}

/** 卡片与可视矩形有交集（贴边也算露头） */
export function cardIntersectsViewport(card: Omit<ViewportCard, 'uuid' | 'isNew'>, box: CanvasViewportBox): boolean {
  return card.x <= box.right && card.x + card.width >= box.left && card.y <= box.bottom && card.y + card.height >= box.top
}

/**
 * 这一次镜头里露过头的**新**节点。
 * 返回 uuid 数组而不是 Set，调用方只关心「有哪些」，让父层把这次浏览记下来。
 */
export function visibleNewCardIds(cards: readonly ViewportCard[], box: CanvasViewportBox | null): string[] {
  if (!box) return []
  const out: string[] = []
  for (const card of cards) {
    if (!card.isNew) continue
    if (cardIntersectsViewport(card, box)) out.push(card.uuid)
  }
  return out
}
