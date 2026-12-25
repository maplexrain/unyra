import { useState } from 'react'
import { X, Check, AlertCircle, Copy } from 'lucide-react'
import { t } from '../../../i18n'
import type { LessonCourse } from '../../../learn/classroom/types'
import { sanitizeCourse } from '../../../learn/classroom/sanitizer'
import { auditCourse } from '../../../learn/classroom/audit'
import { parseLessonXml, serializeLessonXml } from '../../../learn/classroom/xml'

export interface ClassroomEditorModalProps {
  course: LessonCourse
  onClose: () => void
  onSave: (nextCourse: LessonCourse) => void
  /** File classrooms edit XML directly; legacy node classrooms still use JSON */
  format?: 'json' | 'xml'
}

export default function ClassroomEditorModal({
  course,
  onClose,
  onSave,
  format = 'json',
}: ClassroomEditorModalProps) {
  const isXml = format === 'xml'
  const [text, setText] = useState(() =>
    isXml ? serializeLessonXml(course) : JSON.stringify(course, null, 2),
  )
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const handleApply = () => {
    try {
      if (isXml) {
        const parsed = parseLessonXml(text)
        if (!parsed.ok) {
          setError(parsed.error)
          return
        }
        const audit = auditCourse(parsed.course)
        if (audit.errors.length) {
          setError(audit.errors.join('；'))
          return
        }
        onSave(parsed.course)
        onClose()
        return
      }
      const parsed = JSON.parse(text)
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.scenes)) {
        setError(t('Invalid JSON: missing scenes array'))
        return
      }
      const sanitized = sanitizeCourse(parsed as LessonCourse)
      onSave(sanitized)
      onClose()
    } catch (err: unknown) {
      setError(String(err instanceof Error ? err.message : err))
    }
  }

  const handleCopy = () => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div className="flex flex-col w-full max-w-4xl h-[80vh] rounded-2xl border border-line-strong bg-card shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Title bar */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-line bg-paper/60">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-bold text-ink-strong">
              {isXml ? t('Lesson DSL editor (XML)') : t('Lesson DSL editor (JSON)')}
            </span>
            <span className="text-[11px] text-ink-faint">
              {isXml
                ? t('Tag syntax: lesson / scene / board / actions')
                : t('Paste an AI-generated LessonCourse structure directly')}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium text-ink-soft hover:bg-line/60 hover:text-ink transition cursor-pointer border border-line/40"
            >
              <Copy size={13} />
              <span>{copied ? t('Copied') : isXml ? t('Copy XML') : t('Copy JSON')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-ink-soft hover:bg-line/60 hover:text-ink transition cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Error message */}
        {error && (
          <div className="flex items-center gap-2 px-4 py-2 bg-rose-500/10 border-b border-rose-500/20 text-rose-500 text-[12px]">
            <AlertCircle size={14} className="shrink-0" />
            <span className="truncate">{error}</span>
          </div>
        )}

        {/* Editor area */}
        <div className="flex-1 min-h-0 p-3 bg-neutral-950">
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setError(null)
            }}
            spellCheck={false}
            className="w-full h-full resize-none font-mono text-[12.5px] leading-relaxed text-emerald-400 bg-transparent outline-none border-0 select-text p-2 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:bg-neutral-800"
          />
        </div>

        {/* Bottom actions */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-line bg-paper/60">
          <div className="text-[12px] text-ink-faint">
            {isXml
              ? t('XML parsing and course validation run before saving; errors block saving')
              : t('After saving, content is sanitized and remounted automatically')}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl border border-line text-[13px] font-medium text-ink-soft hover:bg-line/50 hover:text-ink transition cursor-pointer"
            >
              {t('Cancel')}
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-seal text-white text-[13px] font-bold hover:bg-seal-deep shadow-xs transition active:scale-95 cursor-pointer"
            >
              <Check size={15} />
              <span>{t('Apply and restart lesson')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
