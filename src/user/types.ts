/**
 * User and user profile.
 *
 * Currently pure-local (see store.ts), but the types and repository interface (api.ts) are
 * deliberately storage-agnostic: when the account system arrives, only a different UserRepo
 * implementation is swapped in, and the upper layer does not change.
 *
 * Profile fields fall into two classes:
 * - Display (avatar): UI-only, **never enters the model context** (it is just a few-character
 *   URL now, but the semantics are unchanged: the mentor does not need to know what you look
 *   like).
 * - Everything else (nickname / age / gender / language / education / background / current role
 *   / work experience / skills): the mentor **fetches these itself when needed** via
 *   api.userInfo.get() (see profileForModel in user/fields). They are no longer concatenated
 *   into the system prompt: editing the profile invalidates that whole prefix, and most turns
 *   do not need the profile at all.
 */

export type Gender = 'male' | 'female' | 'other' | 'undisclosed'

export interface UserProfile {
  /**
   * Avatar: a **URL** (see below); an empty string means the text avatar generated from the
   * nickname's first character.
   *
   * Two forms:
   * - `asset:avatar-file.png` — the uploaded image lands under `{user}/assets/`, and the field
   *   records only this name (see user/assets and user/avatar); UserAvatar reads it into a data
   *   URL at display time.
   * - `https://…` — external-link avatar, handed straight to `<img src>`.
   *
   * **Never put base64 here**: a 256KB data URL forces user.yaml to be parsed in full on every
   * launch, and the avatar is a display-only thing, so there is no reason to stuff bytes into the
   * profile (original requirement: 'no longer use base64, because it is too large; the avatar
   * field may only use a URL'). normalizeAvatar drops all `data:`, and length is also capped
   * under AVATAR_MAX_URL — two gates of the same discipline.
   */
  avatar: string
  nickname: string
  /** null when unfilled, to avoid faking a value with 0 or '' */
  age: number | null
  gender: Gender
  /** Primary language: decides which language the AI uses to explain */
  language: string
  /** Education level, e.g. 'bachelor', 'master' */
  education: string
  /** Academic / professional background, e.g. 'computer science' */
  major: string
  /** Current role, e.g. 'student', 'backend engineer' */
  role: string
  /** Work experience: free-form description */
  experience: string
  /** Skills: free-form, comma-separated */
  skills: string
}

export interface User {
  id: string
  profile: UserProfile
  createdAt: number
  updatedAt: number
}

export const GENDER_LABEL: Record<Gender, string> = {
  male: 'Male',
  female: 'Female',
  other: 'Other',
  undisclosed: 'Prefer not to say',
}

export const GENDER_OPTIONS: Gender[] = ['male', 'female', 'other', 'undisclosed']

/** Education level candidates: provided via datalist; free-form entry allowed */
export const EDUCATION_OPTIONS = ['Junior high or below', 'High school', 'Vocational / technical school', 'Associate degree', 'Undergraduate', 'Masters', 'Doctorate']

/** Current role candidates: provided via datalist; free-form entry allowed */
export const ROLE_OPTIONS = [
  'Student',
  'New graduate',
  'Teacher',
  'Researcher',
  'Engineer',
  'Product manager',
  'Designer',
  'Manager',
  'Freelancer',
  'Switching careers',
]

/** Language candidates: provided via datalist; free-form entry allowed */
export const LANGUAGE_OPTIONS = ['Chinese', 'English', 'Japanese', '한국어', 'Français', 'Deutsch', 'Español']

/**
 * Size cap for the compressed avatar image (the file written into `assets/`).
 *
 * It limits the **image on disk**, unrelated to the profile field — the field holds only a
 * few-character URL.
 */
export const AVATAR_MAX_BYTES = 256 * 1024

/**
 * Length cap for the avatar field (characters).
 *
 * 255 is a familiar limit (varchar(255) in databases) and generous enough for a URL: the
 * built-in form `asset:avatar-1730000000000.png` is ~thirty characters, and long external
 * links fit too. Its more practical use is **catching base64**: a 256KB avatar base64 is over
 * 300k characters, so the 255 cap blocks it once by length (the `data:` prefix has its own
 * dedicated gate, see normalizeAvatar).
 */
export const AVATAR_MAX_URL = 255

export function emptyProfile(): UserProfile {
  return {
    avatar: '',
    nickname: '',
    age: null,
    gender: 'undisclosed',
    language: '',
    education: '',
    major: '',
    role: '',
    experience: '',
    skills: '',
  }
}

export function makeUser(profile?: Partial<UserProfile>, id?: string): User {
  const now = Date.now()
  return {
    id: id ?? crypto.randomUUID(),
    profile: { ...emptyProfile(), ...profile },
    createdAt: now,
    updatedAt: now,
  }
}
