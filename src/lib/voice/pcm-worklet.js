/**
 * Capture-side AudioWorklet: streams microphone samples back to the main thread in chunks.
 *
 * Why not ScriptProcessorNode (still usable): it is deprecated and logs a warning on every
 * console pass; it also runs on the main thread, so a UI hitch drops chunks. AudioWorklet runs
 * on the audio thread, 128 frames per callback, and is far steadier. Here chunks are buffered
 * up to 2048 frames (~128 ms at 16 kHz) before one message is posted, to avoid flooding the
 * main thread with over a hundred postMessage calls per second.
 *
 * Note the `slice(0)`: the memory behind `inputs[0][0]` is reused next frame; without a copy,
 * later reads land in the reused buffer (symptom: screen full of noise or silence).
 */

const FRAMES_PER_MESSAGE = 2048

class MojiPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(FRAMES_PER_MESSAGE)
    this.filled = 0
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (channel && channel.length) {
      for (let i = 0; i < channel.length; i++) {
        this.buffer[this.filled++] = channel[i]
        if (this.filled === FRAMES_PER_MESSAGE) {
          this.port.postMessage(this.buffer.slice(0))
          this.filled = 0
        }
      }
    }
    // Always return true: this node must stay alive even when the mic has no signal for a while.
    return true
  }
}

registerProcessor('moji-pcm-capture', MojiPcmCapture)