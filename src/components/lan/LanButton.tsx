/**
 * Top-bar entry button for LAN networking.
 * It subscribes to useLanServer() state itself and shows whether the service is running and
 * which phone devices are connected.
 */

import { Smartphone } from 'lucide-react'
import { useLanServer } from '../../lib/lanSync'
import { t } from '../../i18n'

interface Props {
  onOpen: () => void
}

export default function LanButton({ onOpen }: Props) {
  const { status } = useLanServer()
  const onlineCount = status.devices.length

  const title = !status.running
    ? t('LAN sharing (service off)')
    : onlineCount > 0
    ? t('LAN sharing: {0} connected devices', String(onlineCount))
    : t('LAN sharing: scan QR code to connect a phone')

  return (
    <button
      type="button"
      title={title}
      onClick={onOpen}
      className="relative flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition-all hover:bg-line/60 hover:text-ink"
    >
      <Smartphone size={15} className={status.running && onlineCount > 0 ? 'text-sky-500' : ''} />

      {/* Online indicator dot */}
      {status.running && (
        <span className="pointer-events-none absolute right-1.5 top-1.5 flex h-2 w-2">
          {onlineCount > 0 && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
          )}
          <span
            className={`relative inline-flex h-2 w-2 rounded-full ring-2 ring-card ${
              onlineCount > 0 ? 'bg-emerald-500' : 'bg-sky-400'
            }`}
          />
        </span>
      )}
    </button>
  )
}
