/** Default classroom courseware (no legacy pool dependency; shared by UI and data layers). */
import type { LessonCourse } from './types'

export function createDefaultLessonCourse(title: string = '新课堂'): LessonCourse {
  return {
    courseId: `course_${Date.now()}`,
    title,
    description: '',
    scenes: [],
  }
}
