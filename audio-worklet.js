/* Low-latency 4096-sample ring-buffer AudioWorkletProcessor for Blood 48kHz PCM.
 * Stereo mastering tail: 2A03-style dry mix + stereo chorus (modulated delay)
 * + Schroeder-style comb reverb tail + soft-knee limiter, zero bilinear blur.
 * Supports arbitrary hardware sample rates via linear resampling, 33ms prefill
 * cushion, 67ms overrun trim, smooth fade-to-zero underrun, and transferable
 * Float32Array recycling back to the main thread.
 */

const RING_SIZE = 4096;
const RING_MASK = RING_SIZE - 1;
const PREFILL_SAMPLES = 1600; // 33.3ms @ 48kHz
const OVERRUN_MAX = 3200;     // 66.7ms @ 48kHz
const OVERRUN_TARGET = 2048;  // 42.7ms @ 48kHz
const CHORUS_RING = 4096;
const CHORUS_MASK = CHORUS_RING - 1;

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
    this.fxReady = false;

    // Stereo FX state (allocated lazily once we know the hardware rate)
    this.chorusL = null;
    this.chorusR = null;
    this.chorusW = 0;
    this.dL = 576; // ~12ms @ 48k
    this.dR = 816; // ~17ms @ 48k
    this.lfoPhase = 0;
    this.combL = [];
    this.combR = [];
    this.combW = [0, 0, 0, 0];
    this.combLen = [];
    this.combLP = [0, 0, 0, 0];
    this.combLPL = [0, 0, 0, 0];
    this.combLPRev = [0, 0, 0, 0];
    this.verbL = 0;
    this.verbR = 0;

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
        this._resetFx();
      } else if (msg.type === 'stop') {
        this.alive = false;
      }
    };
  }

  _setupFx(hwRate) {
    const sr = hwRate > 0 ? hwRate : this.sourceRate;
    this.chorusL = new Float32Array(CHORUS_RING);
    this.chorusR = new Float32Array(CHORUS_RING);
    this.chorusW = 0;
    this.dL = Math.max(64, Math.round(sr * 0.0125));
    this.dR = Math.max(64, Math.round(sr * 0.0175));
    this.lfoPhase = 0;
    this.combLen = [
      Math.max(64, Math.round(sr * 0.0297)),
      Math.max(64, Math.round(sr * 0.0371)),
      Math.max(64, Math.round(sr * 0.0411)),
      Math.max(64, Math.round(sr * 0.0437)),
    ];
    this.combL = this.combLen.map((n) => new Float32Array(n));
    this.combR = this.combLen.map((n) => new Float32Array(n));
    this.combW = [0, 0, 0, 0];
    this.combLP = [0, 0, 0, 0];
    this.combLPL = [0, 0, 0, 0];
    this.combLPRev = [0, 0, 0, 0];
    this.verbL = 0;
    this.verbR = 0;
    this.fxReady = true;
  }

  _resetFx() {
    if (!this.fxReady) return;
    this.chorusL.fill(0);
    this.chorusR.fill(0);
    this.chorusW = 0;
    for (let k = 0; k < 4; k++) {
      this.combL[k].fill(0);
      this.combR[k].fill(0);
      this.combW[k] = 0;
      this.combLP[k] = 0;
      this.combLPL[k] = 0;
      this.combLPRev[k] = 0;
    }
    this.verbL = 0;
    this.verbR = 0;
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

  _fxSample(dry) {
    const sr = this.fxSr || 48000;
    // Stereo chorus: two short modulated delay taps, opposite phase L/R
    this.chorusL[this.chorusW] = dry;
    this.chorusR[this.chorusW] = dry;
    this.lfoPhase += (2 * Math.PI * 0.19) / sr;
    const lfo = Math.sin(this.lfoPhase);
    const modDepth = sr * 0.0022;
    const rl = (this.chorusW - this.dL + Math.round(modDepth * lfo)) & CHORUS_MASK;
    const rr = (this.chorusW - this.dR - Math.round(modDepth * lfo)) & CHORUS_MASK;
    const chL = this.chorusL[rl];
    const chR = this.chorusR[rr];
    this.chorusW = (this.chorusW + 1) & CHORUS_MASK;

    // Stereo parallel comb reverb (different delay sets per channel for width)
    let vl = 0;
    let vr = 0;
    for (let k = 0; k < 4; k++) {
      const len = this.combLen[k];
      const w = this.combW[k];
      const inL = dry + this.combLP[k] * 0.0;
      const inR = dry + this.combLPRev[k] * 0.0;
      const dl = this.combL[k][w];
      const dr = this.combR[k][w];
      const fl = dl * 0.55 + this.combLP[k] * 0.45;
      const fr = dr * 0.55 + this.combLPRev[k] * 0.45;
      this.combLP[k] = fl;
      this.combLPRev[k] = fr;
      this.combL[k][w] = inL + fl * 0.72;
      this.combR[k][w] = inR + fr * 0.72;
      this.combW[k] = (w + 1) % len;
      vl += dl;
      vr += dr;
    }
    this.verbL = vl * 0.2;
    this.verbR = vr * 0.2;

    // Mix: dry-centered 2A03 core + wide chorus + reverb tail
    let l = dry * 0.82 + chL * 0.22 + this.verbL * 0.18;
    let r = dry * 0.82 + chR * 0.22 + this.verbR * 0.18;
    // Soft-knee limiter
    if (l > 0.78) l = 0.78 + 0.2 * ((l - 0.78) / (0.2 + (l - 0.78)));
    else if (l < -0.78) l = -0.78 - 0.2 * ((-l - 0.78) / (0.2 + (-l - 0.78)));
    if (r > 0.78) r = 0.78 + 0.2 * ((r - 0.78) / (0.2 + (r - 0.78)));
    else if (r < -0.78) r = -0.78 - 0.2 * ((-r - 0.78) / (0.2 + (-r - 0.78)));
    if (l > 0.98) l = 0.98; else if (l < -0.98) l = -0.98;
    if (r > 0.98) r = 0.98; else if (r < -0.98) r = -0.98;
    return [l, r];
  }

  process(_inputs, outputs) {
    if (!this.alive) return false;
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const len = outL.length;
    const hwRate = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : this.sourceRate;
    if (!this.fxReady) {
      this.fxSr = hwRate;
      this._setupFx(hwRate);
    }
    let outRView = outR || outL;

    if (!this.primed || this.count === 0) {
      this.primed = false;
      this.fracPos = 0;
      for (let i = 0; i < len; i++) {
        this.lastSample *= 0.92;
        if (Math.abs(this.lastSample) < 1e-5) this.lastSample = 0;
        outL[i] = this.lastSample;
        if (outR) outR[i] = this.lastSample;
      }
      return true;
    }

    // Pull mono source samples through the runtime resampler, then run stereo FX
    for (let i = 0; i < len; i++) {
      let s = 0;
      if (hwRate === this.sourceRate) {
        if (this.count > 0) {
          s = this.ring[this.readIdx];
          this.readIdx = (this.readIdx + 1) & RING_MASK;
          this.count--;
          this.lastSample = s;
        } else {
          this.primed = false;
          s = 0;
        }
      } else {
        const step = this.sourceRate / hwRate;
        if (this.count >= 2) {
          const idx0 = this.readIdx;
          const idx1 = (this.readIdx + 1) & RING_MASK;
          const s0 = this.ring[idx0];
          const s1 = this.ring[idx1];
          s = s0 + (s1 - s0) * this.fracPos;
          this.lastSample = s;
          this.fracPos += step;
          const adv = Math.floor(this.fracPos);
          if (adv > 0) {
            this.fracPos -= adv;
            const take = adv < this.count ? adv : this.count;
            this.readIdx = (this.readIdx + take) & RING_MASK;
            this.count -= take;
          }
        } else if (this.count === 1) {
          s = this.ring[this.readIdx];
          this.readIdx = (this.readIdx + 1) & RING_MASK;
          this.count = 0;
          this.fracPos = 0;
          this.lastSample = s;
        } else {
          this.primed = false;
          s = 0;
        }
      }
      const [l, r] = this._fxSample(s);
      outL[i] = l;
      outRView[i] = r;
    }

    // Mirror to any additional channels beyond 2
    for (let ch = 2; ch < output.length; ch++) {
      output[ch].set(outL);
    }

    return true;
  }
}

registerProcessor('zelda-pcm-processor', ZeldaPcmProcessor);
