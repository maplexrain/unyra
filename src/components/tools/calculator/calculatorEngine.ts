/**
 * calculatorEngine: floating calculator core computation and state logic.
 *
 * Covers three calculation modes:
 * 1. Standard: basic arithmetic (+ - × ÷), percent, reciprocal, square and square root;
 * 2. Scientific: trig functions (radian / degree), exponentials and logs, powers, factorial,
 *    constants π and e, parenthesis precedence;
 * 3. Programmer: base conversion (HEX/DEC/OCT/BIN synced display and input limits), bitwise
 *    operations (AND/OR/XOR/NOT/LSH/RSH/MOD) and bit-width limits.
 */

export type ProgrammerBase = 'HEX' | 'DEC' | 'OCT' | 'BIN'
export type WordSize = 64 | 32 | 16 | 8

export interface BaseRepresentations {
  hex: string
  dec: string
  oct: string
  bin: string
}

export function formatBin(val: bigint, bits: number = 64): string {
  const mask = bits === 64 ? ~0n : (1n << BigInt(bits)) - 1n
  const unsigned = BigInt.asUintN(bits, val & mask)
  let binStr = unsigned.toString(2)
  // Pad in groups of 4
  const padLen = Math.ceil(binStr.length / 4) * 4
  binStr = binStr.padStart(Math.min(padLen, bits), '0')
  return binStr.replace(/(.{4})/g, '$1 ').trim() || '0'
}

export function formatOct(val: bigint, bits: number = 64): string {
  const unsigned = BigInt.asUintN(bits, val)
  return unsigned.toString(8)
}

export function formatHex(val: bigint, bits: number = 64): string {
  const unsigned = BigInt.asUintN(bits, val)
  return unsigned.toString(16).toUpperCase()
}

export function formatDec(val: bigint, bits: number = 64): string {
  const signed = BigInt.asIntN(bits, val)
  return signed.toString(10)
}

export function getBaseValues(val: bigint, bits: number = 64): BaseRepresentations {
  return {
    hex: formatHex(val, bits),
    dec: formatDec(val, bits),
    oct: formatOct(val, bits),
    bin: formatBin(val, bits),
  }
}

/** Factorial computation */
export function factorial(n: number): number {
  if (n < 0 || !Number.isInteger(n)) return NaN
  if (n > 170) return Infinity
  let res = 1
  for (let i = 2; i <= n; i++) res *= i
  return res
}

/** Safely format a value for display */
export function formatNumberOutput(num: number): string {
  if (Number.isNaN(num)) return 'Error'
  if (!Number.isFinite(num)) return num > 0 ? 'Infinity' : '-Infinity'
  // Eliminate floating-point precision error, e.g. 0.1 + 0.2 = 0.30000000000000004
  const fixed = Number(num.toPrecision(12))
  const str = String(fixed)
  return str
}
