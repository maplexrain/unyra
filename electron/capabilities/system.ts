/**
 * "Built-in system" OCR: the Windows.Media.Ocr (WinRT) engine bundled with Windows 10/11.
 *
 * Call path: the main process writes the image to a temp PNG → launches PowerShell to run the
 * **inline WinRT script** (BitmapDecoder decode → OcrEngine.RecognizeAsync → line/word bounding-box
 * JSON to stdout) → the main process normalizes it into OcrLineItem.
 *
 * Why the script is an **inline string** rather than an assets file: in the old plugin days
 * win_ocr_runner.ps1 lived under electron/assets/, but the packaging pipeline never copies that
 * directory — the file was simply absent from the installer, a "works in dev, breaks when packaged"
 * landmine. Inlined into TS and carried through esbuild, it is written to userData once at runtime,
 * fully sidestepping resource-path issues.
 *
 * Traits: fully offline, zero download, zero cost; accuracy depends on system language packs
 * (Settings → Time & Language → Language); the engine outputs **visual lines** (paragraphs are not
 * merged) with **word-level bounding boxes** — finer than DeepSeek's line-level det boxes.
 * Windows only; calls on other platforms return an explicit error.
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { OcrLineItem, OcrPageResult } from '../../shared/ipc/capabilities'

/** WinRT script (inline): args -ImagePath -Lang; stdout emits one JSON line */
const PS_SCRIPT = String.raw`
param([string]$ImagePath, [string]$Lang)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

[Windows.Media.Ocr.OcrEngine, Windows.Foundation.Metadata, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation.Metadata, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile, Windows.Foundation.Metadata, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.RandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Foundation.Metadata, ContentType = WindowsRuntime] | Out-Null

function Await-AsyncOp($asyncOp, $type) {
  $asTaskGeneric = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethod
  } | Select-Object -First 1
  $asTask = $asTaskGeneric.MakeGenericMethod($type)
  $task = $asTask.Invoke($null, @($asyncOp))
  return $task.GetAwaiter().GetResult()
}

try {
  $fullPath = [System.IO.Path]::GetFullPath($ImagePath)
  $file = Await-AsyncOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($fullPath)) ([Windows.Storage.StorageFile])
  $stream = Await-AsyncOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await-AsyncOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await-AsyncOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

  $engine = $null
  if ($Lang -and $Lang -ne 'auto') {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($Lang))
  }
  if (-not $engine) {
    # Prefer Chinese (the main learning scenario), then fall back to the user's preferred language
    foreach ($name in @('zh-Hans-CN', 'zh-CN')) {
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($name))
      if ($engine) { break }
    }
  }
  if (-not $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  }
  if (-not $engine) {
    Write-Output '{"ok":false,"error":"No OCR language pack is available (add one under Settings -> Time & Language -> Language)"}'
    exit 0
  }

  $ocrResult = Await-AsyncOp ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

  $pixelW = [double]$bitmap.PixelWidth
  $pixelH = [double]$bitmap.PixelHeight
  $lines = @()
  foreach ($line in $ocrResult.Lines) {
    # The line box uses only the union of word boxes: WinRT's OcrLine.BoundingRect is unreliable in
    # practice (a 26px title line can yield a 111px box), and using it pollutes the line box height
    $minX = [double]::MaxValue
    $minY = [double]::MaxValue
    $maxX = [double]::MinValue
    $maxY = [double]::MinValue
    $words = @()
    foreach ($w in $line.Words) {
      $words += @{
        t = $w.Text
        x = [Math]::Max(0.0, [Math]::Min(1.0, [Math]::Round($w.BoundingRect.X / $pixelW, 4)))
        y = [Math]::Max(0.0, [Math]::Min(1.0, [Math]::Round($w.BoundingRect.Y / $pixelH, 4)))
        w = [Math]::Round($w.BoundingRect.Width / $pixelW, 4)
        h = [Math]::Round($w.BoundingRect.Height / $pixelH, 4)
      }
      if ([double]$w.BoundingRect.X -lt $minX) { $minX = [double]$w.BoundingRect.X }
      if ([double]$w.BoundingRect.Y -lt $minY) { $minY = [double]$w.BoundingRect.Y }
      if (([double]$w.BoundingRect.X + [double]$w.BoundingRect.Width) -gt $maxX) { $maxX = [double]$w.BoundingRect.X + [double]$w.BoundingRect.Width }
      if (([double]$w.BoundingRect.Y + [double]$w.BoundingRect.Height) -gt $maxY) { $maxY = [double]$w.BoundingRect.Y + [double]$w.BoundingRect.Height }
    }
    if ($words.Count -eq 0) {
      # A word-less line falls back to Line.BoundingRect (keeps the text at least)
      $minX = [double]$line.BoundingRect.X
      $minY = [double]$line.BoundingRect.Y
      $maxX = $minX + [double]$line.BoundingRect.Width
      $maxY = $minY + [double]$line.BoundingRect.Height
    }
    $lines += @{
      t = $line.Text
      x = [Math]::Max(0.0, [Math]::Min(1.0, [Math]::Round($minX / $pixelW, 4)))
      y = [Math]::Max(0.0, [Math]::Min(1.0, [Math]::Round($minY / $pixelH, 4)))
      w = [Math]::Round(($maxX - $minX) / $pixelW, 4)
      h = [Math]::Round(($maxY - $minY) / $pixelH, 4)
      words = $words
    }
  }
  @{ ok = $true; lines = $lines } | ConvertTo-Json -Depth 5 -Compress
} catch {
  @{ ok = $false; error = "$_" } | ConvertTo-Json -Compress
}
`

/** PowerShell JSON output → shared contract line structure (word-level bbox normalized as well) */
export function psLinesToOcrLines(parsed: {
  lines?: unknown
}): OcrLineItem[] {
  // PowerShell 5.1's ConvertTo-Json occasionally degrades a single-element array to an object: accept both shapes
  const rawLines = parsed.lines as
    | Array<{ t?: string; x?: number; y?: number; w?: number; h?: number; words?: unknown }>
    | { t?: string; x?: number; y?: number; w?: number; h?: number; words?: unknown }
    | undefined
  const list = Array.isArray(rawLines) ? rawLines : rawLines ? [rawLines] : []
  const out: OcrLineItem[] = []
  for (const l of list) {
    const text = typeof l.t === 'string' ? l.t.trim() : ''
    if (!text || typeof l.x !== 'number' || typeof l.y !== 'number') continue
    const rawWords = (l.words ?? []) as Array<{ t?: string; x?: number; y?: number; w?: number; h?: number }>
    const words = rawWords
      .filter((w) => typeof w.t === 'string' && typeof w.x === 'number' && typeof w.y === 'number')
      .map((w) => ({
        text: w.t as string,
        bbox: { x: w.x as number, y: w.y as number, width: w.w ?? 0, height: w.h ?? 0 },
      }))
    out.push({
      text,
      bbox: { x: l.x, y: l.y, width: l.w ?? 0, height: l.h ?? 0 },
      ...(words.length > 0 ? { words } : {}),
    })
  }
  return out
}

const OCR_TIMEOUT_MS = 15_000

/** Run one Windows OCR pass: imageDataUrl → line-level results (bbox normalized) */
export async function systemOcr(imageDataUrl: string, lang?: string): Promise<OcrPageResult> {
  if (process.platform !== 'win32') {
    return { page: 0, lines: [], fullText: '', modelId: 'system-ocr', createdAt: 0, rawOcrText: 'Only Windows supports the built-in system OCR' }
  }
  if (!/^data:image\/\w+;base64,/.test(imageDataUrl)) {
    return { page: 0, lines: [], fullText: '', modelId: 'system-ocr', createdAt: 0, rawOcrText: 'The OCR request is missing an image' }
  }

  // The script stays in userData (written on first run, reused afterward)
  const scriptDir = path.join(os.homedir(), '.unyra')
  const scriptPath = path.join(scriptDir, 'win-ocr-runner.ps1')
  await fsp.mkdir(scriptDir, { recursive: true })
  try {
    if (!fs.existsSync(scriptPath) || fs.readFileSync(scriptPath, 'utf-8') !== PS_SCRIPT) {
      await fsp.writeFile(scriptPath, PS_SCRIPT, 'utf-8')
    }
  } catch {
    return { page: 0, lines: [], fullText: '', modelId: 'system-ocr', createdAt: 0, rawOcrText: 'Failed to write the OCR script' }
  }

  const bytes = Buffer.from(imageDataUrl.slice(imageDataUrl.indexOf(',') + 1), 'base64')
  const imagePath = path.join(os.tmpdir(), `unyra-ocr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.png`)
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47])
  const isPng = bytes.subarray(0, 4).equals(pngHeader)
  const ext = isPng ? '.png' : '.jpg'
  const imagePathFull = imagePath + ext
  await fsp.writeFile(imagePathFull, bytes)

  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ImagePath', imagePathFull, '-Lang', lang ?? 'auto'],
        { windowsHide: true },
      )
      let out = ''
      let err = ''
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {}
        reject(new Error('System OCR timed out'))
      }, OCR_TIMEOUT_MS)
      child.stdout.on('data', (d: Buffer) => {
        out += d.toString('utf-8')
      })
      child.stderr.on('data', (d: Buffer) => {
        err += d.toString('utf-8')
      })
      child.on('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
      child.on('close', () => {
        clearTimeout(timer)
        resolve(out || err)
      })
    })

    const start = stdout.indexOf('{')
    if (start < 0) {
      return { page: 0, lines: [], fullText: '', modelId: 'system-ocr', createdAt: 0, rawOcrText: stdout.slice(0, 300) }
    }
    const parsed = JSON.parse(stdout.slice(start)) as { ok?: boolean; error?: string; lines?: unknown }
    if (parsed.ok !== true) {
      return { page: 0, lines: [], fullText: '', modelId: 'system-ocr', createdAt: 0, rawOcrText: parsed.error ?? 'System OCR failed' }
    }
    const lines = psLinesToOcrLines(parsed as never)
    return {
      page: 0,
      lines,
      fullText: lines.map((l) => l.text).join('\n'),
      modelId: 'system-ocr',
      createdAt: Date.now(),
      rawOcrText: stdout.slice(start),
    }
  } catch (err) {
    return {
      page: 0,
      lines: [],
      fullText: '',
      modelId: 'system-ocr',
      createdAt: 0,
      rawOcrText: err instanceof Error ? err.message : 'System OCR failed',
    }
  } finally {
    await fsp.unlink(imagePathFull).catch(() => undefined)
  }
}
