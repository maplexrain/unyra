import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Camera, GraduationCap, MessageSquare, Pencil } from 'lucide-react'
import type { AgentEntity } from '../../../../agent/entity'
import { isBuiltinAgentId, type AgentProfile } from '../../../../agent/agentProfile'
import { updateExternalAgent } from '../../../../agent/externalAgentStore'
import { writeUserImage } from '../../../../lib/storage'
import { t } from '../../../../i18n'
import { AgentAvatarGlyph } from '../AgentAvatarGlyph'
import { SectionHead } from './shared'

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsDataURL(file)
  })
}

type EditingField = 'name' | 'bio' | null

export function InfoTab({
  entity,
  onChange = () => {},
  onToast = () => {},
}: {
  entity: AgentEntity
  /** Merge profile overrides; the external agent's name / description / avatar all go through here */
  onChange?: (patch: Partial<AgentProfile>) => void
  onToast?: (msg: string) => void
}) {
  const external = !isBuiltinAgentId(entity.id)
  const fallback = external ? MessageSquare : GraduationCap
  const [name, setName] = useState(entity.name)
  const [bio, setBio] = useState(entity.bio)
  const [editing, setEditing] = useState<EditingField>(null)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setName(entity.name)
    setBio(entity.bio)
    setEditing(null)
  }, [entity.id, entity.name, entity.bio])

  /** Save name / description: profile takes effect immediately, agent.json is synced as a copy, and after resetting the profile it can still be read back */
  const commitName = (): void => {
    setEditing(null)
    if (!external) return
    const next = name.trim()
    if (!next) {
      setName(entity.name)
      return
    }
    setName(next)
    if (next === entity.name) return
    onChange({ name: next })
    void updateExternalAgent(entity.id, { name: next })
  }

  const commitBio = (): void => {
    setEditing(null)
    if (!external) return
    const next = bio.trim()
    setBio(next)
    if (next === (entity.bio ?? '')) return
    onChange({ bio: next || undefined })
    void updateExternalAgent(entity.id, { bio: next })
  }

  const cancelName = (): void => {
    setName(entity.name)
    setEditing(null)
  }

  const cancelBio = (): void => {
    setBio(entity.bio)
    setEditing(null)
  }

  const handleAvatarFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0]
    if (!file || !external) return
    if (!file.type.startsWith('image/')) {
      onToast(t('请选择图片格式文件'))
      return
    }
    setUploading(true)
    try {
      const dataUrl = await readFileAsDataUrl(file)
      const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() || 'png'
      const fileName = `avatar-${Date.now()}.${ext}`
      const rel = `agents/${entity.id}/assets/${fileName}`
      if (!(await writeUserImage(rel, dataUrl))) {
        onToast(t('头像保存失败，请重试'))
        return
      }
      onChange({ avatar: rel })
      await updateExternalAgent(entity.id, { avatar: `assets/${fileName}` })
      onToast(t('头像已更新'))
    } catch {
      onToast(t('头像处理失败，请重试'))
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  const pencilClass =
    'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/45 hover:text-ink-strong'

  return (
    <section className="py-4">
      <SectionHead title={t('基本信息')} />
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <button
          type="button"
          disabled={!external || uploading}
          onClick={() => fileRef.current?.click()}
          title={external ? t('点击更换头像') : t('内置智能体头像不可修改')}
          className={`group relative flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-paper-deep/35 ${
            external ? 'cursor-pointer' : 'cursor-default'
          } ${uploading ? 'cursor-wait opacity-70' : ''}`}
        >
          <AgentAvatarGlyph
            avatarId={entity.avatar}
            fallback={fallback}
            size={46}
            imgSize={112}
            imgClassName="h-28 w-28 object-cover"
          />
          {external && (
            <span
              className={`pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/55 px-1 py-1 text-[10px] text-white transition ${
                uploading ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
              }`}
            >
              <Camera size={11} />
              {uploading ? t('上传中…') : t('更换头像')}
            </span>
          )}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void handleAvatarFile(e)}
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {editing === 'name' ? (
              <input
                autoFocus
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitName()
                  } else if (e.key === 'Escape') {
                    cancelName()
                  }
                }}
                maxLength={80}
                className="w-full max-w-[280px] border-b border-line bg-transparent pb-1 text-[18px] font-semibold leading-tight text-ink-strong outline-none transition focus:border-seal/70"
              />
            ) : (
              <h2 className="text-[18px] font-semibold leading-tight text-ink-strong">{t(entity.name)}</h2>
            )}
            {external && editing !== 'name' && (
              <button type="button" className={pencilClass} title={t('编辑名称')} onClick={() => setEditing('name')}>
                <Pencil size={13} />
              </button>
            )}
            <span className="rounded bg-emerald-500/10 px-1.5 py-px text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
              {external ? t('外部') : t('内置')}
            </span>
            <span className="rounded bg-line/55 px-1.5 py-px text-[10px] text-ink-faint">
              {external ? t('用户数据') : t('只读')}
            </span>
          </div>

          <div className="mt-2 flex items-start gap-1.5">
            {editing === 'bio' ? (
              <textarea
                autoFocus
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                onBlur={commitBio}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    cancelBio()
                  }
                }}
                maxLength={200}
                rows={3}
                className="min-w-0 flex-1 resize-none border-b border-line bg-transparent pb-1 text-[12.5px] leading-relaxed text-ink-strong outline-none transition focus:border-seal/70"
              />
            ) : (
              <p className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-ink-soft">
                {bio ? t(bio) : t('暂无描述')}
              </p>
            )}
            {external && editing !== 'bio' && (
              <button type="button" className={pencilClass} title={t('编辑描述')} onClick={() => setEditing('bio')}>
                <Pencil size={13} />
              </button>
            )}
          </div>

          <dl className="mt-3.5 grid grid-cols-1 gap-x-8 gap-y-1.5 text-[12px] sm:grid-cols-2">
            <div className="flex min-w-0 gap-2">
              <dt className="w-9 shrink-0 text-ink-faint">{t('工作流')}</dt>
              <dd className="min-w-0 truncate font-medium text-ink-strong">
                {entity.workflows.length ? t('{0} 条', entity.workflows.length) : t('暂无')}
              </dd>
            </div>
            <div className="flex min-w-0 gap-2">
              <dt className="w-9 shrink-0 text-ink-faint">{t('记忆')}</dt>
              <dd className="min-w-0 truncate font-medium text-ink-strong">
                {t('长期 {0} · 工作 {1}', entity.memory.long.length, Object.values(entity.memory.work).reduce((n, list) => n + list.length, 0))}
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">
            {external
              ? t('外部智能体：名称、描述与头像点击即可修改；role / work 共用执行基座，API 只保留固有面，其余按外部配置装载。')
              : t('内置智能体的身份固定，名称、简介与头像不可修改。')}
          </p>
        </div>
      </div>
    </section>
  )
}
