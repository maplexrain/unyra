/**
 * Contract for desktop ↔ mobile LAN link pairing and authenticated requests.
 *
 * Discovery and pairing happen over a WebSocket presence channel; no user data is accepted there
 * beyond the device announcement and the one-time 4-digit pairing code. Every request that reads
 * desktop data requires the bearer token issued after a successful pairing.
 */

export const LINK_PROTOCOL = 'unyra-link/1'
export const LINK_DEFAULT_PORT = 51910
export const LINK_PAIR_CODE_TTL_MS = 120_000
export const LINK_PAIR_MAX_ATTEMPTS = 5
export const LINK_PAIR_QR_TTL_MS = 300_000

export type LinkDevicePlatform = 'ios' | 'android' | 'web' | 'windows' | 'macos' | 'linux' | 'unknown'

/** A mobile device currently exposing itself on the LAN through a presence socket */
export interface LinkPresenceDevice {
  deviceId: string
  name: string
  platform: LinkDevicePlatform
  model?: string
  ip: string
  exposedAt: number
  lastSeenAt: number
  /** Present token on the presence announce matched a paired device */
  paired: boolean
}

/** Persisted paired device (tokenHash stays in the main process) */
export interface LinkPairedDevice {
  deviceId: string
  name: string
  platform: LinkDevicePlatform
  ip: string
  pairedAt: number
  lastSeenAt?: number
}

export type LinkPairingState = 'waiting' | 'paired' | 'expired' | 'failed'

export interface LinkPairingInfo {
  sessionId: string
  deviceId: string
  deviceName: string
  /** 4-digit code shown on the desktop only; never sent to the mobile before verification */
  code: string
  createdAt: number
  expiresAt: number
  attemptsLeft: number
  state: LinkPairingState
  error?: string
}

export interface LinkServerStatus {
  running: boolean
  port: number
  ips: string[]
  primaryIp: string
  serverId: string
  serverName: string
  version: string
  protocol: string
  devices: LinkPresenceDevice[]
  pairedDevices: LinkPairedDevice[]
  pairing: LinkPairingInfo | null
  /** Short-lived QR payload the mobile app scans from its home header */
  pairQr?: LinkPairQrInfo
  error?: string
}

export interface LinkPairQrInfo {
  /** `unyra://pair?host=...&port=...&token=...` consumed by the mobile scanner */
  url: string
  expiresAt: number
}

export interface LinkPairQrScanResponse {
  ok: true
  token: string
  desktop: LinkDesktopInfo
  deviceId: string
  pairedAt: number
}

export interface LinkPairingStartResult {
  ok: boolean
  session?: LinkPairingInfo
  error?: string
}

export interface LinkDesktopInfo {
  id: string
  name: string
  version: string
}

/** Public handshake payload returned by GET /api/link/info (no secrets) */
export interface LinkServerInfo {
  ok: true
  protocol: string
  serverId: string
  serverName: string
  version: string
}

/** WebSocket messages sent by the mobile client on /ws/presence */
export type LinkPresenceClientMessage =
  | {
      type: 'presence_announce'
      protocol: string
      deviceId: string
      deviceName: string
      platform?: string
      model?: string
      appVersion?: string
      /** Optional: lets a previously paired device be recognized without a separate HTTP call */
      token?: string
    }
  | { type: 'presence_ping'; t?: number }
  | { type: 'pairing_verify'; sessionId: string; code: string }
  | { type: 'pairing_cancel'; sessionId?: string }
  | { type: 'unpair'; token?: string }

/** WebSocket messages pushed by the desktop on /ws/presence */
export type LinkPresenceServerMessage =
  | {
      type: 'presence_ack'
      protocol: string
      serverId: string
      serverName: string
      serverVersion: string
      paired: boolean
    }
  | { type: 'presence_pong'; t?: number }
  | { type: 'pairing_request'; sessionId: string; desktopName: string; expiresAt: number }
  | {
      type: 'pairing_result'
      sessionId: string
      ok: true
      token: string
      desktop: LinkDesktopInfo
      deviceId: string
      pairedAt: number
    }
  | {
      type: 'pairing_result'
      sessionId: string
      ok: false
      error: string
      code:
        | 'invalid_code'
        | 'expired'
        | 'too_many_attempts'
        | 'unknown_session'
        | 'device_mismatch'
        | 'bad_request'
      attemptsLeft?: number
    }
  | { type: 'pairing_expired'; sessionId: string }
  | { type: 'unpaired'; ok: boolean }

/** Authenticated response of GET /api/link/me */
export interface LinkMeResponse {
  ok: true
  desktop: LinkDesktopInfo
  device: { id: string; name: string; platform: LinkDevicePlatform }
  pairedAt: number
}

/** Authenticated response of POST /api/link/ping */
export interface LinkPingResponse {
  ok: true
  pong: true
  echo: string
  desktopName: string
  serverTime: number
}

/* ---------- Mobile chat sync (desktop agents run on the PC, mobile only lists/sends) ---------- */

export type LinkChatKind = 'group' | 'private'

export interface LinkChatSummary {
  /** `group:<goalId>` or `private:<conversationId>` */
  id: string
  kind: LinkChatKind
  title: string
  goalId: string
  goalTitle: string
  /** Private chat: role / external agent id */
  roleId?: string
  /** Private chat: desktop conversation id */
  conversationId?: string
  /** Private chat: avatar id from the desktop roster */
  avatarId?: string
  /** Group chat: avatar ids of the first members (2x2 composite avatar) */
  memberAvatarIds?: string[]
  /** Group chat: number of available agent members */
  memberCount?: number
  preview: string
  previewSender?: string
  lastMessageAt: number
  /** Total persisted messages, used by mobile to compute local unread counts */
  messageCount: number
  running: boolean
}

export interface LinkChatImage {
  id: string
  /** User-scoped storage path fetched on demand through GET /api/link/media?rel=... */
  rel: string
  name: string
  mime: string
  bytes: number
  width?: number
  height?: number
}

export interface LinkChatFile {
  name: string
  bytes: number
  chars?: number
  binary?: boolean
  truncated?: boolean
}

export type LinkChatMessageKind = 'text' | 'setting' | 'ask' | 'delivery'

export type LinkChatAskQuestionType = 'single' | 'multiple' | 'short' | 'slider' | 'dual_slider' | 'upload'

export interface LinkChatAskOption {
  id: string
  label: string
}

export interface LinkChatAskQuestion {
  id: string
  type: LinkChatAskQuestionType
  prompt: string
  options: LinkChatAskOption[]
  when?: { id: string; oneOf: string[] } | null
  min?: number
  max?: number
  step?: number
  unit?: string
  defaultValue?: number | [number, number]
  accept?: string
  multipleFiles?: boolean
  maxSizeMb?: number
}

export interface LinkChatAskAnswer {
  id: string
  type: LinkChatAskQuestionType
  prompt: string
  picked?: string[]
  pickedIds?: string[]
  other?: string
  text?: string
  value?: number
  rangeValue?: [number, number]
  files?: Array<{ name: string; size: number; type: string }>
}

/** Structured ask form snapshot for rich mobile rendering */
export interface LinkChatAsk {
  id: string
  title: string
  questions: LinkChatAskQuestion[]
  status: 'pending' | 'answered' | 'cancelled' | 'expired'
  expiresAt?: number
  openedAt?: number
  settledAt?: number
  answers?: LinkChatAskAnswer[]
}

export interface LinkChatMessage {
  id: string
  sender: 'user' | 'agent' | 'system'
  senderId: string
  senderName: string
  roleId?: string
  /** Desktop roster avatar id for agent senders */
  avatarId?: string
  ts: number
  kind: LinkChatMessageKind
  /** Short body shown in the bubble */
  text: string
  /** Optional detailed body (brief/detail separator) or quoted context */
  detail?: string
  /** Card header (setting module title / ask title / delivery title) */
  title?: string
  /** Card badge text, e.g. 设置变更 / 需要确认 / 工作交付 */
  badge?: string
  status?: 'pending' | 'applied' | 'failed' | 'answered' | 'cancelled' | 'expired'
  /** Structured ask payload (mobile renders the full question/option layout) */
  ask?: LinkChatAsk
  images?: LinkChatImage[]
  files?: LinkChatFile[]
  suggestions?: string[]
  delivery?: {
    files: Array<{ path: string; action: string; note?: string }>
    sources: Array<{ title: string; url: string }>
  }
  extra?: { title: string; text: string; format?: 'text' | 'markdown' | 'json' }
  /** Live in-flight assistant reply (only present in thread responses) */
  streaming?: boolean
}

export interface LinkChatThread {
  chatId: string
  kind: LinkChatKind
  title: string
  messages: LinkChatMessage[]
  running: boolean
  streamingText?: string
  updatedAt: number
  /** True when older history exists before the first message in this page (paged thread loads). */
  hasMore?: boolean
}

export interface LinkChatListResponse {
  ok: true
  chats: LinkChatSummary[]
  desktopTime: number
}

export interface LinkChatThreadResponse {
  ok: true
  thread: LinkChatThread
}

export interface LinkChatSendResponse {
  ok: true
  chatId: string
  ts: number
}

/* ---------- Mobile goals management (selected target scope) ---------- */

export interface LinkChatUpload {
  name: string
  mime: string
  size: number
  /** Base64-encoded file bytes (no data: prefix) */
  base64: string
}

export interface LinkGoalSummary {
  id: string
  title: string
  question?: string
  createdAt: number
  updatedAt: number
  nodeCount: number
  active: boolean
}

export interface LinkGoalListResponse {
  ok: true
  goals: LinkGoalSummary[]
  activeGoalId: string | null
  desktopTime: number
}

export interface LinkGoalUpdateResponse {
  ok: true
  goals: LinkGoalSummary[]
  activeGoalId: string | null
  createdGoalId?: string
}

/* ---------- Mobile gloss / knowledge base sync (entries under the selected goal) ---------- */

export type LinkGlossKind = 'word' | 'sentence'
export type LinkGlossSource = 'ai' | 'manual'

export interface LinkGlossTurn {
  role: 'user' | 'assistant'
  content: string
  at: number
}

export interface LinkGloss {
  id: string
  body: string
  kind: LinkGlossKind
  source: LinkGlossSource
  createdAt?: number
  thread: LinkGlossTurn[]
}

export interface LinkGlossEntry {
  id: string
  term: string
  annotationId: string
  sourceNodeId?: string
  sourceTitle?: string
  createdAt: number
  updatedAt: number
  /** Gloss currently shown on the marker (primary gloss / first gloss fallback) */
  primaryGlossId?: string
  glosses: LinkGloss[]
}

export interface LinkGlossListResponse {
  ok: true
  goalId: string
  entries: LinkGlossEntry[]
  desktopTime: number
}

/* ---------- Mobile profile / user switching ---------- */

export type LinkProfileGender = 'male' | 'female' | 'other' | 'undisclosed'

export interface LinkUserProfileDto {
  id: string
  nickname: string
  age: number | null
  gender: LinkProfileGender
  language: string
  education: string
  major: string
  role: string
  experience: string
  skills: string
  /** Resolved avatar URL (desktop asset reads into a data URL; external links pass through) */
  avatar?: string | null
}

export interface LinkProfileListResponse {
  ok: true
  activeUserId: string | null
  profiles: LinkUserProfileDto[]
}

export interface LinkProfileUpdateResponse {
  ok: true
  profile: LinkUserProfileDto
  activeUserId: string | null
}

export interface LinkAccountSwitchResponse {
  ok: true
  activeUserId: string | null
}

/* ---------- Mobile resource browser (topology tree + readable document bodies) ---------- */

/** How the mobile reader renders a resource body; absent on a node means "not readable on mobile" */
export type LinkResourceFormat = 'markdown' | 'text' | 'tex' | 'docx' | 'html'

export interface LinkResourceNode {
  id: string
  /** Upstream node in the topology graph; null = a root card of this goal */
  parentId: string | null
  /** Node kind: doc / file / web / video / exam / classroom / directory / group / superdoc */
  kind: string
  title: string
  /** Lower-case extension of a file-backed node (md / tex / txt / docx / pdf …) */
  ext?: string
  /** Present when the mobile document viewer can open this node */
  format?: LinkResourceFormat
  bytes?: number
  updatedAt: number
  childCount: number
  /** One-line kind-specific hint under the title (knowledge points, site host, file size…) */
  subtitle?: string
  /** Web node address; the mobile app opens it in the system browser */
  url?: string
}

export interface LinkResourceListResponse {
  ok: true
  goalId: string
  goalTitle: string
  nodes: LinkResourceNode[]
  desktopTime: number
}

export interface LinkResourceContentResponse {
  ok: true
  nodeId: string
  title: string
  format: LinkResourceFormat
  text: string
  /** Body was longer than the mobile read cap and got cut */
  truncated?: boolean
  desktopTime: number
}

export type LinkChatRequestMethod =
  | 'listChats'
  | 'getMessages'
  | 'sendMessage'
  | 'answerAsk'
  | 'cancelAsk'
  | 'getMedia'
  | 'listGoals'
  | 'updateGoal'
  | 'listGlosses'
  | 'listProfiles'
  | 'updateProfile'
  | 'switchUser'
  | 'listResources'
  | 'readResource'

/** Main process → renderer request used to reach the mounted desktop agent runtime */
export interface LinkChatRequest {
  id: string
  method: LinkChatRequestMethod
  params?: unknown
}

export interface LinkChatResponse {
  id: string
  ok: boolean
  data?: unknown
  error?: string
}

/** Registered on LinkServer by the Electron main process; forwards to the renderer bridge */
export interface LinkChatProvider {
  request(method: LinkChatRequestMethod, params?: unknown): Promise<unknown>
}