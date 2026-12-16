/**
 * Tickless beat timeline calculation and aggregation algorithm (Tickless Beat
 * Timeline)
 */
import type { LessonCourse, TimelineBeat } from './types'

/** Aggregate a course's action stream into a tickless beat sequence */
export function buildTimelineBeats(course: LessonCourse): TimelineBeat[] {
  const beats: TimelineBeat[] = []

  course.scenes.forEach((scene, sceneIdx) => {
    // Missing actions are treated as empty (the read-back layer repairScenes self-heals; here we only catch a malformed shape assembled in memory)
    const actions = scene.actions ?? []
    let batchStart = 0
    let visualCount = 0
    const currentVisuals: string[] = []

    actions.forEach((action, actIdx) => {
      // Legacy checkpoint is deprecated: it takes no part in beats and does not block playback
      if (action.type === 'checkpoint') return
      const isBlocking = action.blocking ?? (action.type === 'speak')

      if (action.type === 'visual') {
        visualCount++
        const verbMap: Record<string, string> = {
          appear: '淡入',
          disappear: '淡出',
          highlight: '高亮',
          unhighlight: '取消高亮',
          dimOthers: '聚光',
          resetFocus: '重置焦点',
          move: '移动',
          scale: '缩放',
          drawSvg: '绘制SVG',
          updateText: '更新文本',
          pulse: '脉冲',
          riseIn: '浮升',
          unfold: '展开',
          stamp: '落印',
          blurIn: '景深聚焦',
          popIn: '微弹登场',
          zoomIn: '推镜聚焦',
          spotlight: '追光抬升',
          shimmer: '流光掠影',
          ripple: '涟漪聚焦',
          glow: '光晕呼吸',
          slideInLeft: '左滑入',
          slideInRight: '右滑入',
          slideInTop: '上降落',
          slideInBottom: '下浮现',
          countUp: '数字滚动',
          typewriter: '逐字板书',
          shake: '警示震颤',
          tada: '欢庆绽放',
        }
        const vName = verbMap[action.verb] || action.verb
        currentVisuals.push(`${vName} #${action.target}`)
      }

      const isLastAction = actIdx === actions.length - 1

      // On hitting a blocking action, or being the last action of this scene, close into one beat
      if (isBlocking || isLastAction) {
        let label = ''
        let snippet = ''
        if (action.type === 'speak') {
          label = action.text.slice(0, 18) + (action.text.length > 18 ? '...' : '')
          snippet = action.subtitle || action.text
        } else if (action.type === 'wait') {
          label = `停顿 (${action.duration}ms)`
          snippet = `画面气口留白停顿 ${action.duration}ms`
        } else {
          label = `画面呈现 (${visualCount}项动作)`
          snippet = currentVisuals.join('、') || '视觉动画推进'
        }

        beats.push({
          beatId: `${scene.id}_beat_${beats.length}`,
          sceneIndex: sceneIdx,
          sceneTitle: scene.title || `画面 ${sceneIdx + 1}`,
          startActionIndex: batchStart,
          endActionIndex: actIdx,
          label,
          snippet,
          visualActionCount: visualCount,
          visualDetails: currentVisuals.length > 0 ? [...currentVisuals] : undefined,
        })

        batchStart = actIdx + 1
        visualCount = 0
        currentVisuals.length = 0
      }
    })
  })

  return beats
}

/** Find which beat node the current cursor sits in */
export function findBeatIndex(
  beats: TimelineBeat[],
  sceneIndex: number,
  actionIndex: number
): number {
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i]
    if (b.sceneIndex === sceneIndex && actionIndex >= b.startActionIndex && actionIndex <= b.endActionIndex) {
      return i
    }
  }
  // When not strictly inside an interval, match the nearest beat of this scene
  for (let i = beats.length - 1; i >= 0; i--) {
    if (beats[i].sceneIndex === sceneIndex) {
      return i
    }
  }
  return 0
}
