"use client";

/**
 * Procedural sound design (Web Audio API). Every effect is synthesised at runtime,
 * so there are no audio files to license or download. Playback never throws and
 * never blocks gameplay; the context is created only after a user gesture.
 */
export type SoundName =
  | "click"
  | "shuffle"
  | "unfold"
  | "fold"
  | "join"
  | "start"
  | "select"
  | "tick"
  | "correct"
  | "wrong"
  | "points"
  | "winner";

interface Volumes {
  master: number;
  sfx: number;
  muted: boolean;
  music: boolean;
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfx: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private musicTimer: ReturnType<typeof setInterval> | null = null;
  private vol: Volumes = { master: 0.8, sfx: 0.9, muted: false, music: false };

  /** Call from a user gesture (browsers block audio before one). */
  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.sfx = this.ctx.createGain();
        this.musicGain = this.ctx.createGain();
        this.sfx.connect(this.master);
        this.musicGain.connect(this.master);
        this.master.connect(this.ctx.destination);
        this.noise = this.makeNoise();
        this.applyVolumes();
      }
      if (this.ctx.state === "suspended") void this.ctx.resume();
      this.syncMusic();
    } catch {
      /* audio is optional */
    }
  }

  setVolumes(v: Volumes): void {
    this.vol = v;
    this.applyVolumes();
    this.syncMusic();
  }

  /** Pause/resume with tab visibility. */
  setActive(active: boolean): void {
    if (!this.ctx) return;
    if (active) void this.ctx.resume();
    else void this.ctx.suspend();
  }

  play(name: SoundName): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfx || this.vol.muted || ctx.state !== "running") return;
    try {
      const t = ctx.currentTime + 0.01;
      switch (name) {
        case "click":
          this.tone(t, 660, 0.05, "triangle", 0.25, 880);
          break;
        case "select":
          this.tone(t, 520, 0.08, "square", 0.12);
          this.tone(t + 0.06, 780, 0.1, "square", 0.1);
          break;
        case "tick":
          this.noiseBurst(t, 0.03, 3200, 0.35, "bandpass");
          break;
        case "shuffle":
          for (let i = 0; i < 6; i++)
            this.noiseBurst(
              t + i * 0.09 + Math.random() * 0.03,
              0.08,
              1800 + Math.random() * 1400,
              0.3,
              "bandpass",
            );
          break;
        case "unfold":
          this.noiseSweep(t, 0.28, 900, 3600, 0.35);
          break;
        case "fold":
          this.noiseSweep(t, 0.2, 3000, 800, 0.25);
          break;
        case "join":
          this.tone(t, 523.25, 0.14, "sine", 0.3);
          this.tone(t + 0.1, 783.99, 0.2, "sine", 0.3);
          break;
        case "start":
          [392, 523.25, 659.25, 783.99].forEach((f, i) =>
            this.tone(t + i * 0.09, f, 0.18, "triangle", 0.28),
          );
          break;
        case "correct":
          [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
            this.tone(t + i * 0.1, f, 0.25, "triangle", 0.3),
          );
          this.tone(t + 0.4, 1046.5, 0.5, "sine", 0.2);
          break;
        case "wrong":
          // Comic "wah-wah" trombone slide.
          [
            [311, 293],
            [293, 277],
            [277, 261],
            [261, 196],
          ].forEach(([a, b], i) =>
            this.tone(t + i * 0.28, a!, i === 3 ? 0.7 : 0.26, "sawtooth", 0.14, b),
          );
          break;
        case "points":
          for (let i = 0; i < 5; i++) this.tone(t + i * 0.06, 988 + i * 120, 0.06, "square", 0.08);
          break;
        case "winner":
          [523.25, 523.25, 523.25, 698.46, 880, 1046.5].forEach((f, i) =>
            this.tone(
              t + [0, 0.12, 0.24, 0.36, 0.6, 0.84][i]!,
              f,
              i > 3 ? 0.45 : 0.1,
              "triangle",
              0.3,
            ),
          );
          break;
      }
    } catch {
      /* ignore */
    }
  }

  private applyVolumes(): void {
    if (!this.master || !this.sfx || !this.musicGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vol.muted ? 0 : this.vol.master, now, 0.02);
    this.sfx.gain.setTargetAtTime(this.vol.sfx, now, 0.02);
    this.musicGain.gain.setTargetAtTime(this.vol.music ? 0.12 : 0, now, 0.2);
  }

  /** Gentle pentatonic "harmonium & tabla-ish" loop, generated note by note. */
  private syncMusic(): void {
    const want = this.vol.music && !this.vol.muted && !!this.ctx;
    if (want && !this.musicTimer) {
      const scale = [261.63, 293.66, 329.63, 392, 440, 523.25];
      let step = 0;
      this.musicTimer = setInterval(() => {
        const ctx = this.ctx;
        if (!ctx || ctx.state !== "running" || !this.musicGain) return;
        const t = ctx.currentTime + 0.02;
        const f = scale[(step * 3 + (step % 5)) % scale.length]!;
        this.tone(t, f, 0.6, "sine", 0.5, undefined, this.musicGain);
        if (step % 4 === 0) this.tone(t, f / 2, 1.2, "triangle", 0.35, undefined, this.musicGain);
        if (step % 2 === 1) this.noiseBurst(t, 0.05, 220, 0.4, "lowpass", this.musicGain);
        step++;
      }, 520);
    } else if (!want && this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private tone(
    t: number,
    freq: number,
    dur: number,
    type: OscillatorType,
    gain: number,
    toFreq?: number,
    out: AudioNode | null = this.sfx,
  ): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (toFreq) osc.frequency.exponentialRampToValueAtTime(toFreq, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(out!);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  private noiseBurst(
    t: number,
    dur: number,
    freq: number,
    gain: number,
    type: BiquadFilterType,
    out: AudioNode | null = this.sfx,
  ): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(out!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  private noiseSweep(t: number, dur: number, from: number, to: number, gain: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(this.sfx!);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private makeNoise(): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }
}

export const audio = new AudioEngine();

export function playSound(name: SoundName): void {
  audio.play(name);
}
