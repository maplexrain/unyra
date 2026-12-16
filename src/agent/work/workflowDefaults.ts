/**
 * Runtime defaults for workflow parameters that follow the active user's state.
 * Kept outside the work manager so the manager stays below the file-size limit.
 */
import { getLocale } from '../../i18n'
import { activeProfile } from '../../user/store'
import type { WorkflowDefaultContext } from '../workflow/types'

export function currentWorkflowDefaultContext(): WorkflowDefaultContext {
  const fromProfile = activeProfile()?.language?.trim()
  if (fromProfile) return { profileLanguage: fromProfile }
  return { profileLanguage: getLocale() === 'zh' ? 'Chinese (zh-CN)' : 'English' }
}