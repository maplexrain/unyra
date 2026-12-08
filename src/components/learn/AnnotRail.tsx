/**
 * 网页页签左侧那条竖工具栏（40px）：网页本身没有工具条，所以由这一列提供入口。
 * 它是页面布局里实打实的一列，占住宽度、不浮在网页上方遮挡正文；
 * 第一枚是「注解统计」——鼠标停上去在右边弹出标注 tip（列表不再是一整列面板，见 AnnotStatsTip）；
 * 第二枚是「整页翻译」——按钮上画实时进度环，悬停 tip 说明是否正在翻译（见 WebTranslateButton）。
 *
 * 文档页不要用这个：那边接进它本来就有的 DocFloat，见 annotStatsHost。
 */
import type { Annotation } from '../../learn/types'
import { AnnotStatsButton } from './AnnotStatsTip'
import { PluginSurfaceTools } from '../plugins/PluginSurfaceTools'
import { WebTranslateButton } from './web/WebTranslateButton'
import type { WebTranslateRail } from './web/webTranslateProgress'

/** 40px 是产品口径（和文档页那条竖工具条同宽） */
export const ANNOT_RAIL_W = 40

export interface AnnotRailProps {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  /** 修改这一条：直接打开网页页签里的注解输入框 */
  onEdit: (a: Annotation) => void
  onDelete: (a: Annotation) => void
  /** 网页页签才有整页翻译；文档页传空就不画那枚按钮 */
  translation?: WebTranslateRail
}

export default function AnnotRail({ annotations, onLocate, onEdit, onDelete, translation }: AnnotRailProps) {
  return (
    <div
      data-annot-rail=""
      className="no-print relative z-30 flex h-full shrink-0 flex-col items-center gap-1 border-r border-line/70 bg-card/95 py-2 backdrop-blur-sm"
      style={{ width: ANNOT_RAIL_W }}
    >
      <AnnotStatsButton variant="rail" annotations={annotations} onLocate={onLocate} onEdit={onEdit} onDelete={onDelete} />
      {translation && <WebTranslateButton {...translation} />}
      {/* 插件在这条栏上的入口（内置按钮在上，插件按钮顺延） */}
      <PluginSurfaceTools surface="web" />
    </div>
  )
}
