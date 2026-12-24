/** Listens to the microphone (or to the built-in carol) and turns it into two things: a hum and claps. */
export interface Heard {
  /** Strength of the steady tone, 0 to 1. */
  hum: number;
  /** Its pitch in Hz; keeps the last one when the voice stops. */
  pitch: number;
  /** Overall loudness, 0 to 1. */
  level: number;
  /** Strength of a clap that started since the last call, or 0. */
  clap: number;
}

export type Source = 'off' | 'mic' | 'carol';

export class Ears {
  source: Source = 'off';
  onEnd: () => void = () => {};
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private stop: () => void = () => {};
  private wave = new Float32Array(2048);
  private low = new Float32Array(512);
  private floor = 0.004;
  private lastClap = 0;
  private lastTime = 0;
  private hum = 0;
  private pitch = 220;
  private level = 0;
  private request = 0;

  private async open(): Promise<{ ctx: AudioContext; analyser: AnalyserNode }> {
    this.ctx ??= new AudioContext();
    await this.ctx.resume();
    this.analyser?.disconnect();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.floor = 0.004;
    this.lastTime = this.ctx.currentTime;
    this.lastClap = this.ctx.currentTime;
    return { ctx: this.ctx, analyser: this.analyser };
  }

  async listen(): Promise<void> {
    this.silence();
    const request = ++this.request;
    // Phone-call processing would remove exactly what matters here: claps count as noise, long hums as hiss.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const close = () => stream.getTracks().forEach((t) => t.stop());
    if (request !== this.request) return close();
    const { ctx, analyser } = await this.open();
    if (request !== this.request) return close();
    const mic = ctx.createMediaStreamSource(stream);
    mic.connect(analyser);
    stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (this.source === 'mic' && request === this.request) {
        this.silence();
        this.onEnd();
      }
    });
    this.stop = () => {
      mic.disconnect();
      close();
    };
    this.source = 'mic';
  }

  async playCarol(): Promise<void> {
    this.silence();
    const request = ++this.request;
    const { ctx, analyser } = await this.open();
    if (request !== this.request) return;
    const { duration, stop } = hummedCarol(ctx, analyser);
    const timer = window.setTimeout(() => {
      this.silence();
      this.onEnd();
    }, duration * 1000);
    this.stop = () => {
      clearTimeout(timer);
      stop();
    };
    this.source = 'carol';
  }

  silence(): void {
    this.request++;
    this.stop();
    this.stop = () => {};
    this.source = 'off';
  }

  hear(dt: number): Heard {
    let clap = 0;
    let tone = 0;
    let rms = 0;
    if (this.source !== 'off' && this.analyser && this.ctx) {
      const { wave, ctx } = this;
      this.analyser.getFloatTimeDomainData(wave);
      const n = wave.length;
      const now = ctx.currentTime;

      // Claps: a sudden jump in the sharp, high part of the sound, in the samples that are new since last time.
      const fresh = Math.min(n - 2, Math.max(256, Math.ceil((now - this.lastTime) * ctx.sampleRate)));
      this.lastTime = now;
      let peak = 0;
      let edge = 0;
      for (let i = n - fresh; i < n; i++) {
        const d = Math.abs(wave[i]! - 2 * wave[i - 1]! + wave[i - 2]!);
        edge += d;
        if (d > peak) peak = d;
      }
      edge /= fresh;
      if (peak > 0.05 && peak > this.floor * 14 && now - this.lastClap > 0.16) {
        clap = Math.min(1, 0.2 + 0.8 * Math.sqrt(peak / 2.4));
        this.lastClap = now;
      }
      this.floor += (Math.max(edge, 0.0012) - this.floor) * Math.min(1, dt * (edge > this.floor ? 5 : 2));

      // Hums: how well the wave matches itself one period later (the McLeod pitch method), at a quarter of the rate.
      const { low } = this;
      for (let i = 0; i < 512; i++) {
        low[i] = (wave[i * 4]! + wave[i * 4 + 1]! + wave[i * 4 + 2]! + wave[i * 4 + 3]!) / 4;
        rms += low[i]! ** 2;
      }
      rms = Math.sqrt(rms / 512);
      if (rms > 0.004 && now - this.lastClap > 0.09) {
        const rate = ctx.sampleRate / 4;
        const found = period(low, Math.floor(rate / 900), Math.min(300, Math.ceil(rate / 75)));
        if (found && found.clarity > 0.82) {
          tone = Math.min(1, Math.sqrt(rms) * 2.6) * Math.min(1, (found.clarity - 0.82) / 0.1);
          const hz = rate / found.lag;
          this.pitch *= Math.pow(hz / this.pitch, Math.min(1, dt * 14));
        }
      }
    }
    this.hum += (tone - this.hum) * Math.min(1, dt * (tone > this.hum ? 7 : 3));
    this.level += (Math.min(1, Math.sqrt(rms) * 2) - this.level) * Math.min(1, dt * (rms > this.level ** 2 / 4 ? 8 : 1.6));
    return { hum: this.hum, pitch: this.pitch, level: this.level, clap };
  }
}

function period(x: Float32Array, min: number, max: number): { lag: number; clarity: number } | null {
  const score = (lag: number) => {
    let ac = 0;
    let m = 0;
    for (let i = 0; i + lag < x.length; i++) {
      const a = x[i]!;
      const b = x[i + lag]!;
      ac += a * b;
      m += a * a + b * b;
    }
    return m > 0 ? (2 * ac) / m : 0;
  };
  const s = new Float32Array(max + 2);
  let best = 0;
  for (let lag = min; lag <= max + 1; lag++) s[lag] = score(lag);
  // Skip the hump around lag 0, then take the first peak nearly as good as the best, which avoids octave errors.
  let start = min;
  while (start < max && s[start]! > 0) start++;
  for (let lag = start; lag <= max; lag++) best = Math.max(best, s[lag]!);
  for (let lag = start + 1; lag <= max; lag++) {
    const y = s[lag]!;
    if (y >= best * 0.93 && y >= s[lag - 1]! && y >= s[lag + 1]!) {
      const bend = s[lag - 1]! - 2 * y + s[lag + 1]!;
      return { lag: lag + (bend ? (0.5 * (s[lag - 1]! - s[lag + 1]!)) / bend : 0), clarity: y };
    }
  }
  return null;
}

/** "Silent Night" (Gruber, 1818), hummed by a small synthetic choir, with a few claps where the phrases breathe. */
function hummedCarol(ctx: AudioContext, analyser: AnalyserNode): { duration: number; stop: () => void } {
  const beat = 0.62;
  const G = 67, A = 69, E = 64, D5 = 74, B = 71, C5 = 72, F5 = 77, E5 = 76, F = 65, D = 62, C = 60;
  const tune: [number, number][] = [
    [G, 1.5], [A, 0.5], [G, 1], [E, 3], [G, 1.5], [A, 0.5], [G, 1], [E, 3],
    [D5, 2], [D5, 1], [B, 3], [C5, 2], [C5, 1], [G, 3],
    [A, 2], [A, 1], [C5, 1.5], [B, 0.5], [A, 1], [G, 1.5], [A, 0.5], [G, 1], [E, 3],
    [A, 2], [A, 1], [C5, 1.5], [B, 0.5], [A, 1], [G, 1.5], [A, 0.5], [G, 1], [E, 3],
    [D5, 2], [D5, 1], [F5, 1.5], [D5, 0.5], [B, 1], [C5, 3], [E5, 3],
    [C5, 1], [G, 1], [E, 1], [G, 1.5], [F, 0.5], [D, 1], [C, 5],
  ];
  const clapBeats = [12, 24, 36, 48, 60, 63, 66, 67.5, 70];
  const start = ctx.currentTime + 0.25;

  const out = ctx.createGain();
  out.gain.value = 0.55;
  out.connect(ctx.destination);
  const dry = ctx.createGain();
  dry.connect(analyser);
  dry.connect(out);
  const hall = ctx.createConvolver();
  const tail = ctx.createBuffer(2, ctx.sampleRate * 3, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = tail.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-i / ctx.sampleRate) * 2.1);
  }
  hall.buffer = tail;
  const wet = ctx.createGain();
  wet.gain.value = 0.32;
  dry.connect(hall).connect(wet).connect(out);

  // A closed mouth: strong fundamental, quickly fading overtones.
  const voice = ctx.createPeriodicWave(new Float32Array([0, 1, 0.42, 0.16, 0.07, 0.03, 0.012]), new Float32Array(7));
  const nodes: AudioScheduledSourceNode[] = [];
  let at = 0;
  tune.forEach(([note, beats]) => {
    const t0 = start + at * beat;
    const t1 = t0 + beats * beat;
    for (const [shift, level, detune] of [[-12, 0.16, -4], [-12, 0.13, 5], [0, 0.04, 2]] as const) {
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(voice);
      osc.frequency.value = 440 * 2 ** ((note + shift - 69) / 12);
      osc.detune.value = detune;
      const vib = ctx.createOscillator();
      vib.frequency.value = 5 + detune * 0.05;
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, t0);
      depth.gain.linearRampToValueAtTime(11, t0 + 0.6);
      vib.connect(depth).connect(osc.detune);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, t0);
      env.gain.linearRampToValueAtTime(level, t0 + 0.11);
      env.gain.setValueAtTime(level, Math.max(t0 + 0.12, t1 - 0.12));
      env.gain.linearRampToValueAtTime(0, t1 + 0.06);
      osc.connect(env).connect(dry);
      for (const o of [osc, vib]) {
        o.start(t0);
        o.stop(t1 + 0.1);
        nodes.push(o);
      }
    }
    at += beats;
  });
  const slap = ctx.createBuffer(1, ctx.sampleRate * 0.12, ctx.sampleRate);
  const s = slap.getChannelData(0);
  for (let i = 0; i < s.length; i++) s[i] = (Math.random() * 2 - 1) * Math.exp((-i / ctx.sampleRate) * 75);
  clapBeats.forEach((b) => {
    const src = ctx.createBufferSource();
    src.buffer = slap;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1700;
    band.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.value = 0.5;
    src.connect(band).connect(g).connect(dry);
    src.start(start + b * beat);
    nodes.push(src);
  });
  return {
    duration: at * beat + 3,
    stop: () => {
      out.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
      dry.disconnect(analyser);
      nodes.forEach((o) => {
        try {
          o.stop(ctx.currentTime + 0.5);
        } catch {
          // already finished
        }
      });
      window.setTimeout(() => out.disconnect(), 900);
    },
  };
}
