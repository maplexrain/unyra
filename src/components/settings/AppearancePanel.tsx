/**
 * Settings → Appearance: theme colors, interface language and teaching mode.
 *
 * Facade component: keeps the existing export (AppearancePanel), holds all state,
 * debounced drafts and callbacks centrally (sections unmount and remount when switching
 * second-level tabs; state stays in the facade so it survives tabs); each form
 * section's JSX is split into the AppearanceXxxSection.tsx presentational components in
 * this directory, props passed per item.
 */

import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from 'react'
import { Palette } from 'lucide-react'
import {
  CARD_STACK_DEPTH_DEFAULT,
  CARD_STACK_FEEL_DEFAULT,
  CARD_STACK_MOTION_DEFAULT,
  type Appearance,
  type CardStackFeel,
  type CardStackMotion,
} from '../../lib/appearance'
import {
  DEFAULT_CUSTOM_BACKGROUND,
  PRESET_GROUPS,
  presetRef,
  type BackgroundGroup,
  type BackgroundImageItem,
  type CustomBackgroundConfig,
} from '../../lib/customBackground'
import { saveBackgroundImage } from '../../user/background'
import { useBackgroundSrcs } from '../background/useBackgroundSrc'
import { t, useLocale } from '../../i18n'
import { pane } from '../Pane'
import { AppearanceThemeSection } from './AppearanceThemeSection'
import { AppearanceBackgroundSection } from './AppearanceBackgroundSection'
import { AppearanceCardsSection } from './AppearanceCardsSection'
import { AppearanceTypographySection } from './AppearanceTypographySection'
import { AppearanceLocaleSection } from './AppearanceLocaleSection'

interface Props {
  appearance: Appearance
  onChange: (patch: Partial<Appearance>) => void
  onToast: (msg: string) => void
  activeSubTab?: string
  highlightSubTab?: { key: string; nonce: number } | null
  onSubTabChange?: (sub: string) => void
}

export function AppearancePanel({
  appearance,
  onChange,
  onToast,
  activeSubTab,
  highlightSubTab,
  onSubTabChange: _onSubTabChange,
}: Props) {
  const locale = useLocale()
  const customBg = appearance.customBg ?? DEFAULT_CUSTOM_BACKGROUND
  const containerRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploadTargetGroupId, setUploadTargetGroupId] = useState<string | null>(null)
  const [isCreatingGroup, setIsCreatingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [isAddingUrl, setIsAddingUrl] = useState(false)
  const [imageUrlInput, setImageUrlInput] = useState('')
  const [systemFonts, setSystemFonts] = useState<string[]>([])
  const [scanningFonts, setScanningFonts] = useState(false)
  const [customFontInput, setCustomFontInput] = useState(appearance.fontFamily || '')

  // Local palette draft and debounce: avoid high-frequency global repaint and storage during color drag that causes severe lag
  const [strokeColorDraft, setStrokeColorDraft] = useState(appearance.textStrokeColor || '#1f1b17')
  const [prevStrokeColor, setPrevStrokeColor] = useState(appearance.textStrokeColor)
  if (appearance.textStrokeColor !== prevStrokeColor) {
    setPrevStrokeColor(appearance.textStrokeColor)
    setStrokeColorDraft(appearance.textStrokeColor || '#1f1b17')
  }
  const strokeTimerRef = useRef<number | null>(null)

  // Stroke thickness local draft and debounce (0.0 - 1.0)
  const [strokeWidthDraft, setStrokeWidthDraft] = useState<number>(appearance.textStrokeWidth ?? 1.0)
  const [prevStrokeWidth, setPrevStrokeWidth] = useState(appearance.textStrokeWidth)
  if (appearance.textStrokeWidth !== prevStrokeWidth) {
    setPrevStrokeWidth(appearance.textStrokeWidth)
    setStrokeWidthDraft(appearance.textStrokeWidth ?? 1.0)
  }
  const strokeWidthTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (strokeTimerRef.current) {
        window.clearTimeout(strokeTimerRef.current)
      }
      if (strokeWidthTimerRef.current) {
        window.clearTimeout(strokeWidthTimerRef.current)
      }
    }
  }, [])

  const isHighlighted = (sub: string) => highlightSubTab?.key === sub
  const getHighlightKey = (sub: string) =>
    highlightSubTab?.key === sub ? `${sub}-${highlightSubTab.nonce}` : sub

  const commitStrokeColor = (val: string) => {
    if (strokeTimerRef.current) {
      window.clearTimeout(strokeTimerRef.current)
      strokeTimerRef.current = null
    }
    setStrokeColorDraft(val)
    onChange({ textStrokeColor: val })
  }

  const handleColorPickerChange = (val: string) => {
    setStrokeColorDraft(val)
    if (strokeTimerRef.current) {
      window.clearTimeout(strokeTimerRef.current)
    }
    // 350ms debounce: do not fire frequent global repaint and storage while dragging the palette or typing a color, avoiding lag
    strokeTimerRef.current = window.setTimeout(() => {
      onChange({ textStrokeColor: val })
    }, 350)
  }

  const handleStrokeWidthChange = (val: number) => {
    const clamped = Math.round(Math.min(1.0, Math.max(0.0, val)) * 100) / 100
    setStrokeWidthDraft(clamped)
    // Live-update the current page CSS variables for a smooth 60fps drag feel
    if (appearance.textStrokeEnabled) {
      document.documentElement.style.setProperty('--text-stroke-width', `${clamped}px`)
    }
    if (strokeWidthTimerRef.current) {
      window.clearTimeout(strokeWidthTimerRef.current)
    }
    strokeWidthTimerRef.current = window.setTimeout(() => {
      onChange({ textStrokeWidth: clamped })
    }, 200)
  }

  // Second-level tab filter mode: reset the panel scrollbar to top when switching sub tabs
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0
    }
  }, [activeSubTab])

  const activeGroup =
    customBg.groups.find((g) => g.id === customBg.activeGroupId) ??
    customBg.groups[0] ??
    PRESET_GROUPS[0]

  /*
   * The thumbnail src needed: the config stores URLs (`preset:` / `asset:` / external
   * link), not the image itself (see the file header of lib/customBackground), so resolve
   * into a drawable src before laying it.
   * Only resolve the current group: other groups wait until switched to.
   */
  const activeGroupImages = activeGroup.images
  const bgSrcs = useBackgroundSrcs(activeGroupImages.map((img) => img.url))
  const bgSrc = (url: string): string => (url ? (bgSrcs[url] ?? '') : '')
  const bgStyle = (url: string): CSSProperties => {
    const src = bgSrc(url)
    return src ? { backgroundImage: `url("${src}")` } : {}
  }

  const updateCustomBg = (patch: Partial<CustomBackgroundConfig>) => {
    onChange({ customBg: { ...customBg, ...patch } })
  }

  const handleCreateGroup = () => {
    const name = newGroupName.trim() || t('Untitled group')
    const newGroup: BackgroundGroup = {
      id: `group-${Date.now()}`,
      name,
      images: [],
    }
    const nextGroups = [...customBg.groups, newGroup]
    updateCustomBg({ groups: nextGroups, activeGroupId: newGroup.id })
    setNewGroupName('')
    setIsCreatingGroup(false)
    onToast(t('Created image group "{0}"', name))
  }

  const handleDeleteGroup = (groupId: string) => {
    if (customBg.groups.length <= 1) {
      onToast(t('Keep at least one image group'))
      return
    }
    const nextGroups = customBg.groups.filter((g) => g.id !== groupId)
    const nextActiveId =
      customBg.activeGroupId === groupId ? nextGroups[0].id : customBg.activeGroupId
    updateCustomBg({ groups: nextGroups, activeGroupId: nextActiveId })
    onToast(t('Image group deleted'))
  }

  const handleAddImage = (groupId: string, img: { name: string; url: string; isPreset?: boolean }) => {
    const newItem: BackgroundImageItem = {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: img.name,
      // Built-in wallpapers record an id reference, uploads an asset: URL — what the URL looks like is fixed here,
      // elsewhere only place the image properly (see backgroundRefOf in lib/customBackground)
      url: img.isPreset ? presetRef(img.url) : img.url,
      ...(img.isPreset ? { isPreset: true } : {}),
    }
    const nextGroups = customBg.groups.map((g) => {
      if (g.id !== groupId) return g
      return { ...g, images: [...g.images, newItem] }
    })
    updateCustomBg({
      groups: nextGroups,
      singleImageUrl: customBg.singleImageUrl || newItem.url,
    })
    onToast(t('Added image "{0}"', t(img.name)))
  }

  const handleRemoveImage = (groupId: string, imageId: string) => {
    const nextGroups = customBg.groups.map((g) => {
      if (g.id !== groupId) return g
      return { ...g, images: g.images.filter((img) => img.id !== imageId) }
    })
    updateCustomBg({ groups: nextGroups })
  }

  /**
   * Local images go under assets/: the image itself is written into `{user}/assets/`, the
   * config keeps only an `asset:` URL (see user/background). Earlier a FileReader read it
   * into a data URL packed straight into the config; a few photos could push setting.yaml
   * to several MB.
   */
  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      onToast(t('Please choose an image file'))
      return
    }
    try {
      const url = await saveBackgroundImage(file)
      const targetId = uploadTargetGroupId || activeGroup.id
      handleAddImage(targetId, { name: file.name.replace(/\.[^/.]+$/, ''), url })
    } catch (err) {
      onToast(err instanceof Error ? err.message : t('Could not process the background image'))
    } finally {
      e.target.value = ''
    }
  }

  const handleAddUrlSubmit = () => {
    const url = imageUrlInput.trim()
    if (!url) return
    /*
     * Explicitly block data: — it is the image bytes themselves, not a URL. This rule
     * keeps the 'config holds only URLs' discipline and also closes the 'paste a copied
     * base64' path (to use a local image, go through the upload above).
     */
    if (url.startsWith('data:')) {
      onToast(t('Only image URLs (http/https) are allowed here. Use "Upload image" above for local files.'))
      return
    }
    handleAddImage(activeGroup.id, {
      name: t('Web wallpaper') + ' ' + (activeGroup.images.length + 1),
      url,
    })
    setImageUrlInput('')
    setIsAddingUrl(false)
  }

  const handleScanSystemFonts = async () => {
    if (typeof window !== 'undefined' && 'queryLocalFonts' in window) {
      setScanningFonts(true)
      try {
        // @ts-expect-error queryLocalFonts API in modern chromium
        const fonts = await window.queryLocalFonts()
        const names = new Set<string>()
        for (const f of fonts) {
          if (f.family) names.add(f.family)
        }
        const list = Array.from(names).sort()
        setSystemFonts(list)
        onToast(t('Successfully retrieved {0} available system fonts', list.length))
      } catch {
        onToast(t('Access to system fonts denied or restricted'))
      } finally {
        setScanningFonts(false)
      }
    } else {
      onToast(t('Local font enumeration not supported in this environment; enter font name manually below'))
    }
  }

  return (
    <div ref={containerRef} className={pane(5, true)}>
      {/* Header intro */}
      <div className="flex items-center justify-between border-b border-line pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Palette size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('Appearance & themes')}</h2>
          </div>
        </div>
      </div>

      {/* Theme selection card grid */}
      {(!activeSubTab || activeSubTab === 'theme') && (
        <AppearanceThemeSection
          theme={appearance.theme}
          customThemeId={appearance.customThemeId}
          customThemes={appearance.customThemes ?? []}
          onChange={onChange}
          onToast={onToast}
          highlighted={isHighlighted('theme')}
          highlightKey={getHighlightKey('theme')}
        />
      )}

      {/* Global image background and slide stack */}
      {(!activeSubTab || activeSubTab === 'background') && (
        <AppearanceBackgroundSection
          highlighted={isHighlighted('background')}
          highlightKey={getHighlightKey('background')}
          customBg={customBg}
          activeGroup={activeGroup}
          bgStyle={bgStyle}
          updateCustomBg={updateCustomBg}
          fileInputRef={fileInputRef}
          onFileChange={handleFileChange}
          isCreatingGroup={isCreatingGroup}
          onCreatingGroupChange={setIsCreatingGroup}
          newGroupName={newGroupName}
          onNewGroupNameChange={setNewGroupName}
          onCreateGroup={handleCreateGroup}
          onDeleteGroup={handleDeleteGroup}
          onAddImage={handleAddImage}
          onRemoveImage={handleRemoveImage}
          onUploadClick={() => {
            setUploadTargetGroupId(activeGroup.id)
            fileInputRef.current?.click()
          }}
          isAddingUrl={isAddingUrl}
          onAddingUrlChange={setIsAddingUrl}
          imageUrlInput={imageUrlInput}
          onImageUrlInputChange={setImageUrlInput}
          onAddUrlSubmit={handleAddUrlSubmit}
          onToast={onToast}
        />
      )}

      {/* 3D feel of the message bubble card stack */}
      {(!activeSubTab || activeSubTab === 'cards') && (
        <AppearanceCardsSection
          depth={appearance.cardStackDepth ?? CARD_STACK_DEPTH_DEFAULT}
          feel={(appearance.cardStackFeel ?? CARD_STACK_FEEL_DEFAULT) as CardStackFeel}
          motion={(appearance.cardStackMotion ?? CARD_STACK_MOTION_DEFAULT) as CardStackMotion}
          onChange={onChange}
          highlighted={isHighlighted('cards')}
          highlightKey={getHighlightKey('cards')}
        />
      )}

      {/* Global typography and text outline */}
      {(!activeSubTab || activeSubTab === 'typography') && (
        <AppearanceTypographySection
          highlighted={isHighlighted('typography')}
          highlightKey={getHighlightKey('typography')}
          fontFamily={appearance.fontFamily}
          uiFontScale={appearance.uiFontScale}
          textStrokeEnabled={appearance.textStrokeEnabled}
          textStrokeColor={appearance.textStrokeColor}
          systemFonts={systemFonts}
          scanningFonts={scanningFonts}
          customFontInput={customFontInput}
          onCustomFontInputChange={setCustomFontInput}
          onChange={onChange}
          onScanSystemFonts={handleScanSystemFonts}
          strokeColorDraft={strokeColorDraft}
          strokeWidthDraft={strokeWidthDraft}
          onCommitStrokeColor={commitStrokeColor}
          onColorPickerChange={handleColorPickerChange}
          onStrokeWidthChange={handleStrokeWidthChange}
        />
      )}

      {/* Interface language */}
      {(!activeSubTab || activeSubTab === 'locale') && (
        <AppearanceLocaleSection
          locale={locale}
          onToast={onToast}
          highlighted={isHighlighted('locale')}
          highlightKey={getHighlightKey('locale')}
        />
      )}
    </div>
  )
}
