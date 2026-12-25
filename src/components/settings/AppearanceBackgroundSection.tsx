/**
 * Settings → Appearance: global image background and slideshow section.
 *
 * Presentational component split out of AppearancePanel: owns background toggle, play
 * mode, opacity/blur, fill strategy, slideshow parameters, image-group management and
 * wallpaper gallery display; upload/group/URL state and callbacks are held by the
 * AppearancePanel facade and passed in per item.
 */

import {
  type ChangeEvent,
  type CSSProperties,
  type RefObject,
} from 'react'
import {
  Check,
  Eye,
  Image as ImageIcon,
  Layers,
  Link as LinkIcon,
  Play,
  Plus,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  PRESET_WALLPAPERS,
  presetRef,
  type BackgroundFit,
  type BackgroundGroup,
  type CustomBackgroundConfig,
} from '../../lib/customBackground'
import { t } from '../../i18n'
import Switch from '../Switch'

const INTERVAL_OPTIONS = [
  { label: '15 seconds', value: 15 },
  { label: '30 seconds', value: 30 },
  { label: '1 minute', value: 60 },
  { label: '5 minutes', value: 300 },
  { label: '15 minutes', value: 900 },
  { label: '30 minutes', value: 1800 },
  { label: '1 hour', value: 3600 },
]

const FIT_OPTIONS: Array<{ key: BackgroundFit; label: string }> = [
  { key: 'cover', label: 'Cover (crop)' },
  { key: 'contain', label: 'Contain' },
  { key: 'center', label: 'Center' },
  { key: 'repeat', label: 'Tile' },
]

interface Props {
  /** Whether the current sub tab is highlighted (computed by the facade from highlightSubTab) */
  highlighted: boolean
  /** Key for the highlight animation (computed by the facade from highlightSubTab) */
  highlightKey: string
  customBg: CustomBackgroundConfig
  /** Currently active image group (resolved by the facade from activeGroupId, with fallback) */
  activeGroup: BackgroundGroup
  /** Resolve configured URLs into drawable srcs, then lay the background (resolution logic in the facade's useBackgroundSrcs) */
  bgStyle: (url: string) => CSSProperties
  updateCustomBg: (patch: Partial<CustomBackgroundConfig>) => void
  /** Hidden file input's ref: the input itself renders in this component; the upload action is triggered by the facade */
  fileInputRef: RefObject<HTMLInputElement | null>
  onFileChange: (e: ChangeEvent<HTMLInputElement>) => void
  isCreatingGroup: boolean
  onCreatingGroupChange: (v: boolean) => void
  newGroupName: string
  onNewGroupNameChange: (v: string) => void
  onCreateGroup: () => void
  onDeleteGroup: (groupId: string) => void
  onAddImage: (groupId: string, img: { name: string; url: string; isPreset?: boolean }) => void
  onRemoveImage: (groupId: string, imageId: string) => void
  /** Click 'upload local image': the facade records the target group and triggers the hidden input */
  onUploadClick: () => void
  isAddingUrl: boolean
  onAddingUrlChange: (v: boolean) => void
  imageUrlInput: string
  onImageUrlInputChange: (v: string) => void
  onAddUrlSubmit: () => void
  onToast: (msg: string) => void
}

export function AppearanceBackgroundSection({
  highlighted,
  highlightKey,
  customBg,
  activeGroup,
  bgStyle,
  updateCustomBg,
  fileInputRef,
  onFileChange,
  isCreatingGroup,
  onCreatingGroupChange,
  newGroupName,
  onNewGroupNameChange,
  onCreateGroup,
  onDeleteGroup,
  onAddImage,
  onRemoveImage,
  onUploadClick,
  isAddingUrl,
  onAddingUrlChange,
  imageUrlInput,
  onImageUrlInputChange,
  onAddUrlSubmit,
  onToast,
}: Props) {
  return (
    <section id="settings-section-background" className="flex flex-col gap-4 rounded-xl border border-line bg-card/60 p-4 scroll-mt-4">
      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onFileChange}
      />

      {/* Toggle header */}
      <div className="flex items-start justify-between gap-4">
        <div className="flex gap-2.5">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-seal">
            <ImageIcon size={15} />
          </div>
          <div>
            <div
              key={highlightKey}
              className={`flex items-center gap-2 ${
                highlighted ? 'moji-setting-highlight' : ''
              }`}
            >
              <span className="text-[13px] font-medium text-ink-strong">{t('Global image background')}</span>
              {customBg.enabled && (
                <span className="rounded-full bg-seal/10 px-2 py-0.5 text-[10px] font-medium text-seal-deep">
                  {customBg.mode === 'slideshow' ? t('Slideshow mode') : t('Single wallpaper')}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="shrink-0 pt-0.5">
          <Switch
            on={customBg.enabled}
            onChange={(enabled) => {
              updateCustomBg({ enabled })
              onToast(enabled ? t('Global image background enabled') : t('Global image background disabled'))
            }}
            label=""
          />
        </div>
      </div>

      {customBg.enabled && (
        <div className="flex flex-col gap-4 border-t border-line/60 pt-3">
          {/* 1. Play mode selector (single wallpaper vs image-group slideshow) */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[12px] font-medium text-ink-strong">
              <span>{t('Background display mode')}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => updateCustomBg({ mode: 'single' })}
                className={`flex items-center justify-center gap-2 rounded-lg border py-2 text-[12px] font-medium transition ${
                  customBg.mode === 'single'
                    ? 'border-seal bg-seal/10 text-seal-deep shadow-xs ring-1 ring-seal/20'
                    : 'border-line bg-card text-ink-soft hover:border-line-strong hover:text-ink'
                }`}
              >
                <Eye size={13} />
                <span>{t('Single fixed wallpaper')}</span>
              </button>
              <button
                type="button"
                onClick={() => updateCustomBg({ mode: 'slideshow' })}
                className={`flex items-center justify-center gap-2 rounded-lg border py-2 text-[12px] font-medium transition ${
                  customBg.mode === 'slideshow'
                    ? 'border-seal bg-seal/10 text-seal-deep shadow-xs ring-1 ring-seal/20'
                    : 'border-line bg-card text-ink-soft hover:border-line-strong hover:text-ink'
                }`}
              >
                <Play size={13} />
                <span>{t('Slideshow playback')}</span>
              </button>
            </div>
          </div>

          {/* 2. UI opacity and blur controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg border border-line/50 bg-paper/30 p-3">
            {/* UI opacity */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="text-ink-soft">{t('UI opacity')}</span>
                <span className="font-mono text-[11px] font-medium text-seal">{customBg.uiOpacity ?? 70}%</span>
              </div>
              <input
                type="range"
                min={30}
                max={95}
                step={1}
                value={customBg.uiOpacity ?? 70}
                onChange={(e) => updateCustomBg({ uiOpacity: Number(e.target.value) })}
                className="h-1.5 w-full cursor-pointer accent-seal"
              />
            </div>

            {/* Background blur */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="text-ink-soft">{t('Background blur')}</span>
                <span className="font-mono text-[11px] font-medium text-seal">{customBg.blur ?? 0}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                step={1}
                value={customBg.blur ?? 0}
                onChange={(e) => updateCustomBg({ blur: Number(e.target.value) })}
                className="h-1.5 w-full cursor-pointer accent-seal"
              />
            </div>
          </div>

          {/* 3. Fit strategy */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-ink-soft">{t('Fit strategy')}</span>
            <div className="grid grid-cols-4 gap-1.5">
              {FIT_OPTIONS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => updateCustomBg({ fit: f.key })}
                  className={`rounded-md border py-1.5 text-center text-[11px] transition ${
                    (customBg.fit || 'cover') === f.key
                      ? 'border-seal/60 bg-seal/10 font-medium text-seal-deep ring-1 ring-seal/20'
                      : 'border-line bg-card text-ink-soft hover:border-line-strong hover:text-ink'
                  }`}
                >
                  {t(f.label)}
                </button>
              ))}
            </div>
          </div>

          {/* 4. Slideshow-specific settings (interval + order) */}
          {customBg.mode === 'slideshow' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-seal/20 bg-seal/[0.03] p-2.5">
              <div className="flex items-center gap-2">
                <span className="text-[11.5px] text-ink-soft">{t('Interval')}</span>
                <select
                  value={customBg.slideshowInterval || 60}
                  onChange={(e) => updateCustomBg({ slideshowInterval: Number(e.target.value) })}
                  className="rounded-md border border-line bg-card px-2 py-1 text-[11.5px] text-ink outline-none focus:border-seal"
                >
                  {INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.label)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11.5px] text-ink-soft">{t('Playback order')}</span>
                <div className="flex rounded-md border border-line bg-card p-0.5">
                  <button
                    type="button"
                    onClick={() => updateCustomBg({ slideshowOrder: 'sequence' })}
                    className={`flex items-center gap-1 rounded px-2 py-0.5 text-[11px] ${
                      customBg.slideshowOrder !== 'random'
                        ? 'bg-seal text-white font-medium shadow-xs'
                        : 'text-ink-soft hover:text-ink'
                    }`}
                  >
                    <span>{t('Sequential')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateCustomBg({ slideshowOrder: 'random' })}
                    className={`flex items-center gap-1 rounded px-2 py-0.5 text-[11px] ${
                      customBg.slideshowOrder === 'random'
                        ? 'bg-seal text-white font-medium shadow-xs'
                        : 'text-ink-soft hover:text-ink'
                    }`}
                  >
                    <Shuffle size={10} />
                    <span>{t('Random')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 5. Group management and wallpaper gallery */}
          <div className="flex flex-col gap-3 rounded-xl border border-line/70 bg-card/40 p-3">
            {/* Group tab strip */}
            <div className="flex items-center justify-between border-b border-line/50 pb-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                <Layers size={13} className="shrink-0 text-seal mr-1" />
                {Array.from(new Map(customBg.groups.map((g) => [g.id, g])).values()).map((group) => {
                  const isGroupActive = group.id === activeGroup.id
                  return (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => updateCustomBg({ activeGroupId: group.id })}
                      className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] transition shrink-0 ${
                        isGroupActive
                          ? 'bg-seal text-white font-medium shadow-xs'
                          : 'bg-card border border-line text-ink-soft hover:text-ink hover:border-line-strong'
                      }`}
                    >
                      <span>{t(group.name)}</span>
                      <span className="text-[10px] opacity-75">({group.images.length})</span>
                    </button>
                  )
                })}
                {!isCreatingGroup ? (
                  <button
                    type="button"
                    onClick={() => onCreatingGroupChange(true)}
                    title={t('New image group')}
                    className="flex items-center gap-1 rounded-lg border border-dashed border-line px-2 py-1 text-[11px] text-ink-soft transition hover:border-seal hover:text-seal"
                  >
                    <Plus size={11} />
                    <span>{t('New image group')}</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      autoFocus
                      value={newGroupName}
                      onChange={(e) => onNewGroupNameChange(e.target.value)}
                      placeholder={t('Group name')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') onCreateGroup()
                        if (e.key === 'Escape') onCreatingGroupChange(false)
                      }}
                      className="w-24 rounded border border-seal bg-card px-1.5 py-0.5 text-[11px] text-ink outline-none"
                    />
                    <button
                      type="button"
                      onClick={onCreateGroup}
                      className="rounded bg-seal px-1.5 py-0.5 text-[10.5px] text-white"
                    >
                      {t('OK')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onCreatingGroupChange(false)}
                      className="rounded border border-line px-1.5 py-0.5 text-[10.5px] text-ink-soft"
                    >
                      {t('Cancel')}
                    </button>
                  </div>
                )}
              </div>

              {/* Current group actions (delete) */}
              {customBg.groups.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDeleteGroup(activeGroup.id)}
                  title={t('Delete current group')}
                  className="flex items-center gap-1 text-[11px] text-ink-faint transition hover:text-seal-deep"
                >
                  <Trash2 size={11} />
                  <span>{t('Delete group')}</span>
                </button>
              )}
            </div>

            {/* Image grid of the current group */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
              {Array.from(new Map(activeGroup.images.map((img) => [img.id, img])).values()).map((img) => {
                const isCurrentSingle = customBg.singleImageUrl === img.url
                return (
                  <div
                    key={img.id}
                    className={`group relative flex flex-col overflow-hidden rounded-xl border bg-card p-1 transition ${
                      isCurrentSingle && customBg.mode === 'single'
                        ? 'border-seal ring-2 ring-seal/30'
                        : 'border-line hover:border-line-strong hover:shadow-xs'
                    }`}
                  >
                    {/* Image thumbnail preview */}
                    <div
                      onClick={() => {
                        updateCustomBg({ singleImageUrl: img.url })
                        onToast(t('Set as current wallpaper: {0}', t(img.name)))
                      }}
                      className="relative h-20 w-full cursor-pointer overflow-hidden rounded-lg bg-cover bg-center shadow-inner transition group-hover:scale-[1.02]"
                      style={bgStyle(img.url)}
                    >
                      {isCurrentSingle && customBg.mode === 'single' && (
                        <div className="absolute top-1 left-1 flex h-4 w-4 items-center justify-center rounded-full bg-seal text-white shadow-xs">
                          <Check size={9} className="stroke-[3]" />
                        </div>
                      )}
                    </div>

                    {/* Image name and remove button */}
                    <div className="mt-1 flex items-center justify-between px-1">
                      <span className="truncate text-[11px] font-medium text-ink" title={t(img.name)}>
                        {t(img.name)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveImage(activeGroup.id, img.id)}
                        title={t('Remove from group')}
                        className="opacity-0 transition-opacity group-hover:opacity-100 text-ink-faint hover:text-seal-deep"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                )
              })}

              {/* Add-image action card */}
              <div className="flex flex-col justify-center gap-1.5 rounded-xl border border-dashed border-line bg-card/40 p-2 text-center">
                <button
                  type="button"
                  onClick={onUploadClick}
                  className="flex flex-col items-center justify-center rounded-lg p-2 text-ink-soft transition hover:bg-card hover:text-seal"
                >
                  <Upload size={15} />
                  <span className="mt-1 text-[11px] font-medium">{t('Upload local image')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onAddingUrlChange(true)}
                  className="flex items-center justify-center gap-1 border-t border-line/40 pt-1 text-[10.5px] text-ink-faint hover:text-ink"
                >
                  <LinkIcon size={10} />
                  <span>{t('Add image URL')}</span>
                </button>
              </div>
            </div>

            {/* Popover for entering a web image URL */}
            {isAddingUrl && (
              <div className="flex items-center gap-1.5 rounded-lg border border-line bg-card p-2">
                <input
                  type="text"
                  autoFocus
                  placeholder={t('Enter image URL (http/https)...')}
                  value={imageUrlInput}
                  onChange={(e) => onImageUrlInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onAddUrlSubmit()
                    if (e.key === 'Escape') onAddingUrlChange(false)
                  }}
                  className="flex-1 rounded border border-line bg-paper/60 px-2 py-1 text-[11.5px] text-ink outline-none focus:border-seal"
                />
                <button
                  type="button"
                  onClick={onAddUrlSubmit}
                  className="rounded bg-seal px-2.5 py-1 text-[11px] font-medium text-white shadow-xs"
                >
                  {t('Add')}
                </button>
                <button
                  type="button"
                  onClick={() => onAddingUrlChange(false)}
                  className="rounded border border-line px-2 py-1 text-[11px] text-ink-soft"
                >
                  {t('Cancel')}
                </button>
              </div>
            )}

            {/* Quick-add preset wallpapers to the group */}
            <div className="mt-1 border-t border-line/40 pt-2">
              <div className="flex items-center justify-between text-[11px] text-ink-faint mb-1.5">
                <div className="flex items-center gap-1">
                  <Sparkles size={11} className="text-seal/80" />
                  <span>{t('Built-in offline elegant wallpapers (one-click add)')}</span>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                {PRESET_WALLPAPERS.map((preset) => {
                  /*
                   * Built-in wallpapers are stored in the config as a `preset:<id>` reference (see
                   * lib/customBackground): the copy in the group and the one on this card are the same
                   * image, so comparison matches the reference, not that SVG blob.
                   */
                  const ref = presetRef(preset.id)
                  const alreadyInGroup = activeGroup.images.some((img) => img.url === ref)
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        if (alreadyInGroup) {
                          updateCustomBg({ singleImageUrl: ref })
                          onToast(t('Set as current wallpaper: {0}', t(preset.name)))
                        } else {
                          // Pass the id, not the url: the body data URL is used as an image only in this file and does not enter the config
                          onAddImage(activeGroup.id, {
                            name: preset.name,
                            url: preset.id,
                            isPreset: true,
                          })
                        }
                      }}
                      title={alreadyInGroup ? t('Already in group; click to set as wallpaper') : t('Click to add to current group')}
                      className={`group relative flex flex-col items-center overflow-hidden rounded-lg border p-1 text-center transition ${
                        alreadyInGroup
                          ? 'border-seal/40 bg-seal/[0.04]'
                          : 'border-line bg-card hover:border-seal hover:shadow-xs'
                      }`}
                    >
                      <div
                        className="h-9 w-full rounded bg-cover bg-center shadow-inner"
                        style={{ backgroundImage: `url("${preset.url}")` }}
                      />
                      <span className="mt-1 truncate w-full text-[10px] text-ink-soft group-hover:text-ink">
                        {t(preset.name)}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
