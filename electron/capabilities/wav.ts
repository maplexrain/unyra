/**
 * Encoder: PCM samples → 16-bit mono WAV (STT only).
 *
 * The recording chain (src/lib/voice/session) sends 16 kHz mono Float32 samples, while both DeepSeek
 * ASR and the OpenAI-compatible /audio/transcriptions accept only the generic "16-bit PCM WAV"
 * shape. Encoding happens here: a one-time 44-byte RIFF header plus per-sample clamp quantization.
 * In the old local-inference era this was handled by sherpa's audio normalization module; that
 * stack retired with local inference.
 */

/** Encode a 16 kHz mono Float32 sample segment into 16-bit PCM WAV */
export function encodeWavFromFloat32(samples: Float32Array, sampleRate: number): Buffer {
  const pcm = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    // Clamp to [-1, 1] before quantization: recording gain occasionally peaks around 1.2; out-of-range samples are flattened
    const v = Math.max(-1, Math.min(1, samples[i]))
    pcm.writeInt16LE(Math.round(v * 0x7fff), i * 2)
  }

  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16) // fmt chunk length
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // Mono
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28) // Byte rate = rate x 2 bytes
  header.writeUInt16LE(2, 32) // Block align
  header.writeUInt16LE(16, 34) // Bits per sample
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)

  return Buffer.concat([header, pcm])
}
