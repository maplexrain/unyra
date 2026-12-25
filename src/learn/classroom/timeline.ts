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
          appear: 'Fade in',
          disappear: 'Fade out',
          highlight: 'Highlight element',
          unhighlight: 'Unhighlight',
          dimOthers: 'Dim others',
          resetFocus: 'Reset focus',
          move: 'Move',
          scale: 'Scale',
          drawSvg: 'Draw SVG',
          updateText: 'Update text',
          pulse: 'Pulse beat',
          riseIn: 'Rise in',
          unfold: 'Unfold',
          stamp: 'Stamp',
          blurIn: 'Blur in',
          popIn: 'Pop in',
          zoomIn: 'Push-in zoom',
          spotlight: 'Spotlight lift',
          shimmer: 'Shimmer',
          ripple: 'Ripple',
          glow: 'Glow',
          slideInLeft: 'Slide in left',
          slideInRight: 'Slide in right',
          slideInTop: 'Slide in top',
          slideInBottom: 'Slide in bottom',
          countUp: 'Count up',
          typewriter: 'Typewriter',
          shake: 'Shake',
          tada: 'Tada bloom',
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
          label = `Pause beat (${action.duration}ms)`
          snippet = `Breather hold in the scene (${action.duration}ms)`
        } else {
          label = `Visuals (${visualCount} actions)`
          snippet = currentVisuals.join(', ') || 'Visual animation advancing'
        }

        beats.push({
          beatId: `${scene.id}_beat_${beats.length}`,
          sceneIndex: sceneIdx,
          sceneTitle: scene.title || `Scene ${sceneIdx + 1}`,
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
