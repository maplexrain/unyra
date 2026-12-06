/**
 * 大纲卡的卡面：一行行目标项（内联改名 / 删除 / 菱形接口点）+ 手动加一条。
 *
 * 两条硬规矩（都在几何上，改了会错位）：
 * - 容器**不带左右内边距**：行自己带，圆点才能贴到卡片右边框上；
 * - 容器**不能 overflow-hidden**：菱形要伸出卡片右边框半颗，裁了连点击都收不到。
 *
 * 行高由 SLOT_ROW 钉死（连线的大纲那一端按它对准这一行）。
 */

import type { Dispatch, RefObject, SetStateAction } from 'react'
import { Pencil, X } from 'lucide-react'
import { t } from '../../../../i18n'
import { SLOT_ROW, type CardView, type OutlineSlotView } from '../structureView'
import type { MenuState } from '../canvasTypes'
import type { SlotEditState } from './types'

export interface OutlineBodyProps {
  card: CardView
  slots: OutlineSlotView[]
  editingSlot: SlotEditState | null
  setEditingSlot: Dispatch<SetStateAction<SlotEditState | null>>
  /** Escape 退出的那一拍先翻 true，onBlur 看到就不提交 */
  cancelledEditRef: RefObject<boolean>
  commitEditingSlot: (targetSlot: { uuid: string; slotKey: string; originalTitle: string }, newText: string) => void
  addingSlotUuid: string | null
  setAddingSlotUuid: Dispatch<SetStateAction<string | null>>
  addingSlotText: string
  setAddingSlotText: Dispatch<SetStateAction<string>>
  /** 同上：Escape 取消新建目标项 */
  cancelledAddRef: RefObject<boolean>
  commitAddingSlot: (outlineUuid: string, text: string) => void
  /** 指针停在某个目标项上：对应的那条子文档连线发光 */
  setHoverSlot: Dispatch<SetStateAction<{ parentId: string; key: string } | null>>
  setMenu: Dispatch<SetStateAction<MenuState | null>>
  onRenameOutlineEntry?: (outlineUuid: string, slotKey: string, nextTitle: string) => void
  onDeleteOutlineEntry?: (outlineUuid: string, slotKey: string) => void
  onGenerateOutline?: (docUuid: string) => void
}

export function OutlineBody({
  card,
  slots,
  editingSlot,
  setEditingSlot,
  cancelledEditRef,
  commitEditingSlot,
  addingSlotUuid,
  setAddingSlotUuid,
  addingSlotText,
  setAddingSlotText,
  cancelledAddRef,
  commitAddingSlot,
  setHoverSlot,
  setMenu,
  onRenameOutlineEntry,
  onDeleteOutlineEntry,
  onGenerateOutline,
}: OutlineBodyProps) {
  const adding = addingSlotUuid === card.uuid

  /** 新建 / 改名都走这一条：先把另一头的编辑态收掉 */
  const beginEdit = (next: SlotEditState) => {
    setEditingSlot(next)
    setAddingSlotUuid(null)
    setMenu(null)
  }

  return (
    <>
      {slots.length > 0 ? (
        <div className="flex flex-col pb-2">
          {slots.map((slot) => {
            const isEditingThisSlot = editingSlot?.uuid === card.uuid && editingSlot?.slotKey === slot.key
            return (
              <div
                key={slot.key}
                data-slot-key={slot.key}
                data-slot-parent={card.uuid}
                title={
                  isEditingThisSlot
                    ? undefined
                    : slot.childId
                      ? `${slot.title} · ${t('跳到这个子文档')}`
                      : `${slot.title} · ${t('生成一份空文档')}`
                }
                onPointerEnter={() => !isEditingThisSlot && setHoverSlot({ parentId: card.uuid, key: slot.key })}
                onPointerLeave={() => setHoverSlot(null)}
                className={`topo-slot group/slot ${slot.childId ? 'is-claimed' : ''} ${
                  isEditingThisSlot ? 'is-editing' : ''
                }`}
                style={{ height: SLOT_ROW }}
              >
                <span className="topo-slot-bullet" />
                {isEditingThisSlot ? (
                  <div
                    className="flex min-w-0 flex-1 items-center"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="text"
                      autoFocus
                      value={editingSlot.text}
                      onChange={(e) =>
                        setEditingSlot({ ...editingSlot, text: e.target.value.replace(/[\r\n]/g, '') })
                      }
                      onFocus={(e) => e.target.select()}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        e.stopPropagation()
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          commitEditingSlot(
                            { uuid: card.uuid, slotKey: slot.key, originalTitle: slot.title },
                            editingSlot.text,
                          )
                        } else if (e.key === 'Escape') {
                          e.preventDefault()
                          cancelledEditRef.current = true
                          setEditingSlot(null)
                        }
                      }}
                      onBlur={() => {
                        if (cancelledEditRef.current) {
                          cancelledEditRef.current = false
                          return
                        }
                        commitEditingSlot(
                          { uuid: card.uuid, slotKey: slot.key, originalTitle: slot.title },
                          editingSlot.text,
                        )
                      }}
                      className="topo-input"
                    />
                  </div>
                ) : (
                  <span
                    title={slot.title}
                    className="topo-slot-text truncate"
                    onDoubleClick={(e) => {
                      if (onRenameOutlineEntry) {
                        e.stopPropagation()
                        beginEdit({ uuid: card.uuid, slotKey: slot.key, text: slot.title })
                      }
                    }}
                  >
                    {slot.title}
                  </span>
                )}
                {onRenameOutlineEntry && !isEditingThisSlot && (
                  <button
                    type="button"
                    data-rename-slot={slot.key}
                    data-rename-slot-parent={card.uuid}
                    title={t('重命名目标项「{0}」', slot.title)}
                    className="topo-slot-act z-10"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      beginEdit({ uuid: card.uuid, slotKey: slot.key, text: slot.title })
                    }}
                  >
                    <Pencil size={11} strokeWidth={2.2} />
                  </button>
                )}
                {onDeleteOutlineEntry && !isEditingThisSlot && (
                  <button
                    type="button"
                    data-delete-slot={slot.key}
                    data-delete-slot-parent={card.uuid}
                    title={t('删除目标项「{0}」', slot.title)}
                    className="topo-slot-act is-danger z-10"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      onDeleteOutlineEntry(card.uuid, slot.key)
                    }}
                  >
                    <X size={11} strokeWidth={2.2} />
                  </button>
                )}
                {/*
                  接口点：**菱形**——圆形留给普通连线把手，一眼分得清「这是在认领某个接口」。
                  认领了 = 实心，空着 = 空心。圆心压在 1px 边框的中线上（right: -0.5px 再平移半颗）。
                */}
                <span
                  data-slot-dot={slot.key}
                  data-slot-dot-parent={card.uuid}
                  title={
                    slot.childId
                      ? t('已经挂上：拖出去可以换一份')
                      : t('从接口拖出去挂一份文档或子大纲（会认领这条目标项）')
                  }
                  className={`topo-slot-dot ${slot.childId ? 'is-claimed' : ''}`}
                />
              </div>
            )
          })}
          {/* 手动加一条目标项：这是大纲内容，走大纲节点的 editContent */}
          {adding ? (
            <div
              className="flex items-center gap-1.5 pr-3 pl-2"
              style={{ height: SLOT_ROW }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <span className="text-[11px] text-seal">＋</span>
              <input
                type="text"
                autoFocus
                placeholder={t('新目标项标题...')}
                value={addingSlotText}
                onChange={(e) => setAddingSlotText(e.target.value.replace(/[\r\n]/g, ''))}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitAddingSlot(card.uuid, addingSlotText)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    cancelledAddRef.current = true
                    setAddingSlotUuid(null)
                    setAddingSlotText('')
                  }
                }}
                onBlur={() => {
                  if (cancelledAddRef.current) {
                    cancelledAddRef.current = false
                    return
                  }
                  commitAddingSlot(card.uuid, addingSlotText)
                }}
                className="topo-input"
              />
            </div>
          ) : (
            <button
              type="button"
              data-add-slot={card.uuid}
              title={t('给这份大纲加一条目标项')}
              className="flex w-full cursor-pointer items-center gap-1.5 pr-3 pl-2 text-left text-[11px] text-ink-faint transition-colors hover:bg-seal/[0.07] hover:text-seal"
              style={{ height: SLOT_ROW }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                setAddingSlotUuid(card.uuid)
                setAddingSlotText('')
                setEditingSlot(null)
                setMenu(null)
              }}
            >
              ＋ {t('添加目标项')}
            </button>
          )}
        </div>
      ) : (
        /*
          空大纲卡的「生成总览」与手动添加目标项：
          支持 Agent 自动规划，亦支持用户手动创建第一项目标。
        */
        <div className="flex flex-col gap-1 px-3 pb-2">
          <div className="flex h-6 items-center justify-between gap-2">
            <span title={card.subtitle} className="min-w-0 flex-1 truncate text-[11px] text-ink-soft">
              {card.subtitle}
            </span>
            <button
              type="button"
              title={
                card.free
                  ? t('读它认领的目标项与上级上下文，规划这一层怎么拆')
                  : t('读宿主文档，把「先要学会什么」铺成目标项')
              }
              className="topo-btn shrink-0"
              onClick={() => {
                if (card.uuid) onGenerateOutline?.(card.uuid)
              }}
            >
              {t('生成总览')}
            </button>
          </div>
          {adding ? (
            <div
              className="flex items-center gap-1.5"
              style={{ height: SLOT_ROW }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <span className="text-[11px] text-seal">＋</span>
              <input
                type="text"
                autoFocus
                placeholder={t('新目标项标题...')}
                value={addingSlotText}
                onChange={(e) => setAddingSlotText(e.target.value.replace(/[\r\n]/g, ''))}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitAddingSlot(card.uuid, addingSlotText)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    cancelledAddRef.current = true
                    setAddingSlotUuid(null)
                    setAddingSlotText('')
                  }
                }}
                onBlur={() => {
                  if (cancelledAddRef.current) {
                    cancelledAddRef.current = false
                    return
                  }
                  commitAddingSlot(card.uuid, addingSlotText)
                }}
                className="topo-input"
              />
            </div>
          ) : (
            <button
              type="button"
              data-add-slot={card.uuid}
              title={t('给这份大纲加一条目标项')}
              className="flex w-full cursor-pointer items-center gap-1.5 text-left text-[11px] text-ink-faint transition-colors hover:bg-seal/[0.07] hover:text-seal"
              style={{ height: SLOT_ROW }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                setAddingSlotUuid(card.uuid)
                setAddingSlotText('')
                setEditingSlot(null)
                setMenu(null)
              }}
            >
              ＋ {t('添加目标项')}
            </button>
          )}
        </div>
      )}
    </>
  )
}
