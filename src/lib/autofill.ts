/**
 * Disable autocomplete from browsers and password managers.
 *
 * This app is a local-first study notes tool: nicknames, background, and API keys all
 * belong only to this machine. The browser saving them as 'form history' and popping
 * dropdown suggestions only gets in the way — for API keys in particular, password
 * managers may also fill the login password into the key field.
 *
 * Vendors don't share one switch, so several layers are stacked here; the props can be
 * spread straight onto input/textarea:
 * - `autoComplete="off"`: standard form; Chrome honors it on ordinary text boxes;
 * - `autoComplete="new-password"`: on password boxes Chrome ignores `off`, while
 *   `new-password` means 'this is a fresh password' — the browser won't fill a stored
 *   password or prompt to save one, which fits API key fields;
 * - `data-1p-ignore` / `data-lpignore`: ignore markers for 1Password and LastPass;
 * - `data-form-type="other"`: tell password managers this is not a login form.
 */

/** Ordinary text input: remember nothing and don't suggest previously entered values */
export const NO_AUTOFILL = {
  autoComplete: 'off',
} as const

/** Key / token input: don't fill a stored password and don't prompt to save one */
export const NO_AUTOFILL_SECRET = {
  autoComplete: 'new-password',
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-form-type': 'other',
} as const
