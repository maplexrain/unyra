/**
 * 音视频来源插件 —— 插件管理器里通过 `unyra.registerMediaSource` 登记的一路来源。
 *
 * 应用本体零平台知识：视频学习页签只认契约（流 + 转录），具体平台
 * （B 站、播客站……）全部在 `{数据根}/plugins/{uuid}/main.tsx` 里。
 *
 * 派发顺序：match → resolve → 宿主统一归一（normalizeTranscript）与**时长对账**。
 * 插件只交「大致对」的东西，语义一致性由宿主集中收口。
 *
 * 插件拿到的唯一外部触手是 `UnyraApi`（见 lib/pluginApi）：网络走主进程通道，
 * 配置与私有数据在各插件自己的目录里。
 */
import { t } from '../i18n'
import { pluginApiOf, pluginMediaSources } from './plugins'
import type { PluginMediaSource, UnyraApi } from './pluginApi'
import { formatClock, normalizeTranscript } from '../video/transcript'
import type { Transcript, VideoSource } from '../video/types'

export type VideoPlugin = PluginMediaSource
export type VideoPluginCtx = UnyraApi

/** 已装载的音视频来源 */
export function videoSourcePlugins(): VideoPlugin[] {
  return pluginMediaSources()
}

/** 组装来源上下文：全局 API + 本次视频的 createFields 值。 */
function ctxOf(plugin: VideoPlugin, extra?: Record<string, string | number | boolean>): VideoPluginCtx {
  return pluginApiOf(plugin.pluginId, extra)
}

const NO_PLUGIN_HINT = () =>
  t('没有插件支持这个输入：{0}。音视频来源插件在「设置 → 插件」里安装并配置。')

/**
 * 字幕与视频的**时长对账**：字幕末段超出视频时长明显（余量 5 秒之外还超 10%）时
 * 判为平台侧错配，拒之门外。实测确实存在——B 站 AI 字幕给过一条 13:20 的转写，
 * 配的却是 7:39 的视频。脏字幕不进面板，transcriptError 带上两边的时长当证据。
 */
function vetTranscript(source: VideoSource): VideoSource {
  if (!source.transcript || !source.durationMs) return source
  const last = source.transcript.segments[source.transcript.segments.length - 1]
  if (!last) return source
  if (last.endMs > source.durationMs + 5_000 && last.endMs > source.durationMs * 1.1) {
    return {
      ...source,
      transcript: undefined,
      transcriptError: t(
        '字幕时间轴到 {0}，视频只有 {1}——平台侧字幕错配，已拦截不显示',
        formatClock(last.endMs),
        formatClock(source.durationMs),
      ),
    }
  }
  return source
}

/** 找出认领这个输入的来源；插件自己抛错只当不匹配（错误不外溢） */
export function matchVideoPlugin(input: string): { plugin: VideoPlugin; matched: { input: string } } | null {
  for (const plugin of videoSourcePlugins()) {
    try {
      const matched = plugin.match(input)
      if (matched) return { plugin, matched }
    } catch {
      continue
    }
  }
  return null
}

/** 解析一次：match → resolve → 归一校验 + 时长对账。错误原话原样上抛 */
export async function resolveVideoSource(
  input: string,
  fields?: Record<string, string | number | boolean>,
): Promise<VideoSource> {
  const hit = matchVideoPlugin(input)
  if (!hit) throw new Error(NO_PLUGIN_HINT().replace('{0}', input.slice(0, 80)))
  const source = await hit.plugin.resolve(ctxOf(hit.plugin, fields), hit.matched)
  const normalized = source.transcript
    ? { ...source, transcript: normalizeTranscript(source.transcript) }
    : source
  return vetTranscript(normalized)
}

/** 只取一份转录（合集批量导出用）：插件有专用路径走专用，没有就完整解析后挑 transcript */
export async function resolveVideoTranscript(
  input: string,
  fields?: Record<string, string | number | boolean>,
): Promise<Transcript> {
  const hit = matchVideoPlugin(input)
  if (!hit) throw new Error(NO_PLUGIN_HINT().replace('{0}', input.slice(0, 80)))
  const ctx = ctxOf(hit.plugin, fields)
  const transcript = hit.plugin.resolveTranscript
    ? await hit.plugin.resolveTranscript(ctx, hit.matched)
    : (await hit.plugin.resolve(ctx, hit.matched)).transcript
  if (!transcript) throw new Error(t('这条来源没有可用字幕'))
  return normalizeTranscript(transcript)
}
