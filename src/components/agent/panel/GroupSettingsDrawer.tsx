/**
 * Right-side group-chat settings drawer: avatar upload, inline name editing, member management
 * and the delete action at the bottom. It stays mounted so opening and closing both animate; the
 * backdrop is a button that closes the drawer when the blank area is clicked.
 */
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Camera, Trash2, X } from 'lucide-react'
import type { AgentProfileId } from '../../../agent/agentProfile'
import { t } from '../../../i18n'
import { removeUserPath, writeUserImage } from '../../../lib/storage'
import ConfirmDialog from '../../ConfirmDialog'
import { EditGlyph } from '../../learn/agent-team/GroupChatGlyphs'
import { GroupAvatarStack } from '../../learn/agent-team/GroupAvatarStack'
import type { GroupChatAgent } from './GroupChatPanel'
import { GroupSettingsMembers } from './GroupSettingsMembers'

export interface GroupChatInfo {
  groupId?: string
  avatar?: string
  goalId?: string | null
  memberIds?: readonly string[] | null
  /** Save a freshly uploaded avatar path on the group record */
  onSetAvatar?: (rel: string) => void
  onAddMember?: (agentId: AgentProfileId) => void
  onRemoveMember?: (agentId: AgentProfileId) => void
  onDeleteGroup?: () => void
  onToggleExplorer?: (goalId?: string) => void
  onOpenTopology?: (goalId: string) => void
  onOpenQuestionBank?: (goalId: string) => void
  onOpenGlossary?: (goalId: string) => void
  onToast?: (msg: string) => void
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsDataURL(file)
  })
}

export function GroupSettingsDrawer({
  open,
  onClose,
  agents,
  groupName,
  onRenameGroup,
  groupInfo,
}: {
  open: boolean
  onClose: () => void
  agents: GroupChatAgent[]
  groupName?: string
  onRenameGroup?: (name: string) => void
  groupInfo?: GroupChatInfo
}) {
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [uploading, setUploading] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const hasGoal = Boolean(groupInfo?.goalId)
  const canUpload = Boolean(groupInfo?.groupId && groupInfo?.onSetAvatar)
  const canDelete = Boolean(groupInfo?.onDeleteGroup)

  useEffect(() => {
    if (!open || confirmDelete) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditingName(false)
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, confirmDelete])

  const requestClose = () => {
    setEditingName(false)
    setConfirmDelete(false)
    onClose()
  }

  const memberSet = groupInfo?.memberIds != null ? new Set(groupInfo.memberIds) : null
  const memberAgents = memberSet ? agents.filter((agent) => memberSet.has(agent.id)) : agents
  const displayName = groupName?.trim() || t('Group')

  const startEditName = () => {
    if (!onRenameGroup) return
    setNameDraft(groupName?.trim() || displayName)
    setEditingName(true)
  }
  const commitName = () => {
    setEditingName(false)
    const next = nameDraft.trim()
    if (!next || next === displayName) return
    onRenameGroup?.(next)
  }

  const handleAvatarFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0]
    const groupId = groupInfo?.groupId
    if (!file || !groupId || !groupInfo?.onSetAvatar) return
    if (!file.type.startsWith('image/')) {
      groupInfo.onToast?.(t('Please choose an image file'))
      e.target.value = ''
      return
    }
    setUploading(true)
    try {
      const dataUrl = await readFileAsDataUrl(file)
      const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() || 'png'
      const rel = `groups/${groupId}/avatar-${Date.now()}.${ext}`
      if (!(await writeUserImage(rel, dataUrl))) {
        groupInfo.onToast?.(t('Failed to save avatar; try again'))
        return
      }
      const prev = groupInfo.avatar
      groupInfo.onSetAvatar(rel)
      if (prev && prev !== rel && prev.startsWith(`groups/${groupId}/`)) void removeUserPath(prev)
      groupInfo.onToast?.(t('Avatar updated'))
    } catch {
      groupInfo.onToast?.(t('Failed to process avatar; try again'))
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  return (
    <div
      data-group-settings-drawer
      data-state={open ? 'open' : 'closed'}
      aria-hidden={!open}
      className={
        'absolute inset-0 z-30 overflow-hidden ' + (open ? 'pointer-events-auto' : 'pointer-events-none')
      }
    >
      <button
        type="button"
        data-group-settings-backdrop
        tabIndex={open ? 0 : -1}
        aria-label={t('Close group settings')}
        onClick={requestClose}
        className={
          'absolute inset-0 cursor-default bg-black/10 transition-opacity duration-300 ease-out ' +
          (open ? 'opacity-100' : 'opacity-0')
        }
      />
      <aside
        data-group-settings-panel
        role={open ? 'dialog' : undefined}
        aria-modal={open ? true : undefined}
        aria-label={t('Group settings')}
        className={
          'absolute bottom-0 right-0 top-0 flex w-[min(340px,calc(100vw-1rem))] max-w-[88%] flex-col border-l border-line/70 bg-card transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ' +
          (open ? 'translate-x-0' : 'translate-x-full')
        }
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line/60 px-4 py-3">
          <h2 className="text-[13px] font-semibold tracking-wide text-ink">{t('Group settings')}</h2>
          <button
            type="button"
            tabIndex={open ? 0 : -1}
            onClick={requestClose}
            aria-label={t('Close group settings')}
            title={t('Close group settings')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-soft transition hover:bg-line/40 hover:text-ink"
          >
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <div className="flex flex-col items-center gap-2.5 pb-4">
            <button
              type="button"
              data-group-settings-avatar
              disabled={!canUpload || uploading}
              onClick={() => fileRef.current?.click()}
              title={canUpload ? t('Click to change group avatar') : undefined}
              className={
                'group relative flex h-[68px] w-[68px] shrink-0 items-center justify-center overflow-hidden rounded-2xl ' +
                (canUpload ? 'cursor-pointer' : 'cursor-default') +
                (uploading ? ' opacity-75' : '')
              }
            >
              <GroupAvatarStack
                agents={memberAgents.length ? memberAgents : agents}
                size={68}
                avatar={groupInfo?.avatar}
              />
              {canUpload ? (
                <span
                  className={
                    'pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 rounded-2xl bg-black/45 text-[9px] font-medium text-white transition group-hover:opacity-100 group-focus-visible:opacity-100 ' +
                    (uploading ? 'opacity-100' : 'opacity-0')
                  }
                >
                  <Camera size={15} />
                  <span>{uploading ? t('Uploading…') : t('Change avatar')}</span>
                </span>
              ) : null}
            </button>
            <input
              ref={fileRef}
              data-group-settings-avatar-input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleAvatarFile(e)}
            />

            <div className="flex max-w-full items-center justify-center gap-1">
              {editingName ? (
                <input
                  data-group-settings-name-input
                  autoFocus
                  value={nameDraft}
                  maxLength={40}
                  aria-label={t('Group chat name')}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={commitName}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitName()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setEditingName(false)
                    }
                  }}
                  className="w-[190px] max-w-full rounded-md border border-seal/40 bg-card px-2 py-0.5 text-center text-[14px] font-semibold text-ink outline-none"
                />
              ) : (
                <>
                  <div
                    data-group-settings-name
                    className="min-w-0 truncate text-center text-[15px] font-semibold text-ink"
                  >
                    {displayName}
                  </div>
                  {onRenameGroup ? (
                    <button
                      type="button"
                      data-group-settings-name-edit
                      aria-label={t('Edit group name')}
                      title={t('Edit group name')}
                      onClick={startEditName}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/45 hover:text-ink"
                    >
                      <EditGlyph size={13} />
                    </button>
                  ) : null}
                </>
              )}
            </div>
          </div>

          <GroupSettingsMembers
            agents={agents}
            memberIds={groupInfo?.memberIds}
            hasGoal={hasGoal}
            onAddMember={groupInfo?.onAddMember}
            onRemoveMember={groupInfo?.onRemoveMember}
          />
        </div>

        {canDelete ? (
          <div className="shrink-0 border-t border-line/60 px-4 py-3">
            <button
              type="button"
              data-group-settings-delete
              onClick={() => setConfirmDelete(true)}
              className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/8 text-[12.5px] font-medium text-rose-600 transition hover:bg-rose-500/15 active:scale-[0.98] dark:text-rose-300"
            >
              <Trash2 size={14} />
              <span>{t('Delete group chat')}</span>
            </button>
          </div>
        ) : null}
      </aside>

      {confirmDelete ? (
        <ConfirmDialog
          z="z-[90]"
          title={hasGoal ? t('Delete group chat and goal') : t('Delete group chat')}
          message={
            hasGoal
              ? t(
                  'Delete "{0}" and its bound learning goal?\nThis permanently removes the group chat, the learning goal and its contents.',
                  displayName,
                )
              : t('Delete "{0}"?\nMessages and group settings will be removed permanently.', displayName)
          }
          confirmLabel={t('Delete')}
          onConfirm={() => {
            setConfirmDelete(false)
            requestClose()
            groupInfo?.onDeleteGroup?.()
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}
    </div>
  )
}
