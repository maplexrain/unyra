import { originSet } from '../../electron/proxy-core'

let allowedOrigins = new Set<string>()

export function setServerAllowedHosts(hosts: string[]): void {
  allowedOrigins = originSet(hosts)
}

export function getServerAllowedHosts(): string[] {
  return [...allowedOrigins].sort()
}

export function isServerOriginAllowed(origin: string): boolean {
  return allowedOrigins.size === 0 || allowedOrigins.has(origin)
}