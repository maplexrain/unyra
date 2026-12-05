/**
 * 网页页签左侧那条竖工具栏（40px）：网页本身没有工具条，所以由这一列提供入口。
 * 第一枚（目前也是唯一一枚）是「注解统计」——鼠标停上去在右边弹出标注 tip
 * （列表不再是一整列面板，见 AnnotStatsTip）。
 *
 * 文档页不要用这个：那边接进它本来就有的 DocFloat，见 annotStatsHost。
 */
import type { Annotation } from '../../learn/types'
import { AnnotStatsButton } from './AnnotStatsTip'
import { PluginSurfaceTools } from '../plugins/PluginSurfaceTools'

/** 40px 是产品口径（和文档页那条竖工具条同宽） */
export const ANNOT_RAIL_W = 40

export interface AnnotRailProps {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  onDelete: (a: Annotation) => void
}

export default function AnnotRail({ annotations, onLocate, onDelete }: AnnotRailProps) {
  return (
    <div
      data-annot-rail=""
      className="no-print absolute left-0 top-0 bottom-0 z-30 flex flex-col items-center gap-1 border-r border-line/70 bg-card/95 py-2 backdrop-blur-sm"
      style={{ width: ANNOT_RAIL_W }}
    >
      <AnnotStatsButton variant="rail" annotations={annotations} onLocate={onLocate} onDelete={onDelete} />
      {/* 插件在这条栏上的入口（内置按钮在上，插件按钮顺延） */}
      <PluginSurfaceTools surface="web" />
    </div>
  )
}
