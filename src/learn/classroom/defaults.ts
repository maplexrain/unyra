/** 课堂默认课件（无旧池依赖，UI 与数据层共用）。 */
import type { LessonCourse } from './types'

export function createDefaultLessonCourse(title: string = '新课堂'): LessonCourse {
  return {
    courseId: `course_${Date.now()}`,
    title,
    description: '',
    scenes: [],
  }
}
