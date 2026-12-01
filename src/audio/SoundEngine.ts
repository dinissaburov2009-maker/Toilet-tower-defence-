export type SfxName =
  | 'ui'
  | 'place'
  | 'upgrade'
  | 'sell'
  | 'coin'
  | 'shoot'
  | 'laser'
  | 'rocket'
  | 'explosion'
  | 'wave'
  | 'hit'
  | 'die'
  | 'stun'
  | 'heal'
  | 'summon'
  | 'rare'
  | 'godly'
  | 'boss'
  | 'win'
  | 'lose';

/** Минимальный интервал между одинаковыми звуками (сек) — защита от спама в толпах. */
const MIN_GAP: Partial<Record<SfxName, number>> = {
  shoot: 0.04,
  hit: 0.05,
  die: 0.05,
  laser: 0.12,
  explosion: 0.08,
  wave: 0.1,
};

type OscType = OscillatorType;

/** Процедурный синтез всех SFX через Web Audio API — никаких аудиофайлов. */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private volume = 0.7;
  private muted = false;
  private readonly last: Partial<Record<SfxName, number>> = {};

  /** Вызывать из обработчика жеста пользователя (тап/клик), иначе iOS не запустит звук. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);

      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
  }

  play(name: SfxName, intensity = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const gap = MIN_GAP[name];
    if (gap !== undefined) {
      const prev = this.last[name] ?? -1;
      if (now - prev < gap) return;
      this.last[name] = now;
    }
    const v = Math.min(1.5, Math.max(0.1, intensity));

    switch (name) {
      case 'ui':
        this.tone(660, 880, 0.07, 'square', 0.12 * v);
        break;
      case 'place':
        this.tone(220, 110, 0.14, 'triangle', 0.3 * v);
        this.noise(0.08, 900, 0.15 * v);
        break;
      case 'upgrade':
        this.tone(440, 440, 0.09, 'square', 0.14 * v, 0);
        this.tone(554, 554, 0.09, 'square', 0.14 * v, 0.08);
        this.tone(659, 659, 0.09, 'square', 0.14 * v, 0.16);
        this.tone(880, 880, 0.18, 'square', 0.16 * v, 0.24);
        break;
      case 'sell':
        this.tone(660, 330, 0.18, 'triangle', 0.2 * v);
        break;
      case 'coin':
        this.tone(1318, 1318, 0.06, 'square', 0.1 * v, 0);
        this.tone(1760, 1760, 0.14, 'square', 0.1 * v, 0.06);
        break;
      case 'shoot':
        this.tone(900, 300, 0.07, 'square', 0.1 * v);
        this.noise(0.04, 3000, 0.06 * v);
        break;
      case 'laser':
        this.tone(1400, 700, 0.14, 'sawtooth', 0.07 * v);
        break;
      case 'rocket':
        this.noise(0.3, 700, 0.18 * v);
        this.tone(180, 90, 0.3, 'sawtooth', 0.12 * v);
        break;
      case 'explosion':
        this.noise(0.45, 380, 0.4 * v);
        this.tone(110, 35, 0.4, 'sine', 0.35 * v);
        break;
      case 'wave':
        this.tone(140, 60, 0.35, 'sine', 0.3 * v);
        this.tone(280, 120, 0.25, 'triangle', 0.1 * v);
        break;
      case 'hit':
        this.noise(0.04, 2200, 0.06 * v);
        break;
      case 'die':
        this.tone(320, 80, 0.16, 'square', 0.1 * v);
        this.noise(0.1, 600, 0.08 * v);
        break;
      case 'stun':
        this.tone(1200, 200, 0.3, 'sawtooth', 0.12 * v);
        this.noise(0.25, 5000, 0.1 * v);
        break;
      case 'heal':
        this.tone(520, 780, 0.25, 'sine', 0.14 * v);
        break;
      case 'summon':
        this.tone(200, 900, 0.6, 'sawtooth', 0.1 * v);
        this.noise(0.5, 2500, 0.06 * v);
        break;
      case 'rare':
        this.tone(660, 660, 0.12, 'triangle', 0.2 * v, 0);
        this.tone(880, 880, 0.12, 'triangle', 0.2 * v, 0.1);
        this.tone(1320, 1320, 0.3, 'triangle', 0.22 * v, 0.2);
        break;
      case 'godly':
        for (let i = 0; i < 6; i++) this.tone(440 * Math.pow(1.26, i), 440 * Math.pow(1.26, i), 0.35, 'triangle', 0.16 * v, i * 0.09);
        this.noise(0.9, 4000, 0.08 * v);
        break;
      case 'boss':
        this.tone(90, 60, 0.9, 'sawtooth', 0.28 * v, 0);
        this.tone(95, 55, 0.9, 'square', 0.14 * v, 0.35);
        break;
      case 'win':
        this.tone(523, 523, 0.14, 'square', 0.15 * v, 0);
        this.tone(659, 659, 0.14, 'square', 0.15 * v, 0.14);
        this.tone(784, 784, 0.14, 'square', 0.15 * v, 0.28);
        this.tone(1047, 1047, 0.4, 'square', 0.17 * v, 0.42);
        break;
      case 'lose':
        this.tone(392, 392, 0.2, 'sawtooth', 0.16 * v, 0);
        this.tone(311, 311, 0.2, 'sawtooth', 0.16 * v, 0.2);
        this.tone(233, 116, 0.6, 'sawtooth', 0.18 * v, 0.4);
        break;
    }
  }

  private tone(f0: number, f1: number, dur: number, type: OscType, vol: number, delay = 0): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private noise(dur: number, cutoff: number, vol: number, delay = 0): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || !this.noiseBuf) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, cutoff * 0.3), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0002, vol), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }
}

export const sound = new SoundEngine();
