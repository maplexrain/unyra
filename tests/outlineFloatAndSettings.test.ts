// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import fs from 'fs'

describe('大纲悬浮窗动画、设置插件页默认状态与顶栏技巧组件清理规范', () => {
  it('大纲悬浮窗应用 paper-ink 物理舒展动画与逐行级联入场动画', () => {
    const outlineCode = fs.readFileSync('src/components/learn/DocOutline.tsx', 'utf8')
    const cssCode = fs.readFileSync('src/styles/interactive.css', 'utf8')

    // 1. The overlay root uses moji-outline-pop and moji-outline-out
    expect(outlineCode).toContain('moji-outline-pop')
    expect(outlineCode).toContain('moji-outline-out')

    // 2. Title rows use moji-outline-row cascade entry and micro-press
    expect(outlineCode).toContain('moji-outline-row')
    expect(outlineCode).toContain('animationDelay')
    expect(outlineCode).toContain('moji-press')

    // 3. The active section has a seal indicator
    expect(outlineCode).toContain('bg-seal rounded-full')

    // 4. The CSS defines the spring stretch curve and reduced-motion preference support
    expect(cssCode).toContain('.moji-outline-pop')
    expect(cssCode).toContain('.moji-outline-out')
    expect(cssCode).toContain('.moji-outline-row')
    expect(cssCode).toContain('transform-origin: -6px 14px')
    expect(cssCode).toContain('.moji-outline-pop,')
  })

  it('OCR 引导直达「模型 → 能力接入」，插件 tab 不再有二级页面机制', () => {
    const settingsCode = fs.readFileSync('src/components/settings/SettingsPanel.tsx', 'utf8').replace(/\r\n/g, '\n')
    const pdfCode = fs.readFileSync('src/components/learn/pdf/PdfDocView.tsx', 'utf8')

    // 1. Voice/recognition capability moved to the capability-access page: the plugin-page secondary config mechanism is retired wholesale
    expect(settingsCode).not.toContain('pluginPage')
    expect(settingsCode).not.toContain('moji:open-plugin-config')
    expect(fs.existsSync('src/components/settings/PluginOcrPage.tsx')).toBe(false)
    expect(fs.existsSync('src/components/settings/PluginTtsPage.tsx')).toBe(false)
    expect(fs.existsSync('src/components/settings/PluginVoicePage.tsx')).toBe(false)

    // 2. The capability tab exists, and the moji:open-caps event opens it directly
    expect(settingsCode).toContain("activeSubTab === 'caps'")
    expect(settingsCode).toContain("'moji:open-caps'")

    // 3. The OCR guide lives in a standalone banner component (carried along when the banner was split out of PdfDocView): it points to the new tab too
    const bannerCode = fs.readFileSync('src/components/learn/pdf/PdfOcrBanner.tsx', 'utf8')
    expect(bannerCode).toContain("localStorage.setItem('moji:settings:tab', 'ai')")
    expect(bannerCode).toContain("'moji:open-caps'")
    expect(bannerCode).not.toContain('moji:open-plugin-config')
    expect(pdfCode).toContain('PdfOcrBanner')
  })

  it('顶栏小技巧组件与辅助提示设置已彻底清理', () => {
    const chromeCode = fs.readFileSync('src/components/learn/workspace/chrome.tsx', 'utf8')
    const appearanceCode = fs.readFileSync('src/lib/appearance.ts', 'utf8')

    // 1. TopBarTipCarousel no longer exists in workspace
    expect(fs.existsSync('src/components/learn/workspace/TopBarTipCarousel.tsx')).toBe(false)
    expect(chromeCode).not.toContain('TopBarTipCarousel')
    expect(chromeCode).not.toContain('showTips')

    // 2. appearance settings no longer include showTips / teachingMode; the assistant and tips pages are removed wholesale
    expect(appearanceCode).not.toContain('showTips')
    expect(appearanceCode).not.toContain('teachingMode')
    expect(fs.existsSync('src/components/settings/AppearanceFeaturesSection.tsx')).toBe(false)
    expect(fs.existsSync('src/components/KeyCast.tsx')).toBe(false)
  })
})
