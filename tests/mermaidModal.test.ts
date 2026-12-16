/** @vitest-environment happy-dom */
import { describe, expect, it } from 'vitest'
import { openMermaidModal } from '../src/lib/mermaidModal'

describe('mermaidModal', () => {
  it('opens modal, renders svg and toolbar with rounded-none buttons', () => {
    const dummySvg = '<svg id="test-svg" width="300" height="200"><circle cx="50" cy="50" r="40" /></svg>'
    openMermaidModal(dummySvg)

    const modal = document.querySelector('.moji-mermaid-modal')
    expect(modal).not.toBeNull()
    expect(modal?.classList.contains('fixed')).toBe(true)

    // Check the top-right toolbar and zoom percentage
    const toolbar = modal?.querySelector('.moji-mermaid-toolbar')
    expect(toolbar).not.toBeNull()
    expect(toolbar?.classList.contains('rounded-none')).toBe(true)

    const pctEl = modal?.querySelector('.moji-mermaid-pct')
    expect(pctEl?.textContent).toBe('250%')

    // Check SVG content injection and natural-size parsing
    const svg = modal?.querySelector<SVGElement>('svg#test-svg')
    expect(svg).not.toBeNull()
    expect(svg?.style.maxWidth).toBe('none')
    expect(svg?.style.width).toBe('300px')
    expect(svg?.style.height).toBe('200px')

    // Check the zoom control buttons
    const zoomIn = modal?.querySelector<HTMLButtonElement>('.moji-mermaid-btn-zoom-in')
    zoomIn?.click()
    expect(pctEl?.textContent).toBe('300%')

    // Check the reset button restores adaptive size
    const reset = modal?.querySelector<HTMLButtonElement>('.moji-mermaid-btn-reset')
    reset?.click()
    expect(pctEl?.textContent).toBe('250%')

    // Check closing on the Escape key
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(document.querySelector('.moji-mermaid-modal')).toBeNull()
  })

  it('closes on close button click', () => {
    openMermaidModal('<svg id="s2"></svg>')
    const modal = document.querySelector('.moji-mermaid-modal')
    expect(modal).not.toBeNull()

    const closeBtn = modal?.querySelector<HTMLButtonElement>('.moji-mermaid-btn-close')
    closeBtn?.click()
    expect(document.querySelector('.moji-mermaid-modal')).toBeNull()
  })
})
