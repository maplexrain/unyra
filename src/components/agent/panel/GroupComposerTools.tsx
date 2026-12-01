/**
 * 群聊输入框右侧的全局设置组：提供商 / 模型 / 思考等级与语音输入。
 *
 * 策略不再有全局版本：群聊同时面对多位 Agent，输入框只保留全局模型控件与语音；
 * 单个 Agent 的 role / work 策略在各自对话的输入框里切换（见 StrategyPicker）。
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
