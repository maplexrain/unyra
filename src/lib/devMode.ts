/**
 * Developer mode: a hidden entry in the settings window.
 *
 * Triple-click the 'Settings' word at the top-left of the settings window to reveal a 'Developer'
 * tab; that tab unlocks with a passphrase, and the unlocked state is recorded in localStorage — the
 * next time settings opens the tab is already there, no need to click three times again.
 *
 * The passphrase **never appears in plaintext anywhere**:
 * - The code only holds its SHA-256 digest; verification folds the user's input to the same digest
 *   and compares digests;
 * - localStorage stores that digest (the unlock credential), not the passphrase itself.
 *
 * This is a door against accidental taps and casual opening, not a cryptographic security boundary:
 * anyone who can read this machine's code can read the digest. To actually protect against someone,
 * the check must move into the main process and pair with the system keychain.
 */

/** localStorage key for the unlock credential: the value is the passphrase digest */
const UNLOCK_KEY = 'moji:dev:unlock'

/**
 * SHA-256 digest of the passphrase (hex). Plaintext never enters the code or the store —
 * only an irreversible digest lives here; changing the passphrase means swapping this line.
 */
const DEV_PASSWORD_HASH = '81520fb634e043a2d2f458b66b7d306259565a2aa33d678f2d0ee791fcf4fd8e'

/* ---------- SHA-256 ---------- */

/** Rotate right; JS bitwise ops are 32-bit signed, so normalize to unsigned with >>> 0 throughout */
const rotr = (x: number, n: number): number => ((x >>> n) | (x << (32 - n))) >>> 0

/** Round constants: the leading 32 bits of the fractional parts of the first 64 prime cube roots (FIPS 180-4) */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

/**
 * SHA-256 digest of a string (lowercase hex).
 *
 * Built in-house rather than using crypto.subtle: the latter is async and requires a secure context;
 * a local check that must produce a result on one tap should not carry those two conditions; a pure
 * function also makes it easy to run tests directly in Node and compare answers.
 */
export function sha256Hex(input: string): string {
  const data = new TextEncoder().encode(input)
  const bitLen = data.length * 8

  // Padding: append one 1 bit, then zeros to 56 (mod 64), finally write the bit length in 8 bytes big-endian
  const padded = new Uint8Array((((data.length + 8) >> 6) << 6) + 64)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(padded.length - 4, bitLen >>> 0, false)

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  const w = new Uint32Array(64)

  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]
      const y = w[i - 2]
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h[0]
    let b = h[1]
    let c = h[2]
    let d = h[3]
    let e = h[4]
    let f = h[5]
    let g = h[6]
    let hh = h[7]

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0

      hh = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }

    h[0] = (h[0] + a) >>> 0
    h[1] = (h[1] + b) >>> 0
    h[2] = (h[2] + c) >>> 0
    h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0
    h[5] = (h[5] + f) >>> 0
    h[6] = (h[6] + g) >>> 0
    h[7] = (h[7] + hh) >>> 0
  }

  let out = ''
  for (let i = 0; i < 8; i++) out += h[i].toString(16).padStart(8, '0')
  return out
}

/* ---------- Unlock state ---------- */

/**
 * localStorage reads and writes are each wrapped in try: it throws in privacy mode, when the quota is
 * full, or when disabled by policy, and 'failing to remember the unlock state' costs at most one
 * extra tap per session — it must not take the settings panel down with it.
 */
function readStored(): string | null {
  try {
    return localStorage.getItem(UNLOCK_KEY)
  } catch {
    return null
  }
}

function writeStored(value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(UNLOCK_KEY)
    else localStorage.setItem(UNLOCK_KEY, value)
  } catch {
    // If it cannot be stored, that is fine: this session still counts as unlocked (see the return value of unlockDevMode)
  }
}

/**
 * Whether unlocked: compare the stored credential in localStorage with the digest.
 * Read synchronously, so it can be used directly for render-time conditionals.
 */
export function isDevUnlocked(): boolean {
  return readStored() === DEV_PASSWORD_HASH
}

/**
 * Exchange the passphrase for an unlock: fold the input to a digest and compare with the expected
 * one; on match, write the digest to localStorage. Returns whether it passed — callers use this to
 * show a 'wrong passphrase' prompt.
 */
export function unlockDevMode(input: string): boolean {
  if (sha256Hex(input) !== DEV_PASSWORD_HASH) return false
  writeStored(DEV_PASSWORD_HASH)
  return true
}
