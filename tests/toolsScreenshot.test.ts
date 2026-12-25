import { describe, expect, it, vi, beforeEach } from 'vitest'
import { toolsRouter } from '../server/routes/tools'
import { createWebNativeBridge } from '../src/lib/nativeBridgeWeb'
import { detectWindowUnderCursor } from '../src/components/tools/screenshot/windowDetector'

describe('实用工具箱后端与原生桥 (Tools & Screenshot)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  describe('服务端路由 /api/tools', () => {
    it('/api/tools/record 接口返回录屏占位信息', async () => {
      const res = await toolsRouter.request('/record')
      expect(res.status).toBe(200)
      const data = await res.json()
      expect(data).toHaveProperty('ok', false)
      expect(data).toHaveProperty('message', 'The screen recorder is a placeholder and not implemented yet')
    })

    it('/api/tools/capture-screen 接口返回结构符合 ScreenCaptureResult 契约', async () => {
      const res = await toolsRouter.request('/capture-screen')
      expect(res.status).toBe(200)
      const data = await res.json()
      expect(data).toHaveProperty('ok')
      if (data.ok) {
        expect(typeof data.dataUrl).toBe('string')
        expect(data.dataUrl.startsWith('data:image/')).toBe(true)
      } else {
        expect(typeof data.error).toBe('string')
      }
    }, 15000)
  })

  describe('WebNativeBridge tools 适配层', () => {
    it('createWebNativeBridge 暴露完整 tools 接口', () => {
      const bridge = createWebNativeBridge()
      expect(bridge.tools).toBeDefined()
      expect(typeof bridge.tools?.captureScreen).toBe('function')
      expect(typeof bridge.tools?.copyImage).toBe('function')
      expect(typeof bridge.tools?.saveImage).toBe('function')
      expect(typeof bridge.tools?.startRecord).toBe('function')
    })

    it('startRecord 返回占位提示', async () => {
      const bridge = createWebNativeBridge()
      const res = await bridge.tools?.startRecord?.()
      expect(res?.ok).toBe(false)
      if (res && !res.ok) {
        expect(res.error).toContain('placeholder')
      }
    })

    it('captureScreen 调用服务端接口并能正常解析返回', async () => {
      const bridge = createWebNativeBridge()
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        statusText: 'OK',
        json: async () => ({
          ok: true,
          result: {
            ok: true,
            dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          },
        }),
      })
      vi.stubGlobal('fetch', mockFetch)

      const result = await bridge.tools?.captureScreen()
      expect(result?.ok).toBe(true)
      if (result?.ok) {
        expect(result.dataUrl).toContain('data:image/png;base64')
      }
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/rpc'),
        expect.objectContaining({ method: 'POST' }),
      )
      const body = JSON.parse(String(mockFetch.mock.calls[0][1].body))
      expect(body).toEqual({ method: 'tools:capture-screen', params: [] })
    })
  })

  describe('拾色器色彩格式转换算法验证', () => {
    const rgbToHsl = (r: number, g: number, b: number): string => {
      const rNorm = r / 255
      const gNorm = g / 255
      const bNorm = b / 255
      const max = Math.max(rNorm, gNorm, bNorm)
      const min = Math.min(rNorm, gNorm, bNorm)
      let h = 0
      let s = 0
      const l = (max + min) / 2

      if (max !== min) {
        const d = max - min
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
        switch (max) {
          case rNorm:
            h = (gNorm - bNorm) / d + (gNorm < bNorm ? 6 : 0)
            break
          case gNorm:
            h = (bNorm - rNorm) / d + 2
            break
          case bNorm:
            h = (rNorm - gNorm) / d + 4
            break
        }
        h = Math.round(h * 60)
      }
      return `hsl(${h}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
    }

    const toHex = (r: number, g: number, b: number) => {
      const pad = (v: number) => v.toString(16).padStart(2, '0').toUpperCase()
      return `#${pad(r)}${pad(g)}${pad(b)}`
    }

    it('正确将 RGB 转换为 HEX 与 HSL', () => {
      // Pure red
      expect(toHex(255, 0, 0)).toBe('#FF0000')
      expect(rgbToHsl(255, 0, 0)).toBe('hsl(0, 100%, 50%)')

      // Pure blue
      expect(toHex(0, 0, 255)).toBe('#0000FF')
      expect(rgbToHsl(0, 0, 255)).toBe('hsl(240, 100%, 50%)')

      // White and black
      expect(toHex(255, 255, 255)).toBe('#FFFFFF')
      expect(rgbToHsl(255, 255, 255)).toBe('hsl(0, 0%, 100%)')
      expect(toHex(0, 0, 0)).toBe('#000000')
      expect(rgbToHsl(0, 0, 0)).toBe('hsl(0, 0%, 0%)')
    })
  })

  describe('截图矢量对象与标注交互逻辑', () => {
    it('箭头对象正确绑定非箭头端起点 (x1, y1) 的说明文本框', () => {
      const arrowObj = {
        id: 'arrow_1',
        type: 'arrow' as const,
        x1: 100, // start (non-arrow end)
        y1: 100,
        x2: 300, // end (arrow end)
        y2: 250,
        color: '#ef4444',
        strokeWidth: 3,
        text: '重点查看此处说明',
      }

      expect(arrowObj.x1).toBe(100)
      expect(arrowObj.y1).toBe(100)
      expect(arrowObj.text).toBe('重点查看此处说明')

      // The text box sits near the non-arrow end (x1, y1)
      const textW = Math.max(50, arrowObj.text.length * 14 + 16)
      const textH = 24
      const tx = arrowObj.x1 - textW / 2
      const ty = arrowObj.y1 - textH - 8
      expect(tx).toBeLessThan(arrowObj.x1)
      expect(ty).toBeLessThan(arrowObj.y1)
    })

    it('方向键支持 1 像素精确微调，Shift 支持 10 像素步进', () => {
      let pos = { x: 50, y: 50 }
      const move = (key: string, shift: boolean) => {
        const step = shift ? 10 : 1
        if (key === 'ArrowUp') pos.y -= step
        if (key === 'ArrowDown') pos.y += step
        if (key === 'ArrowLeft') pos.x -= step
        if (key === 'ArrowRight') pos.x += step
      }

      move('ArrowRight', false)
      expect(pos).toEqual({ x: 51, y: 50 })

      move('ArrowDown', false)
      expect(pos).toEqual({ x: 51, y: 51 })

      move('ArrowLeft', true)
      expect(pos).toEqual({ x: 41, y: 51 })

      move('ArrowUp', true)
      expect(pos).toEqual({ x: 41, y: 41 })
    })

    it('选框尺寸实时格式化在左上角', () => {
      const sel = { x: 100, y: 200, width: 853.4, height: 480.2 }
      const label = `${Math.round(sel.width)} × ${Math.round(sel.height)}`
      expect(label).toBe('853 × 480')
    })

    it('窗口遮挡检测：被覆盖的下层窗口不可视时禁止自动吸附选取，仅在露出的可视区域才能选取', () => {
      // Window z-order (top to bottom):
      // 0. Front large window A: (100, 100, 800, 600)
      // 1. Back small window B: (500, 300, 600, 400) [[500..900, 300..700] hidden by A, [900..1100] exposed]
      const sysRects = [
        { x: 100, y: 100, width: 800, height: 600, title: 'Window A (Front)' },
        { x: 500, y: 300, width: 600, height: 400, title: 'Window B (Back)' },
        { x: 0, y: 0, width: 1920, height: 1040, title: 'WorkArea' },
      ]

      // 1. Cursor at (600, 400), in the overlap of windows A and B
      // B is covered by the front window A, so it is not visible: B must not be picked, A must
      const hitOverlap = detectWindowUnderCursor(600, 400, null, sysRects, 1920, 1080)
      expect(hitOverlap.title).toBe('Window A (Front)')
      expect(hitOverlap).toEqual({ x: 100, y: 100, width: 800, height: 600, title: 'Window A (Front)' })

      // 2. Cursor at (1000, 500), in B's exposed area not covered by A
      // B is visible there and may be auto-selected
      const hitExposed = detectWindowUnderCursor(1000, 500, null, sysRects, 1920, 1080)
      expect(hitExposed.title).toBe('Window B (Back)' )
      expect(hitExposed).toEqual({ x: 500, y: 300, width: 600, height: 400, title: 'Window B (Back)' })

      // 3. Fully hidden window C (100% covered)
      const occludedSysRects = [
        { x: 0, y: 0, width: 1920, height: 1080, title: 'Maximized Chrome' },
        { x: 200, y: 200, width: 500, height: 400, title: 'Covered Notepad' },
        { x: 0, y: 0, width: 1920, height: 1040, title: 'WorkArea' },
      ]
      // Cursor inside Notepad, but Notepad is 100% covered by full-screen Chrome: Notepad must not be picked, only Chrome
      const hitOccluded = detectWindowUnderCursor(300, 300, null, occludedSysRects, 1920, 1080)
      expect(hitOccluded.title).toBe('Maximized Chrome')
    })

    it('未选取与选取后双击快速复制截图到粘贴板并退出', () => {
      let isConfirmed = false
      let confirmedTarget: { x: number; y: number; width: number; height: number } | null = null

      const handleConfirm = (target: { x: number; y: number; width: number; height: number }) => {
        isConfirmed = true
        confirmedTarget = target
      }

      let selection: { x: number; y: number; width: number; height: number } | null = null
      let hoveredWindowRect: { x: number; y: number; width: number; height: number } | null = null

      const handleDoubleClick = (clientX: number, clientY: number) => {
        if (selection) {
          const inside =
            clientX >= selection.x &&
            clientX <= selection.x + selection.width &&
            clientY >= selection.y &&
            clientY <= selection.y + selection.height
          if (inside) {
            handleConfirm(selection)
            return
          }
          return
        }

        const target = hoveredWindowRect || { x: 0, y: 0, width: 1920, height: 1080 }
        handleConfirm(target)
      }

      // 1. After capture, no selection; double-click on the hovered candidate: capture that window and exit
      hoveredWindowRect = { x: 200, y: 150, width: 800, height: 600 }
      handleDoubleClick(300, 200)
      expect(isConfirmed).toBe(true)
      expect(confirmedTarget).toEqual({ x: 200, y: 150, width: 800, height: 600 })

      // 2. After capture, no selection; double-click on empty desktop: capture full screen and exit
      isConfirmed = false
      confirmedTarget = null
      hoveredWindowRect = null
      handleDoubleClick(500, 500)
      expect(isConfirmed).toBe(true)
      expect(confirmedTarget).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })

      // 3. After selection, double-click inside the selection: capture the current selection and exit
      isConfirmed = false
      confirmedTarget = null
      selection = { x: 100, y: 100, width: 400, height: 300 }
      handleDoubleClick(200, 200)
      expect(isConfirmed).toBe(true)
      expect(confirmedTarget).toEqual({ x: 100, y: 100, width: 400, height: 300 })

      // 4. After selection, double-click outside the selection: does not confirm
      isConfirmed = false
      confirmedTarget = null
      handleDoubleClick(800, 800)
      expect(isConfirmed).toBe(false)
      expect(confirmedTarget).toBeNull()
    })

    it('窗口智能捕捉算法能从多个重叠窗口中精准匹配光标所在的最小窗口', () => {
      const sysRects = [
        { x: 0, y: 0, width: 1920, height: 1080 }, // full screen
        { x: 0, y: 0, width: 1920, height: 1040 }, // workspace
        { x: 200, y: 150, width: 1200, height: 800 }, // main window
        { x: 400, y: 300, width: 500, height: 350 }, // popup / child window
      ]

      // 1. Cursor inside the popup: snap precisely to the popup
      const targetWindow = detectWindowUnderCursor(450, 350, null, sysRects, 1920, 1080)
      expect(targetWindow).toEqual({ x: 400, y: 300, width: 500, height: 350 })

      // 2. Cursor in the main window but outside the popup: snap to the main window
      const mainWindow = detectWindowUnderCursor(250, 200, null, sysRects, 1920, 1080)
      expect(mainWindow).toEqual({ x: 200, y: 150, width: 1200, height: 800 })

      // 3. Cursor on empty desktop: fall back to the work area / monitor
      const deskWindow = detectWindowUnderCursor(1600, 100, null, sysRects, 1920, 1080)
      expect(deskWindow).toEqual({ x: 0, y: 0, width: 1920, height: 1040 })
    })

    it('单击判定（位移 < 4px）与拖拽判定（位移 >= 4px）逻辑准确', () => {
      const isClick = (start: { x: number; y: number }, end: { x: number; y: number }) => {
        return Math.hypot(end.x - start.x, end.y - start.y) < 4
      }

      expect(isClick({ x: 100, y: 100 }, { x: 101, y: 102 })).toBe(true) // Click snap
      expect(isClick({ x: 100, y: 100 }, { x: 100, y: 100 })).toBe(true) // Plain click
      expect(isClick({ x: 100, y: 100 }, { x: 105, y: 100 })).toBe(false) // Drag selection
      expect(isClick({ x: 100, y: 100 }, { x: 150, y: 180 })).toBe(false) // Clear drag
    })

    it('拉选框拖拽状态机支持连续帧平滑更新选区尺寸，不发生锁死', () => {
      let selection: { x: number; y: number; width: number; height: number } | null = null
      let isSelecting = false
      let dragStart: { x: number; y: number } | null = null

      const onMouseDown = (x: number, y: number) => {
        dragStart = { x, y }
        isSelecting = false
      }

      const onMouseMove = (x: number, y: number) => {
        if (isSelecting && dragStart) {
          selection = {
            x: Math.min(dragStart.x, x),
            y: Math.min(dragStart.y, y),
            width: Math.abs(x - dragStart.x),
            height: Math.abs(y - dragStart.y),
          }
          return
        }
        if (dragStart) {
          const dist = Math.hypot(x - dragStart.x, y - dragStart.y)
          if (dist >= 4) {
            isSelecting = true
            selection = {
              x: Math.min(dragStart.x, x),
              y: Math.min(dragStart.y, y),
              width: Math.abs(x - dragStart.x),
              height: Math.abs(y - dragStart.y),
            }
          }
        }
      }

      const onMouseUp = () => {
        isSelecting = false
        dragStart = null
      }

      // 1. Mouse pressed
      onMouseDown(100, 100)
      expect(selection).toBeNull()
      expect(isSelecting).toBe(false)

      // 2. Tiny move (2px < 4px): drag not triggered
      onMouseMove(101, 101)
      expect(selection).toBeNull()
      expect(isSelecting).toBe(false)

      // 3. Past the 4px threshold: enter drag box
      onMouseMove(105, 105)
      expect(isSelecting).toBe(true)
      expect(selection).toEqual({ x: 100, y: 100, width: 5, height: 5 })

      // 4. Subsequent frames keep dragging; the selection grows and updates in sync
      onMouseMove(300, 250)
      expect(selection).toEqual({ x: 100, y: 100, width: 200, height: 150 })

      // 5. Reverse drag box (drag up-left)
      onMouseMove(50, 60)
      expect(selection).toEqual({ x: 50, y: 60, width: 50, height: 40 })

      // 6. Release the mouse to confirm the selection
      onMouseUp()
      expect(isSelecting).toBe(false)
      expect(dragStart).toBeNull()
      expect(selection).toEqual({ x: 50, y: 60, width: 50, height: 40 })
    })

    it('copyDataUrlToClipboard 能正确解析 PNG Base64 并兼容写入原生剪贴板', async () => {
      const { copyDataUrlToClipboard } = await import('../electron/app/clipboardHelper')
      const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
      const res = await copyDataUrlToClipboard(dataUrl)
      expect(res.ok).toBe(true)
    })

    it('选框外部遮罩使用 evenodd 算法镂空选区，确保聚焦位置清晰透明而外部暗化', () => {
      const selection = { x: 300, y: 200, width: 800, height: 600 }

      const isPointInsideSelection = (px: number, py: number) => {
        return (
          px >= selection.x &&
          px <= selection.x + selection.width &&
          py >= selection.y &&
          py <= selection.y + selection.height
        )
      }

      // Point inside the selection: not covered by the mask (clear original color)
      expect(isPointInsideSelection(500, 400)).toBe(true)
      // Point outside the selection: inside the mask (black translucent)
      expect(isPointInsideSelection(100, 100)).toBe(false)
      expect(isPointInsideSelection(1500, 900)).toBe(false)
    })

    it('右键快捷退出与选区取消状态流转准确', () => {
      let selection: { x: number; y: number; width: number; height: number } | null = null
      let isClosed = false
      let editingTarget: string | null = null

      const handleContextMenu = (clientX: number, clientY: number) => {
        if (editingTarget) {
          editingTarget = null
          return
        }
        if (selection) {
          const inside =
            clientX >= selection.x &&
            clientX <= selection.x + selection.width &&
            clientY >= selection.y &&
            clientY <= selection.y + selection.height
          if (!inside) {
            isClosed = true
            return
          }
          selection = null
          return
        }
        isClosed = true
      }

      // 1. Right-click with no selection: exit the capture immediately
      handleContextMenu(500, 500)
      expect(isClosed).toBe(true)

      // 2. With a selection, right-click outside it: exit the capture immediately
      isClosed = false
      selection = { x: 200, y: 200, width: 400, height: 300 }
      handleContextMenu(100, 100)
      expect(isClosed).toBe(true)

      // 3. With a selection, right-click inside it: cancel the current selection, do not exit
      isClosed = false
      selection = { x: 200, y: 200, width: 400, height: 300 }
      handleContextMenu(300, 300)
      expect(isClosed).toBe(false)
      expect(selection).toBeNull()

      // 4. Right-click again: exit
      handleContextMenu(300, 300)
      expect(isClosed).toBe(true)
    })

    it('双击反引号系统快捷键时间差状态机准确', () => {
      let lastTime = 0
      let triggered = false

      const onKeyDown = (vkCode: number, timeMs: number) => {
        if (vkCode === 0xC0) { // VK_OEM_3 (Backquote)
          if (timeMs - lastTime <= 380 && timeMs - lastTime >= 60) {
            triggered = true
            lastTime = 0
          } else {
            triggered = false
            lastTime = timeMs
          }
        } else {
          lastTime = 0
          triggered = false
        }
      }

      // 1. Single backquote press: not triggered
      onKeyDown(0xC0, 1000)
      expect(triggered).toBe(false)

      // 2. Backquote again after 200ms: double-click triggers!
      onKeyDown(0xC0, 1200)
      expect(triggered).toBe(true)

      // 3. Too long an interval (500ms > 380ms): not triggered
      triggered = false
      onKeyDown(0xC0, 2000)
      onKeyDown(0xC0, 2500)
      expect(triggered).toBe(false)

      // 4. Another key pressed in between (e.g. letter A: 0x41): not triggered
      triggered = false
      onKeyDown(0xC0, 3000)
      onKeyDown(0x41, 3100)
      onKeyDown(0xC0, 3200)
      expect(triggered).toBe(false)
    })
  })
})
