/**
 * Channel badge: mark which tier this release belongs to (stable / preview).
 *
 * The only criterion is whether the version carries a prerelease suffix (vX.Y.Z-beta.N counts
 * as preview) — same source as the release side and the main process (see channelOfVersion in
 * electron/update-core.ts). This page **only displays**: which tier to accept and whether to
 * allow download are decided by the main process.
 *
 * Used in four places: Settings → Update (current version and found newer version), the top-bar
 * update-entry panel, and the update confirmation dialog.
 */

import { t } from '../../i18n'
import { isPrereleaseVersion } from '../../lib/update'

interface Props {
  version?: string
  /** sm for small spots like the top bar / status row; md for the settings page header */
  size?: 'sm' | 'md'
}

export default function ChannelBadge({ version, size = 'md' }: Props) {
  const beta = isPrereleaseVersion(version)
  const tone = beta
    ? 'border-warn/40 bg-warn/10 text-warn-deep'
    : 'border-ok/30 bg-ok/10 text-ok-deep'
  const dims = size === 'sm' ? 'px-1.5 py-0 text-[10px]' : 'px-2 py-0.5 text-[10.5px]'
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border font-medium ${dims} ${tone}`}
    >
      {beta ? t('Beta') : t('Stable')}
    </span>
  )
}
