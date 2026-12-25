/** Default classroom courseware (no legacy pool dependency; shared by UI and data layers). */
import type { LessonCourse } from './types'

export function createDefaultLessonCourse(title: string = 'New classroom'): LessonCourse {
  return {
    courseId: `course_${Date.now()}`,
    title,
    description: '',
    scenes: [],
  }
}
