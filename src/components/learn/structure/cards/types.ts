/**
 * 卡片渲染件的共享类型：内联编辑目标项时的那点状态（卡片 uuid、条目 slotKey、输入文本）。
 * 状态本身由宿主 StructureCanvas 持有，这里只是让 cards/ 下的各 body 认同一份形状。
 */

export interface SlotEditState {
  uuid: string
  slotKey: string
  text: string
}
