/**
 * Rewrite fractional powers in function expressions.
 *
 * Why this module exists: ```plot in docs defaults to function-plot's **interval sampler**
 * (interval-arithmetic-eval), which cannot handle fractional powers like `x^(1/3)`. It ends
 * up in interval-arithmetic's pow, which only accepts integer exponents; on 1/3 it
 * console.warns "power is not an integer, you should use nth-root instead" and returns the
 * **empty set**.
 *
 * The harm is more than log spam (one draw warns once per sampled interval; a 640-wide chart
 * is about 1280 lines): in the sampler the empty set means 'this segment of the function is
 * undefined', so **the whole curve draws no point at all**. The `1.25-x+x^(1/3)` chart in the
 * user's doc was therefore empty.
 *
 * The library itself gives the answer in the warning (use nth-root), and that is what we do:
 *   x^(1/3)  → nthRoot(x,3)
 *   x^(2/3)  → nthRoot(x,3)^(2)
 *   x^(-1/3) → nthRoot(x,3)^(-1)
 * nthRoot is implemented in both sampling paths (interval library and built-in-math-eval),
 * and odd roots support negatives, so the rewrite is **more accurate** than the original:
 * the negative half-axis curve can draw too.
 *
 * The following are not rewritten (a warning beats changing the meaning):
 * - integer exponent: the library computes it (including cases like x^(4/2));
 * - denominator over MAX_ROOT: probably not a human-written fraction; rewriting is slow and
 *   pointless;
 * - decimal exponent with no close enough fraction (e.g. x^0.333; nobody knows whether they
 *   meant 1/3);
 * - power chains (another `^` on either side): `^` is right-associative; rewriting one spot
 *   changes the meaning of the whole chain, e.g. x^(1/3)^2.
 */

/** Denominator cap: beyond it the exponent is not a 'human-written fraction', do not rewrite */
const MAX_ROOT = 64
/** Allowed tolerance between a decimal exponent and the matched fraction (relative) */
const RATIO_EPS = 1e-6

type Fraction = { p: number; q: number }
type Exponent = Fraction & { end: number }

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/
const RATIONAL_RE = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*\/\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/
/** Name/digit characters: used when searching backward for the base */
const WORD_RE = /[A-Za-z0-9_.]/

/**
 * Replace every safely rewritable fractional power in the expression fields at index with
 * nthRoot form. Pure function: the same document renders the same result each time, and unit
 * tests stay easy.
 */
export function rewritePowers(expr: string): string {
  if (!expr.includes('^')) return expr
  let out = ''
  let cursor = 0
  let i = 0
  let changed = false
  while (i < expr.length) {
    if (expr[i] !== '^') {
      i += 1
      continue
    }
    const exp = readExponent(expr, i + 1)
    const base = exp ? readBase(expr, i) : null
    if (!exp || !base) {
      i += 1
      continue
    }
    // Power chain: the 1/3 in x^(1/3)^2 is actually the exponent of x's base; rewriting it changes the associativity
    if (nonSpaceAt(expr, exp.end) === '^' || nonSpaceBefore(expr, base.start - 1) === '^') {
      i = exp.end
      continue
    }
    out += expr.slice(cursor, base.start)
    out += rootText(expr.slice(base.start, base.end), exp)
    cursor = exp.end
    i = exp.end
    changed = true
  }
  return changed ? out + expr.slice(cursor) : expr
}

/**
 * Normalize expression fields in data (fn/x/y/r and derivative.fn).
 * Returns a **new object** with only the expression changed; other fields pass through
 * as-is, and the input is not mutated.
 */
export function normalizePlotData<T>(data: T): T {
  if (!Array.isArray(data)) return data
  const out = data.map((item) => {
    if (!item || typeof item !== 'object') return item
    const datum = { ...(item as Record<string, unknown>) }
    for (const key of ['fn', 'x', 'y', 'r']) {
      const value = datum[key]
      if (typeof value === 'string') datum[key] = rewritePowers(value)
    }
    const derivative = datum.derivative
    if (derivative && typeof derivative === 'object') {
      const d = derivative as Record<string, unknown>
      if (typeof d.fn === 'string') datum.derivative = { ...d, fn: rewritePowers(d.fn) }
    }
    return datum
  })
  return out as unknown as T
}

/** nthRoot(base,q)^p notation; drop the extra power when |p|<=1 */
function rootText(base: string, exp: Exponent): string {
  const root = `nthRoot(${base},${exp.q})`
  return exp.p === 1 ? root : `${root}^(${exp.p})`
}

/** Read the exponent text to the right of ^; return null when it is an integer or the fraction is unrecognizable (leave to the library) */
function readExponent(src: string, from: number): Exponent | null {
  const i = skipSpace(src, from)
  let text: string
  let end: number
  if (src[i] === '(') {
    const close = matchParen(src, i)
    if (close < 0) return null
    text = src.slice(i + 1, close)
    end = close + 1
  } else {
    const m = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)/.exec(src.slice(i))
    if (!m) return null
    text = m[0]
    end = i + m[0].length
  }
  const frac = toFraction(text)
  return frac ? { ...frac, end } : null
}

/** Reduce exponent text to a fraction; return null for integers (including x^(4/2)) and unrecognizable cases */
function toFraction(text: string): Fraction | null {
  const t = text.trim()
  const m = RATIONAL_RE.exec(t)
  let value: number
  if (m) {
    const den = Number(m[2])
    if (den === 0) return null
    value = Number(m[1]) / den
  } else if (NUMBER_RE.test(t)) {
    value = Number(t)
  } else {
    return null
  }
  if (!Number.isFinite(value) || Number.isInteger(value)) return null
  return approximate(value)
}

/** Use continued fractions to find a fraction with denominator ≤ MAX_ROOT approximating value; null if none */
function approximate(value: number): Fraction | null {
  const sign = value < 0 ? -1 : 1
  const v = Math.abs(value)
  // Continued fraction numerator/denominator recurrence: h/k = (a*h1+h2)/(a*k1+k2)
  let hm2 = 0
  let hm1 = 1
  let km2 = 1
  let km1 = 0
  let x = v
  for (let i = 0; i < 16; i += 1) {
    const a = Math.floor(x)
    const h = a * hm1 + hm2
    const k = a * km1 + km2
    if (k > MAX_ROOT) break
    hm2 = hm1
    hm1 = h
    km2 = km1
    km1 = k
    if (Math.abs(h / k - v) <= RATIO_EPS) return { p: sign * h, q: k }
    const rest = x - a
    if (rest <= Number.EPSILON) break
    x = 1 / rest
  }
  return null
}

/**
 * Find the range of the 'base' to the left of ^: variable name, number, function call
 * sin(x), parenthesized group (1+x). Return null when not found (e.g. `*` right next to ^).
 */
function readBase(src: string, caret: number): { start: number; end: number } | null {
  let end = caret
  while (end > 0 && isSpace(src[end - 1])) end -= 1
  if (end === 0) return null
  let start: number
  if (src[end - 1] === ')') {
    const open = matchParenBack(src, end - 1)
    if (open < 0) return null
    start = open
  } else {
    if (!WORD_RE.test(src[end - 1])) return null
    start = end - 1
  }
  // A function name may precede the parenthesized group (sin(...)); count it into the base as well
  let j = start
  while (j > 0 && WORD_RE.test(src[j - 1])) j -= 1
  return { start: j, end }
}

/** Find the matching ')' after '(' at open; return its index, or -1 if unmatched */
function matchParen(src: string, open: number): number {
  let depth = 0
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '(') depth += 1
    else if (src[i] === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** Find the matching '(' before ')' at close; return its index, or -1 if unmatched */
function matchParenBack(src: string, close: number): number {
  let depth = 0
  for (let i = close; i >= 0; i -= 1) {
    if (src[i] === ')') depth += 1
    else if (src[i] === '(') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

function skipSpace(src: string, from: number): number {
  let i = from
  while (i < src.length && isSpace(src[i])) i += 1
  return i
}

/** First non-whitespace character from from; empty string at end of range */
function nonSpaceAt(src: string, from: number): string {
  const i = skipSpace(src, from)
  return i < src.length ? src[i] : ''
}

/** First non-whitespace character before index; empty string at start of range */
function nonSpaceBefore(src: string, index: number): string {
  let i = index
  while (i >= 0 && isSpace(src[i])) i -= 1
  return i >= 0 ? src[i] : ''
}

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'
}
