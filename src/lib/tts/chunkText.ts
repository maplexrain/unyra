/**
 * Smart sentence chunking for long text used in TTS speech synthesis.
 *
 * Why chunking is needed:
 * 1. On-device neural models (e.g. VITS / MeloTTS / AISHELL-3) have a comfortable design
 *    range of natural single sentences of 20~80 characters; stuffing hundreds of
 *    characters at once makes the attention matrix too large, sends compute time up
 *    non-linearly, and may even crash or stall past the underlying ONNX limit.
 * 2. Chunking enables synthesize-while-playing (Pipeline Streaming): synthesize the
 *    first sentence and start it immediately, cutting first-char latency from tens of
 *    seconds to 300ms; subsequent sentences are pre-synthesized while the first plays,
 *    for a seamless handoff.
 */

const DEFAULT_MAX_CHARS = 80
const MIN_SPLIT_CHARS = 15

/** Prefer cutting at a primary sentence-ending punctuation (the punctuation stays at the sentence end) */
const PRIMARY_PUNCTUATION = /([。！？；…\n]+|[.!?;\n]+)/g

/** When a sentence is too long, cut at a secondary pause punctuation */
const SECONDARY_PUNCTUATION = /([，,：:、—]+)/g

export function splitTextIntoSpeechChunks(text: string, maxChars = DEFAULT_MAX_CHARS): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []

  // If the text itself is short, return it as a single sentence
  if (trimmed.length <= maxChars) {
    return [trimmed]
  }

  // 1. Split on primary punctuation first
  const rawSegments: string[] = []
  let lastIndex = 0

  trimmed.replace(PRIMARY_PUNCTUATION, (match, _p, offset) => {
    const end = offset + match.length
    const part = trimmed.slice(lastIndex, end).trim()
    if (part) rawSegments.push(part)
    lastIndex = end
    return match
  })

  if (lastIndex < trimmed.length) {
    const tail = trimmed.slice(lastIndex).trim()
    if (tail) rawSegments.push(tail)
  }

  // 2. Secondary split or max-character truncation for sentences that are still too long
  const result: string[] = []

  for (const seg of rawSegments) {
    if (seg.length <= maxChars) {
      // Merge overly short fragments (e.g. one- or two-character interjections) to avoid choppy pronunciation
      const prev = result[result.length - 1]
      if (prev && prev.length + seg.length <= maxChars && prev.length < MIN_SPLIT_CHARS) {
        result[result.length - 1] = prev + ' ' + seg
      } else {
        result.push(seg)
      }
      continue
    }

    // Secondary punctuation split
    let subLast = 0
    let hasSub = false
    seg.replace(SECONDARY_PUNCTUATION, (m, _p, offset) => {
      hasSub = true
      const end = offset + m.length
      const sub = seg.slice(subLast, end).trim()
      if (sub) {
        if (sub.length <= maxChars) {
          result.push(sub)
        } else {
          // Very long punctuation-free segment: split evenly by maxChars
          sliceHard(sub, maxChars, result)
        }
      }
      subLast = end
      return m
    })

    if (subLast < seg.length) {
      const rest = seg.slice(subLast).trim()
      if (rest) {
        if (rest.length <= maxChars) {
          result.push(rest)
        } else {
          sliceHard(rest, maxChars, result)
        }
      }
    }

    if (!hasSub) {
      sliceHard(seg, maxChars, result)
    }
  }

  return result.filter(Boolean)
}

function sliceHard(str: string, max: number, out: string[]): void {
  let cur = str.trim()
  while (cur.length > max) {
    // Prefer cutting at a space
    const spaceIdx = cur.lastIndexOf(' ', max)
    const cutPos = spaceIdx > max / 2 ? spaceIdx + 1 : max
    const piece = cur.slice(0, cutPos).trim()
    if (piece) out.push(piece)
    cur = cur.slice(cutPos).trim()
  }
  if (cur) out.push(cur)
}
