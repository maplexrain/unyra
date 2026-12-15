/**
 * Global settings group to the right of the group composer: provider / model / thinking level
 * and voice input.
 *
 * Strategy no longer has a global version: the group chat faces multiple agents, so the
 * composer keeps only global model controls and voice; per-agent role / work strategy is
 * switched in that conversation's own composer (see StrategyPicker).
 */
import type { VoiceSink } from '../../../lib/voice/session'
import ModelPicker from '../ModelPicker'
import MicButton from './MicButton'

export function GroupComposerTools({
  active,
  makeSink,
}: {
  active: boolean
  makeSink: () => VoiceSink | null
}) {
  return (
    <div data-group-composer-tools className="flex min-w-0 items-center gap-0.5">
      <ModelPicker onChanged={() => {}} />
      <MicButton active={active} makeSink={makeSink} />
    </div>
  )
}
