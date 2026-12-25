/**
 * Persistent state for the LAN link server: server identity (serverId) and paired devices.
 * Only SHA-256 hashes of bearer tokens are stored on disk; the raw token is handed to the
 * mobile once at pairing time and never kept by the desktop.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { LinkDevicePlatform, LinkPairedDevice } from '../../shared/link'

interface StoredPairedDevice extends LinkPairedDevice {
  tokenHash: string
}

interface LinkStoreFile {
  version: 1
  serverId: string
  paired: StoredPairedDevice[]
}

export function hashLinkToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export function newLinkToken(): string {
  return `ul_${crypto.randomBytes(32).toString('base64url')}`
}

export function hashEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ba.length !== bb.length) return false
  try {
    return crypto.timingSafeEqual(ba, bb)
  } catch {
    return false
  }
}

export class LinkStore {
  private readonly file: string
  private data: LinkStoreFile

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'lan-link.json')
    this.data = this.load()
  }

  private load(): LinkStoreFile {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<LinkStoreFile>
      const paired = Array.isArray(raw.paired)
        ? raw.paired.filter(
            (d): d is StoredPairedDevice =>
              !!d &&
              typeof d.deviceId === 'string' &&
              typeof d.name === 'string' &&
              typeof d.tokenHash === 'string' &&
              typeof d.pairedAt === 'number',
          )
        : []
      const serverId = typeof raw.serverId === 'string' && raw.serverId ? raw.serverId : crypto.randomUUID()
      return { version: 1, serverId, paired }
    } catch {
      return { version: 1, serverId: crypto.randomUUID(), paired: [] }
    }
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const tmp = `${this.file}.${process.pid}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(tmp, this.file)
    } catch (err) {
      console.error('[LinkStore] Failed to save pairing data:', err)
    }
  }

  getServerId(): string {
    if (!fs.existsSync(this.file)) this.persist()
    return this.data.serverId
  }

  listPaired(): LinkPairedDevice[] {
    return this.data.paired.map(({ tokenHash: _hash, ...rest }) => ({ ...rest }))
  }

  findPairedByDeviceId(deviceId: string): LinkPairedDevice | null {
    const found = this.data.paired.find((d) => d.deviceId === deviceId)
    if (!found) return null
    const { tokenHash: _hash, ...rest } = found
    return { ...rest }
  }

  findPairedByToken(token: string): LinkPairedDevice | null {
    if (!token) return null
    const hash = hashLinkToken(token)
    const found = this.data.paired.find((d) => hashEquals(d.tokenHash, hash))
    if (!found) return null
    const { tokenHash: _hash, ...rest } = found
    return { ...rest }
  }

  upsertPaired(input: {
    deviceId: string
    name: string
    platform: LinkDevicePlatform
    ip: string
    pairedAt: number
    token: string
  }): LinkPairedDevice {
    const record: StoredPairedDevice = {
      deviceId: input.deviceId,
      name: input.name,
      platform: input.platform,
      ip: input.ip,
      pairedAt: input.pairedAt,
      tokenHash: hashLinkToken(input.token),
    }
    const idx = this.data.paired.findIndex((d) => d.deviceId === input.deviceId)
    if (idx >= 0) this.data.paired[idx] = record
    else this.data.paired.push(record)
    this.persist()
    const { tokenHash: _hash, ...safe } = record
    return { ...safe }
  }

  removePaired(deviceId: string): boolean {
    const before = this.data.paired.length
    this.data.paired = this.data.paired.filter((d) => d.deviceId !== deviceId)
    if (this.data.paired.length === before) return false
    this.persist()
    return true
  }

  touchPaired(deviceId: string, lastSeenAt: number): void {
    const found = this.data.paired.find((d) => d.deviceId === deviceId)
    if (!found) return
    found.lastSeenAt = lastSeenAt
  }
}