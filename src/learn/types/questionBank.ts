/**
 * Goal-level question bank entry.
 *
 * A bank is a flat bag of individual questions under one learning goal — questions are not
 * grouped by paper. The six fields are the complete public shape; `options` and choice
 * `answer` values hold option **content** (not A/B/C letters). The bank is persisted in
 * `goals/{goalId}/question-bank.json` and filled automatically from generated exam papers.
 */
export interface QuestionBankItem {
  id: string
  tags: string[]
  title: string
  type: string
  /** Option contents for single / multiple choice (empty for other types) */
  options: string[]
  answer: string
}
