/**
 * **Catalog and resolution** for agent avatars (pure data; the component is in
 * AgentAvatarGlyph.tsx): the agent/agentProfile catalog only stores id and display name,
 * and the visible elements of the two avatar kinds are resolved here — **turtle images**
 * (webp under src/assets/agents, the default look of normalized agents) and lucide icons
 * (the minimal alternative switchable in settings).
 */

import {
  BookOpen,
  Bot,
  Brain,
  Compass,
  FlaskConical,
  GraduationCap,
  MessageSquare,
  Palette,
  Route,
  Sparkles,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import turtleDispatcher from '../../../assets/agents/turtle-dispatcher.webp'
import turtleTutor from '../../../assets/agents/turtle-tutor.webp'
import turtleExaminer from '../../../assets/agents/turtle-examiner.webp'
import turtleDesigner from '../../../assets/agents/turtle-designer.webp'

export const AGENT_AVATAR_ICONS: Record<string, LucideIcon> = {
  chat: MessageSquare,
  grad: GraduationCap,
  bot: Bot,
  book: BookOpen,
  flask: FlaskConical,
  compass: Compass,
  spark: Sparkles,
  brain: Brain,
  wrench: Wrench,
  palette: Palette,
  route: Route,
  nvwa: Sparkles,
}

/** Turtle avatars (image assets): id → bundled image URL (Vite import, covered by CSP img-src 'self') */
export const AGENT_AVATAR_IMAGES: Record<string, string> = {
  'turtle-dispatcher': turtleDispatcher,
  'turtle-tutor': turtleTutor,
  'turtle-examiner': turtleExaminer,
  'turtle-designer': turtleDesigner,
}

/** Avatar id → icon; an unrecognized id falls back to fallback (default voice icon) */
export function agentAvatarIcon(avatarId: string | undefined, fallback: LucideIcon): LucideIcon {
  if (!avatarId) return fallback
  return AGENT_AVATAR_ICONS[avatarId] ?? fallback
}

/** Avatar id → turtle image URL; returns undefined for non-image avatars */
export function agentAvatarImage(avatarId: string | undefined): string | undefined {
  return avatarId ? AGENT_AVATAR_IMAGES[avatarId] : undefined
}
