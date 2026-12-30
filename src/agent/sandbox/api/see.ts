/**
 * What this file owns: assembly of the vision input api (see.*, see learn/see) — view an
 * image / a PDF page. String, object, and array batch forms are all accepted (normalizeSeeItem
 * shapes them); the images themselves are attached by the host to the next-hop vision channel.
 * The attached-image cap in the batch form (MAX_TOOL_IMAGES) and the wording are sensitive
 * rules.
 */
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import { MAX_TOOL_IMAGES } from '../../types'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

/** Vision input domain: see */
export function installSeeModule(ctx: ApiModuleContext): void {
  const see = ctx.service<NonNullable<SandboxOptions['see']>>('see')
  const { api, log } = ctx
  // View an image / a PDF page (top-level api): string, object, and array batch forms accepted; images themselves are attached by the host to the next hop (see learn/see)
  if (see) {
    const normalizeSeeItem = (item: unknown): any => {
      if (typeof item === 'string') {
        const raw = item.trim()
        return raw ? { raw } : null
      }
      const obj = asRecord(item)
      if (!Object.keys(obj).length) return null
      const rawPage = obj.page
      const page = Array.isArray(rawPage)
        ? rawPage.map((v) => Number(v)).filter((v) => Number.isFinite(v))
        : typeof rawPage === 'number' || typeof rawPage === 'string'
          ? Number(rawPage)
          : undefined
      return {
        ...(obj.raw !== undefined ? { raw: asText(obj.raw) } : {}),
        ...(obj.uuid !== undefined && obj.raw === undefined ? { raw: asText(obj.uuid) } : {}),
        ...(obj.url !== undefined || obj.link !== undefined || obj.href !== undefined
          ? { url: asText(obj.url ?? obj.link ?? obj.href) }
          : {}),
        ...(obj.base64 !== undefined || obj.dataUrl !== undefined || obj.b64 !== undefined
          ? { base64: asText(obj.base64 ?? obj.dataUrl ?? obj.b64) }
          : {}),
        ...(obj.mime !== undefined ? { mime: asText(obj.mime) } : {}),
        ...(obj.name !== undefined ? { name: asText(obj.name) } : {}),
        ...(obj.pdf !== undefined ? { pdf: asText(obj.pdf) } : {}),
        ...(page !== undefined && (!Array.isArray(page) || page.length) ? { page } : {}),
        ...(obj.caption !== undefined ? { caption: asText(obj.caption) } : {}),
        ...(typeof obj.order === 'number' && Number.isFinite(obj.order) ? { order: obj.order } : {}),
      }
    }

    wrapApi(api, 'see', async (args) => {
      const first = args[0]
      if (Array.isArray(first)) {
        if (!first.length) return { ok: false, error: 'Batch see cannot take an empty array' }
        const items = []
        const allImages: any[] = []
        for (const item of first) {
          const req = normalizeSeeItem(item)
          if (!req) {
            items.push({ ok: false, error: 'Invalid argument (missing url/pdf/base64)' })
            continue
          }
          const res = (await see(req)) as any
          items.push(res)
          if (res?.ok && Array.isArray(res.images)) {
            allImages.push(...res.images)
          }
        }
        const successCount = items.filter((r) => r.ok).length
        const attachedCount = Math.min(allImages.length, MAX_TOOL_IMAGES)
        const unattachedCount = Math.max(0, allImages.length - MAX_TOOL_IMAGES)
        return {
          ok: successCount > 0,
          total: first.length,
          successCount,
          attachedCount,
          unattachedCount,
          items: items.map((r) => {
            if (!r.ok) return { ok: false, error: r.error }
            return {
              ok: true,
              uuid: r.uuid,
              url: r.url,
              name: r.name,
              caption: r.caption,
              order: r.order,
              bytes: r.bytes,
              rel: r.rel,
            }
          }),
          images: allImages,
          note: `Batch saved ${successCount}/${first.length} images to the goal files area.` +
            (unattachedCount > 0
              ? ` Per-turn visual channel limit is ${MAX_TOOL_IMAGES} attached images (first ${attachedCount} attached). The remaining ${unattachedCount} are safely stored and can be viewed in later steps in batches or referenced as @files/<fileName> in documents.`
              : ` All ${attachedCount} images are attached to the next visual channel.`),
        }
      }

      const req = normalizeSeeItem(first)
      if (!req) {
        return {
          error:
            'see needs an image or a PDF: api.see(\'https://.../image.png\'), api.see({ pdf: \'https://.../paper.pdf\', page: 3 }), ' +
            "api.see({ base64: '...', mime: 'image/png', name: 'name', caption: 'figure 1', order: 1 }), or an array for batch processing api.see([...]).",
        }
      }
      return see(req)
    }, log)
  }
}

/** Compatibility wrapper for existing callers/tests. */
export function installSee(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installSeeModule(legacyApiModuleContext(api, opts, log))
}
