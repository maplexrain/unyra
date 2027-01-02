import { t } from '../../../i18n'

const TYPE_LABEL: Record<string, string> = {
  single: 'Single choice',
  multiple: 'Multiple choice',
  truefalse: 'True/false',
  fill: 'Fill in the blank',
  short: 'Short answer',
}

export function questionTypeLabel(type: string): string {
  const key = TYPE_LABEL[type]
  return key ? t(key) : type
}
