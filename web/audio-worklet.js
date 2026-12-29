/* Low-latency 4096-sample ring-buffer AudioWorkletProcessor for Blood 48kHz PCM.
 * Supports arbitrary hardware sample rates via linear resampling, 33ms prefill
 * cushion, 67ms overrun trim, smooth fade-to-zero underrun, and transferable
 * Float32Array recycling back to the main thread.
 */

const RING_SIZE = 4096;
const RING_MASK = RING_SIZE - 1;
const PREFILL_SAMPLES = 1600; // 33.3ms @ 48kHz
const OVERRUN_MAX = 3200;     // 66.7ms @ 48kHz
const OVERRUN_TARGET = 2048;  // 42.7ms @ 48kHz

class ZeldaPcmProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options && options.processorOptions ? options.processorOptions : {};
    this.sourceRate = Number(opts.sourceSampleRate) > 0 ? Number(opts.sourceSampleRate) : 48000;
    this.ring = new Float32Array(RING_SIZE);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.count = 0;
    this.primed = false;
    this.lastSample = 0;
    this.fracPos = 0;
    this.alive = true;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'samples') {
        this._enqueue(msg.buffer, msg.count);
      } else if (msg.type === 'clear') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.count = 0;
        this.primed = false;
        this.fracPos = 0;
      } else if (msg.type === 'stop') {
        this.alive = false;
      }
    };
  }

  _enqueue(buffer, count) {
    if (!(buffer instanceof Float32Array)) return;
    const n = Math.min(count | 0, buffer.length);
    for (let i = 0; i < n; i++) {
      let s = buffer[i];
      if (!Number.isFinite(s)) {
        s = 0;
      } else if (s > 0.95) {
        s = 0.95;
      } else if (s < -0.95) {
        s = -0.95;
      }
      if (this.count < RING_SIZE) {
        this.ring[this.writeIdx] = s;
        this.writeIdx = (this.writeIdx + 1) & RING_MASK;
        this.count++;
      } else {
        // Overwrite oldest sample if ring ever saturates
        this.ring[this.writeIdx] = s;
        this.writeIdx = (this.writeIdx + 1) & RING_MASK;
        this.readIdx = (this.readIdx + 1) & RING_MASK;
      }
    }

    if (this.count > OVERRUN_MAX) {
      const drop = this.count - OVERRUN_TARGET;
      this.readIdx = (this.readIdx + drop) & RING_MASK;
      this.count -= drop;
      this.fracPos = 0;
    }

    if (!this.primed && this.count >= PREFILL_SAMPLES) {
      this.primed = true;
    }

    // Recycle buffer ownership back to main thread (zero steady-state GC)
    try {
      this.port.postMessage(buffer, [buffer.buffer]);
    } catch {
      // Ignore if port closed during teardown
    }
  }

  process(_inputs, outputs) {
    if (!this.alive) return false;
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const out = output[0];
    const len = out.length;

    if (!this.primed || this.count === 0) {
      this.primed = false;
      this.fracPos = 0;
      for (let i = 0; i < len; i++) {
        this.lastSample *= 0.92;
        if (Math.abs(this.lastSample) < 1e-5) this.lastSample = 0;
        out[i] = this.lastSample;
      }
      for (let ch = 1; ch < output.length; ch++) {
        output[ch].set(out);
      }
      return true;
    }

    const hwRate = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : this.sourceRate;
    if (hwRate === this.sourceRate) {
      // Fast 1:1 path (48kHz -> 48kHz)
      for (let i = 0; i < len; i++) {
        if (this.count > 0) {
          const s = this.ring[this.readIdx];
          this.readIdx = (this.readIdx + 1) & RING_MASK;
          this.count--;
          this.lastSample = s;
          out[i] = s;
        } else {
          this.primed = false;
          this.lastSample *= 0.92;
          if (Math.abs(this.lastSample) < 1e-5) this.lastSample = 0;
          out[i] = this.lastSample;
        }
      }
    } else {
      // Arbitrary hardware rate (e.g. 44.1kHz Bluetooth SCO) linear resampling
      const step = this.sourceRate / hwRate;
      for (let i = 0; i < len; i++) {
        if (this.count >= 2) {
          const idx0 = this.readIdx;
          const idx1 = (this.readIdx + 1) & RING_MASK;
          const s0 = this.ring[idx0];
          const s1 = this.ring[idx1];
          const s = s0 + (s1 - s0) * this.fracPos;
          this.lastSample = s;
          out[i] = s;

          this.fracPos += step;
          const adv = Math.floor(this.fracPos);
          if (adv > 0) {
            this.fracPos -= adv;
            const take = adv < this.count ? adv : this.count;
            this.readIdx = (this.readIdx + take) & RING_MASK;
            this.count -= take;
          }
        } else if (this.count === 1) {
          const s = this.ring[this.readIdx];
          this.readIdx = (this.readIdx + 1) & RING_MASK;
          this.count = 0;
          this.fracPos = 0;
          this.lastSample = s;
          out[i] = s;
        } else {
          this.primed = false;
          this.fracPos = 0;
          this.lastSample *= 0.92;
          if (Math.abs(this.lastSample) < 1e-5) this.lastSample = 0;
          out[i] = this.lastSample;
        }
      }
    }

    // Mirror mono to any additional output channels if present
    for (let ch = 1; ch < output.length; ch++) {
      output[ch].set(out);
    }

    return true;
  }
}

registerProcessor('zelda-pcm-processor', ZeldaPcmProcessor);
