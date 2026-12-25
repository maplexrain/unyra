/**
 * Renderer side of the mobile-chat bridge: receives `listChats / getMessages / sendMessage` RPC
 * requests from the main-process LinkServer and answers from the live Agent stores / dispatcher.
 */
import type {
  LinkChatListResponse,
  LinkChatRequest,
  LinkChatResponse,
  LinkChatSendResponse,
  LinkChatThreadResponse,
  LinkGoalListResponse,
  LinkGoalUpdateResponse,
  LinkGlossListResponse,
  LinkProfileListResponse,
  LinkProfileUpdateResponse,
  LinkAccountSwitchResponse,
  LinkResourceListResponse,
} from '../../../shared/link'
import { native } from '../../lib/native'
import { liveLearnStore, updateLiveLearnStore } from '../store/live'
import { readUserImage } from '../../lib/storage'
import { t } from '../../i18n'
import { buildChatList, buildThread } from './read'
import { sendMobileMessage } from './send'
import { applyGoalUpdate, listMobileGoals, mobileActiveGoalId, type GoalUpdateInput } from './goals'
import { listMobileGlosses } from './glosses'
import { listMobileResources, readMobileResource } from './resources'
import { getMobileProfileHandlers, sanitizeProfilePatch } from './profile'
import { cancelMobileAsk, submitMobileAsk } from './runtime'

let installed = false
let detach: (() => void) | null = null

function errorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  return typeof err === 'string' ? err : t('Desktop failed to handle the mobile request')
}

function chatIdFromParams(params: unknown): string {
  if (params && typeof params === 'object' && 'chatId' in params) {
    const value = (params as { chatId?: unknown }).chatId
    return typeof value === 'string' ? value : ''
  }
  return ''
}

function paramField(params: unknown, key: string): unknown {
  if (params && typeof params === 'object' && key in params) return (params as Record<string, unknown>)[key]
  return undefined
}

function stringField(params: unknown, key: string): string {
  const value = paramField(params, key)
  return typeof value === 'string' ? value : ''
}

const IMAGE_REL_PATTERN = /\.(png|jpe?g|webp|gif|bmp|avif)$/i

function assertSafeImageRel(rel: string): string {
  const clean = rel.trim()
  if (!clean || clean.length > 400 || clean.startsWith('/') || clean.includes('\\')) {
    throw new Error(t('Invalid image path'))
  }
  const segments = clean.split('/')
  if (segments.some((seg) => seg === '..' || seg === '.' || seg === '')) {
    throw new Error(t('Invalid image path'))
  }
  if (!IMAGE_REL_PATTERN.test(clean)) throw new Error(t('Unsupported image format'))
  return clean
}

async function handleRequest(req: LinkChatRequest): Promise<unknown> {
  if (req.method === 'listChats') {
    const store = liveLearnStore()
    const goalId = stringField(req.params, 'goalId').trim()
    const response: LinkChatListResponse = {
      ok: true,
      chats: store ? buildChatList(store, goalId || undefined) : [],
      desktopTime: Date.now(),
    }
    return response
  }

  if (req.method === 'getMessages') {
    const store = liveLearnStore()
    if (!store) throw new Error(t('Desktop learning data is not loaded yet'))
    const chatId = chatIdFromParams(req.params)
    if (!chatId) throw new Error(t('Missing chat identifier'))
    const sinceRaw = paramField(req.params, 'since')
    const since = typeof sinceRaw === 'number' && Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : undefined
    const beforeRaw = paramField(req.params, 'beforeId')
    const beforeId = typeof beforeRaw === 'string' && beforeRaw.trim() ? beforeRaw.trim() : undefined
    const limitRaw = paramField(req.params, 'limit')
    const limit =
      typeof limitRaw === 'number' && Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : undefined
    const response: LinkChatThreadResponse = {
      ok: true,
      thread: buildThread(store, chatId, since, { ...(beforeId ? { beforeId } : {}), ...(limit ? { limit } : {}) }),
    }
    return response
  }

  if (req.method === 'sendMessage') {
    const p = (req.params ?? {}) as {
      chatId?: unknown
      text?: unknown
      roleId?: unknown
      goalId?: unknown
      uploads?: unknown
    }
    const chatId = typeof p.chatId === 'string' ? p.chatId : ''
    const text = typeof p.text === 'string' ? p.text : ''
    if (!chatId) throw new Error(t('Missing chat identifier'))
    const outcome = await sendMobileMessage({
      chatId,
      text,
      ...(typeof p.roleId === 'string' ? { roleId: p.roleId } : {}),
      ...(typeof p.goalId === 'string' ? { goalId: p.goalId } : {}),
      ...(p.uploads !== undefined ? { uploads: p.uploads } : {}),
    })
    if (!outcome.ok) throw new Error(outcome.error || t('Failed to send message'))
    const response: LinkChatSendResponse = { ok: true, chatId, ts: outcome.ts ?? Date.now() }
    return response
  }

  if (req.method === 'answerAsk') {
    const askId = stringField(req.params, 'askId')
    const answers = paramField(req.params, 'answers')
    if (!askId || !Array.isArray(answers)) throw new Error(t('Invalid confirmation form data'))
    if (!submitMobileAsk(askId, answers)) throw new Error(t('This confirmation card expired or was already handled on the desktop'))
    return { ok: true }
  }

  if (req.method === 'cancelAsk') {
    const askId = stringField(req.params, 'askId')
    if (!askId) throw new Error(t('Invalid confirmation form data'))
    if (!cancelMobileAsk(askId)) throw new Error(t('This confirmation card expired or was already handled on the desktop'))
    return { ok: true }
  }

  if (req.method === 'getMedia') {
    const rel = assertSafeImageRel(stringField(req.params, 'rel'))
    const dataUrl = await readUserImage(rel)
    if (!dataUrl) throw new Error(t('Image is missing or no longer available'))
    return { ok: true, dataUrl }
  }

  if (req.method === 'listGoals') {
    const store = liveLearnStore()
    const response: LinkGoalListResponse = {
      ok: true,
      goals: store ? listMobileGoals(store) : [],
      activeGoalId: store ? mobileActiveGoalId(store) : null,
      desktopTime: Date.now(),
    }
    return response
  }

  if (req.method === 'updateGoal') {
    const p = (req.params ?? {}) as { goalId?: unknown; action?: unknown; title?: unknown }
    const action =
      p.action === 'create' || p.action === 'rename' || p.action === 'delete' ? p.action : null
    if (!action) throw new Error(t('Unsupported goal action'))
    const input: GoalUpdateInput = {
      goalId: typeof p.goalId === 'string' ? p.goalId : '',
      action,
      ...(typeof p.title === 'string' ? { title: p.title } : {}),
    }
    let outcome: ReturnType<typeof applyGoalUpdate> | null = null
    const committed = updateLiveLearnStore((store) => {
      const result = applyGoalUpdate(store, input)
      outcome = result
      return result.ok ? result.store : store
    })
    if (!committed) throw new Error(t('Desktop learning data is not loaded yet'))
    const finalOutcome = outcome as ReturnType<typeof applyGoalUpdate> | null
    if (!finalOutcome || !finalOutcome.ok) throw new Error(finalOutcome?.error || t('Goal action failed'))
    const latest = liveLearnStore() ?? finalOutcome.store
    const response: LinkGoalUpdateResponse = {
      ok: true,
      goals: listMobileGoals(latest),
      activeGoalId: mobileActiveGoalId(latest),
      ...(finalOutcome.createdGoalId ? { createdGoalId: finalOutcome.createdGoalId } : {}),
    }
    return response
  }

  if (req.method === 'listGlosses') {
    const store = liveLearnStore()
    if (!store) throw new Error(t('Desktop learning data is not loaded yet'))
    const goalId = stringField(req.params, 'goalId').trim()
    if (!goalId) throw new Error(t('Missing goal identifier'))
    if (!(store.goals ?? []).some((goal) => goal.id === goalId)) throw new Error(t('Desktop could not find this goal'))
    const response: LinkGlossListResponse = {
      ok: true,
      goalId,
      entries: listMobileGlosses(store, goalId),
      desktopTime: Date.now(),
    }
    return response
  }

  if (req.method === 'listResources') {
    const store = liveLearnStore()
    if (!store) throw new Error(t('Desktop learning data is not loaded yet'))
    const goalId = stringField(req.params, 'goalId').trim()
    if (!goalId) throw new Error(t('Missing goal identifier'))
    const goal = (store.goals ?? []).find((item) => item.id === goalId)
    if (!goal) throw new Error(t('Desktop could not find this goal'))
    const response: LinkResourceListResponse = {
      ok: true,
      goalId,
      goalTitle: goal.title || t('Untitled goal'),
      nodes: listMobileResources(store, goalId),
      desktopTime: Date.now(),
    }
    return response
  }

  if (req.method === 'readResource') {
    const store = liveLearnStore()
    if (!store) throw new Error(t('Desktop learning data is not loaded yet'))
    const goalId = stringField(req.params, 'goalId').trim()
    const nodeId = stringField(req.params, 'nodeId').trim()
    if (!goalId) throw new Error(t('Missing goal identifier'))
    if (!nodeId) throw new Error(t('Missing resource identifier'))
    return readMobileResource(store, goalId, nodeId)
  }

  if (req.method === 'listProfiles') {
    const handlers = getMobileProfileHandlers()
    if (!handlers) throw new Error(t('Desktop user profiles are not ready yet'))
    const data = await handlers.list()
    const response: LinkProfileListResponse = { ok: true, ...data }
    return response
  }

  if (req.method === 'updateProfile') {
    const handlers = getMobileProfileHandlers()
    if (!handlers) throw new Error(t('Desktop user profiles are not ready yet'))
    const userId = stringField(req.params, 'userId')
    if (!userId) throw new Error(t('Missing user identifier'))
    const patch = sanitizeProfilePatch(paramField(req.params, 'patch'))
    const result = await handlers.update(userId, patch)
    const response: LinkProfileUpdateResponse = { ok: true, ...result }
    return response
  }

  if (req.method === 'switchUser') {
    const handlers = getMobileProfileHandlers()
    if (!handlers) throw new Error(t('Desktop user profiles are not ready yet'))
    const userId = stringField(req.params, 'userId')
    if (!userId) throw new Error(t('Missing user identifier'))
    const activeUserId = await handlers.switchUser(userId)
    const response: LinkAccountSwitchResponse = { ok: true, activeUserId }
    return response
  }

  throw new Error(t('Unknown chat request type'))
}

export function installMobileChatBridge(): () => void {
  if (installed) return detach ?? (() => {})
  const chat = native().link?.chat
  if (!chat) return () => {}
  installed = true
  const off = chat.onRequest((req) => {
    void (async () => {
      let response: LinkChatResponse
      try {
        const data = await handleRequest(req)
        response = { id: req.id, ok: true, data }
      } catch (err) {
        response = { id: req.id, ok: false, error: errorText(err) }
      }
      try {
        await chat.respond(response)
      } catch (err) {
        console.warn('[mobile-chat] failed to answer link chat request', err)
      }
    })()
  })
  const cleanup = (): void => {
    try {
      off()
    } catch {
      // ignore
    }
    installed = false
    detach = null
  }
  detach = cleanup
  window.addEventListener('beforeunload', cleanup, { once: true })
  return cleanup
}