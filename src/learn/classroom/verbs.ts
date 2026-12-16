/**
 * Single runtime source of truth for the classroom action.verb whitelist.
 *
 * VisualVerb (types.ts) is the compile-time type; validation (audit.ts), self-healing
 * (sanitizer.ts), sandbox verbs(), and ActionCompiler routing all take it from here — the four
 * sides always share one table, instead of each writing its own copy.
 *
 * The two systems stay strictly separate:
 * - This is **action.verb**: scheduled item by item on the timeline (LessonScheduler), split
 *   into state verbs and animation verbs;
 * - data-anim (BUILTIN_ANIMATIONS in registry.ts): plays once on scene-switch mount, not
 *   timeline-controlled. Registry names are also one source of animation verbs (pulse is the
 *   exception, see the ANIME_ACTION_VERBS comment).
 */
import { BUILTIN_ANIMATIONS } from './registry'
import { listPluginClassroomActions } from './pluginRegistry'

export interface VerbInfo {
  verb: string
  desc: string
}

/** State verbs: ActionCompiler.applyFinalState applies the final state (replayable via seek) */
export const STATE_VERBS: VerbInfo[] = [
  { verb: 'appear', desc: '移除 data-hidden，淡入并轻微浮升——唤醒初始隐藏元素的稳健标配' },
  { verb: 'disappear', desc: '淡出并标记 data-hidden' },
  { verb: 'highlight', desc: '添加高亮发光框（params.color 自定义强调色）' },
  { verb: 'unhighlight', desc: '移除高亮发光框' },
  { verb: 'dimOthers', desc: '舞台聚光：聚焦 target，同级兄弟元素压暗并柔化景深' },
  { verb: 'resetFocus', desc: '恢复同级兄弟元素透明度与清晰度' },
  { verb: 'move', desc: '相对当前位置平滑位移（params.x / y，1920×1080 像素系）' },
  { verb: 'scale', desc: '平滑缩放至指定倍率（params.scale）' },
  { verb: 'drawSvg', desc: 'SVG 描边绘制动画（也能唤醒 data-hidden）' },
  { verb: 'updateText', desc: '平滑更新目标元素文本（params.text）' },
  { verb: 'pulse', desc: '原地轻微缩放脉冲一次，结束后恢复原状' },
]

/** One-line description per animation verb (keys aligned with registry's BUILTIN_ANIMATIONS + 'animate') */
const ANIME_VERB_DESC: Record<string, string> = {
  animate: '通用动画动词，由 params.animation 指定预设名',
  riseIn: '晨雾浮升入场（沉稳高级的首选揭晓）',
  popIn: '克制弹簧微弹入场',
  zoomIn: '光学推镜聚焦放大',
  blurIn: '电影景深虚化变焦入场',
  unfold: '书卷纵展开场（绝配步骤与定理）',
  stamp: '朱印落定定音（自带落印音效，绝配结论与 Q.E.D.）',
  slideInLeft: '自左丝滑驶入',
  slideInRight: '自右丝滑驶入',
  slideInTop: '自上落位降临',
  slideInBottom: '自下稳步浮现',
  spotlight: '舞台追光抬升聚焦',
  shimmer: '流光斜扫过卡片表面',
  ripple: '同心涟漪光环聚焦',
  glow: '呼吸光晕泛起',
  heartbeat: '双重深沉心跳律动',
  float: '云端轻柔浮动',
  bounce: '重力物理回弹',
  swing: '顶支点物理钟摆摇曳',
  wobble: '俏皮阻尼微晃',
  jello: '软体果冻切变弹性',
  rubberBand: '橡皮筋张力弹缩',
  shake: '纠错阻尼左右震颤（适合误区警示）',
  flash: '警戒双闪信号',
  tada: '礼花欢庆绽放（自带证毕和弦音效）',
  rotate: '360 度圆周平滑旋转',
  flip: '1200px 景深 3D 立体翻面',
  countUp: '数字步进滚动递增（params.end / start / prefix / suffix，自带算珠音）',
  typewriter: '打字机板书逐字显现（自带落笔键入音）',
}

/**
 * Set of verbs that can wake elements hidden by data-hidden (single source: shared by audit.ts
 * and sanitizer.ts)
 */
export const WAKING_VERBS: ReadonlySet<string> = new Set([
  'appear',
  'drawSvg',
  'riseIn',
  'popIn',
  'zoomIn',
  'blurIn',
  'unfold',
  'stamp',
  'slideInLeft',
  'slideInRight',
  'slideInTop',
  'slideInBottom',
  'flip',
  'bounce',
  'tada',
  'animate',
])

/**
 * action.verb going through the anime.js channel: 'animate' + one-shot entrance effects from
 * the registry. pulse is the exception — it is a state verb (single pulse goes through
 * applyFinalState); the registry's pulse is only the looping form of data-anim, not routed as
 * an action.verb.
 */
export const ANIME_ACTION_VERBS: ReadonlySet<string> = new Set([
  'animate',
  ...BUILTIN_ANIMATIONS.map((d) => d.verb).filter((v) => v !== 'pulse'),
])

/** Full action.verb whitelist (state ∪ animation ∪ plugin actions) — shared by validation and verbs() */
export const VISUAL_VERB_WHITELIST: Set<string> = new Set([
  ...STATE_VERBS.map((v) => v.verb),
  ...ANIME_ACTION_VERBS,
])

/** Custom action verbs registered by plugins; removed from here on unmount, and audit immediately restores the original whitelist. */
export function addPluginActionVerb(verb: string): void {
  const clean = verb.trim()
  if (clean) VISUAL_VERB_WHITELIST.add(clean)
}

export function removePluginActionVerb(verb: string): void {
  const clean = verb.trim()
  if (clean) VISUAL_VERB_WHITELIST.delete(clean)
}

/** verbs() reply: two tables, each with a one-line purpose */
export function verbCatalog(): { state: VerbInfo[]; anime: VerbInfo[] } {
  return {
    state: STATE_VERBS,
    anime: [
      ...[...ANIME_ACTION_VERBS]
        .sort()
        .map((v) => ({ verb: v, desc: ANIME_VERB_DESC[v] ?? '自定义动效（api.classroom.animations() 查详情）' })),
      ...listPluginClassroomActions().map((action) => ({
        verb: action.verb,
        desc: action.description ?? '插件注册的课堂动作',
      })),
    ],
  }
}
