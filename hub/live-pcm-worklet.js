class LivePcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.chunkSamples = 1600; // 100ms at 16kHz
    this.outBuf = new Int16Array(this.chunkSamples);
    this.outLen = 0;
    this.phase = 0;
    this.lastSample = 0;
  }

  process(inputs) {
    const channel = inputs?.[0]?.[0];
    if (!channel || !channel.length) return true;

    const ratio = sampleRate / this.targetRate;
    let sumSq = 0;

    if (Math.abs(ratio - 1) < 0.001) {
      for (let i = 0; i < channel.length; i++) {
        const s = Math.max(-1, Math.min(1, channel[i]));
        sumSq += s * s;
        this._pushSample(s);
      }
    } else {
      let pos = this.phase;
      while (pos < channel.length) {
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = idx === 0 ? this.lastSample : channel[idx - 1];
        const s1 = channel[idx];
        const s = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
        sumSq += s * s;
        this._pushSample(s);
        pos += ratio;
      }
      this.phase = pos - channel.length;
      this.lastSample = channel[channel.length - 1];
    }

    const rms = Math.sqrt(sumSq / channel.length);
    if (rms > 0.004) {
      this.port.postMessage({ type: 'level', rms });
    }
    return true;
  }

  _pushSample(floatSample) {
    const int16 = floatSample < 0 ? floatSample * 32768 : floatSample * 32767;
    this.outBuf[this.outLen++] = Math.max(-32768, Math.min(32767, int16 | 0));
    if (this.outLen >= this.chunkSamples) {
      const copy = new Int16Array(this.outBuf);
      this.port.postMessage({ type: 'pcm', buffer: copy.buffer }, [copy.buffer]);
      this.outLen = 0;
    }
  }
}

registerProcessor('live-pcm-processor', LivePcmProcessor);
