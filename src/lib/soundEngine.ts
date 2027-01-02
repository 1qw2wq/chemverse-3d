/**
 * ChemVerse 3D — Procedural Web Audio Sound Engine
 * Synthesizes authentic, non-fatiguing sound effects for ALL simulations:
 *   - Chemistry Lab (pouring, drops, pipette suction, solid scoop/rattle, glass clink/shatter,
 *     lighter piezo, Bunsen burner flame roar, boiling, fizzing, magnetic stirrer, smoke hiss,
 *     balance beep, laser hum/click, foam eruption, crystal chime, reaction pop, lab tools)
 *   - Electrochemistry Lab (galvanic/electrolytic gas bubbling & current hum)
 *   - Circuits & Breadboard (toggle switch click, potentiometer tick, DC hum, LED burnout POP)
 *   - Bio-Lab & Gel Electrophoresis (power supply hum, buffer bubbles, assay ping)
 *   - Landing Page & UI tactile feedback
 *
 * Zero external audio assets required; 100% offline & gracefully no-ops in headless/SSR/test envs.
 */

export type ContinuousLoopId =
  | 'pour'
  | 'burner'
  | 'boil'
  | 'fizz'
  | 'stir'
  | 'smoke'
  | 'electro'
  | 'circuit'
  | 'gel';

const STORAGE_MUTED_KEY = 'chemverse_sound_muted';
const STORAGE_VOLUME_KEY = 'chemverse_sound_volume';

interface LoopNode {
  gain: GainNode;
  filter?: BiquadFilterNode;
  osc?: OscillatorNode;
  osc2?: OscillatorNode;
  source?: AudioBufferSourceNode;
  active: boolean;
}

class ChemVerseSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private loops: Partial<Record<ContinuousLoopId, LoopNode>> = {};
  private muted = false;
  private volume = 0.55;
  private unlocked = false;
  private unlockListenersBound = false;
  private lastEventTimestamps = new Map<string, number>();

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const savedMute = window.localStorage.getItem(STORAGE_MUTED_KEY);
        if (savedMute === 'true') this.muted = true;
        const savedVol = window.localStorage.getItem(STORAGE_VOLUME_KEY);
        if (savedVol !== null) {
          const parsed = Number(savedVol);
          if (Number.isFinite(parsed)) this.volume = Math.max(0, Math.min(1, parsed));
        }
      } catch {
        // ignore storage errors in restricted contexts
      }
      this.bindUnlockListeners();
    }
  }

  private bindUnlockListeners(): void {
    if (this.unlockListenersBound || typeof window === 'undefined') return;
    this.unlockListenersBound = true;
    const onGesture = () => {
      this.unlock();
    };
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture, { passive: true });
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_MUTED_KEY, String(this.muted));
      } catch {
        // ignore
      }
    }
    this.syncMasterGain();
    if (this.muted) {
      this.silenceAllLoops();
    } else {
      this.unlock();
    }
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.55));
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_VOLUME_KEY, String(this.volume));
      } catch {
        // ignore
      }
    }
    this.syncMasterGain();
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.muted ? 0 : this.volume;
    this.masterGain.gain.setTargetAtTime(target, now, 0.04);
  }

  public unlock(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.volume;
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      this.unlocked = true;
      return true;
    } catch {
      return false;
    }
  }

  private ensureReady(): { ctx: AudioContext; master: GainNode; noise: AudioBuffer } | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      if (!this.unlocked) return null;
      this.unlock();
    }
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return null;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return { ctx: this.ctx, master: this.masterGain, noise: this.noiseBuffer };
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Slightly pink-weighted noise for warmer, natural fluid & flame textures
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.35) * 0.72));
    }
    return buffer;
  }

  private throttle(key: string, minMs: number): boolean {
    const now = performance.now();
    const prev = this.lastEventTimestamps.get(key) ?? 0;
    if (now - prev < minMs) return false;
    this.lastEventTimestamps.set(key, now);
    return true;
  }

  // ==================== CONTINUOUS SIMULATION LOOPS ====================

  private getOrCreateNoiseLoop(
    id: ContinuousLoopId,
    filterType: BiquadFilterType,
    freq: number,
    q: number
  ): LoopNode | null {
    const ready = this.ensureReady();
    if (!ready) return null;
    const existing = this.loops[id];
    if (existing) return existing;

    const { ctx, master, noise } = ready;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.value = 0.0001;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    source.start();

    const node: LoopNode = { gain, filter, source, active: false };
    this.loops[id] = node;
    return node;
  }

  private getOrCreateOscLoop(
    id: ContinuousLoopId,
    type: OscillatorType,
    freq: number,
    secondFreq?: number
  ): LoopNode | null {
    const ready = this.ensureReady();
    if (!ready) return null;
    const existing = this.loops[id];
    if (existing) return existing;

    const { ctx, master } = ready;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = Math.max(220, freq * 3.5);

    const gain = ctx.createGain();
    gain.gain.value = 0.0001;

    osc.connect(filter);
    let osc2: OscillatorNode | undefined;
    if (secondFreq !== undefined) {
      osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.value = secondFreq;
      osc2.connect(filter);
      osc2.start();
    }
    filter.connect(gain);
    gain.connect(master);
    osc.start();

    const node: LoopNode = { gain, filter, osc, osc2, active: false };
    this.loops[id] = node;
    return node;
  }

  private setLoopTarget(id: ContinuousLoopId, targetGain: number, freq?: number, q?: number): void {
    const node = this.loops[id];
    if (!node || !this.ctx) return;
    const now = this.ctx.currentTime;
    const safeGain = this.muted ? 0 : Math.max(0, Math.min(0.65, targetGain));
    node.gain.gain.setTargetAtTime(safeGain, now, safeGain > 0.002 ? 0.06 : 0.12);
    node.active = safeGain > 0.002;
    if (node.osc) {
      // Oscillator-based hum loops (stir, circuit, gel): keep osc2 at 2x harmonic and lowpass well above both!
      if (freq !== undefined) {
        const clampedOsc = Math.max(30, Math.min(2000, freq));
        node.osc.frequency.setTargetAtTime(clampedOsc, now, 0.08);
        if (node.osc2) {
          node.osc2.frequency.setTargetAtTime(clampedOsc * 2, now, 0.08);
        }
        if (node.filter) {
          node.filter.frequency.setTargetAtTime(Math.max(240, clampedOsc * 3.5), now, 0.08);
        }
      }
    } else {
      if (freq !== undefined && node.filter) {
        node.filter.frequency.setTargetAtTime(Math.max(40, Math.min(12000, freq)), now, 0.08);
      }
      if (q !== undefined && node.filter) {
        node.filter.Q.setTargetAtTime(Math.max(0.2, Math.min(14, q)), now, 0.08);
      }
    }
  }

  /** Continuous liquid pouring stream sound (shared by vessels AND solvent/solution bottles!) */
  public updatePourLoop(active: boolean, flowRateMlPerSec = 10, fillFraction = 0.2): void {
    if (!active) {
      this.setLoopTarget('pour', 0);
      return;
    }
    if (!this.getOrCreateNoiseLoop('pour', 'bandpass', 720, 2.2)) return;
    const flowNorm = Math.max(0.15, Math.min(1.0, flowRateMlPerSec / 30));
    const fillPitch = 460 + Math.max(0, Math.min(1, fillFraction)) * 560 + flowNorm * 220;
    const jitter = Math.sin(performance.now() * 0.018) * 55;
    this.setLoopTarget('pour', 0.07 + flowNorm * 0.15, fillPitch + jitter, 2.4);
  }

  /** Bunsen burner continuous flame roar (soft yellow vs roaring blue jet) */
  public updateBurnerLoop(enabled: boolean, gasFlow = 0.65, airCollarOpen = 0.85): void {
    if (!enabled) {
      this.setLoopTarget('burner', 0);
      return;
    }
    if (!this.getOrCreateNoiseLoop('burner', 'bandpass', 260, 1.1)) return;
    const flow = Math.max(0.15, Math.min(1, gasFlow));
    const blue = Math.max(0, Math.min(1, airCollarOpen));
    const freq = 150 + blue * 420 + flow * 160;
    const gain = 0.045 + flow * 0.085 + blue * 0.04;
    this.setLoopTarget('burner', gain, freq, 0.9 + blue * 0.9);
  }

  /** Simmering / rolling boil bubble rumble */
  public updateBoilingLoop(intensity: number): void {
    if (intensity <= 0.04) {
      this.setLoopTarget('boil', 0);
      return;
    }
    if (!this.getOrCreateNoiseLoop('boil', 'bandpass', 280, 3.2)) return;
    const clamped = Math.max(0, Math.min(1, intensity));
    const pulse = 220 + Math.sin(performance.now() * 0.022) * 85 + clamped * 160;
    this.setLoopTarget('boil', 0.03 + clamped * 0.14, pulse, 3.0);
  }

  /** High-frequency chemical effervescence / fizzing */
  public updateFizzLoop(intensity: number): void {
    if (intensity <= 0.04) {
      this.setLoopTarget('fizz', 0);
      return;
    }
    if (!this.getOrCreateNoiseLoop('fizz', 'highpass', 3200, 0.8)) return;
    const clamped = Math.max(0, Math.min(1, intensity));
    this.setLoopTarget('fizz', 0.025 + clamped * 0.11, 2800 + clamped * 1800, 0.9);
  }

  /** Magnetic stirrer gentle motor hum */
  public updateStirLoop(maxRpm: number): void {
    if (maxRpm < 25) {
      this.setLoopTarget('stir', 0);
      return;
    }
    if (!this.getOrCreateOscLoop('stir', 'triangle', 72, 144)) return;
    const norm = Math.max(0, Math.min(1, maxRpm / 1200));
    this.setLoopTarget('stir', 0.015 + norm * 0.045, 58 + norm * 92);
  }

  /** Smoke generator vapor hiss */
  public updateSmokeLoop(enabled: boolean, rate = 0.6): void {
    if (!enabled) {
      this.setLoopTarget('smoke', 0);
      return;
    }
    if (!this.getOrCreateNoiseLoop('smoke', 'bandpass', 1800, 0.7)) return;
    this.setLoopTarget('smoke', 0.03 + Math.max(0.1, Math.min(1, rate)) * 0.075, 1650 + rate * 700, 0.8);
  }

  /** Electrochemistry cell electrolysis bubbling */
  public updateElectroLoop(active: boolean, currentMa: number): void {
    if (!active || currentMa < 0.2) {
      this.setLoopTarget('electro', 0);
      return;
    }
    if (!this.getOrCreateNoiseLoop('electro', 'bandpass', 2400, 2.2)) return;
    const norm = Math.max(0.05, Math.min(1, currentMa / 45));
    const shimmer = Math.sin(performance.now() * 0.025) * 320;
    this.setLoopTarget('electro', 0.02 + norm * 0.09, 2100 + norm * 1200 + shimmer, 2.4);
  }

  /** Circuits DC power supply / active current subtle hum */
  public updateCircuitHum(active: boolean, voltageV: number, currentMa: number): void {
    if (!active || (voltageV < 0.2 && currentMa < 0.1)) {
      this.setLoopTarget('circuit', 0);
      return;
    }
    if (!this.getOrCreateOscLoop('circuit', 'sine', 120, 240)) return;
    const norm = Math.max(0.05, Math.min(1, (voltageV / 12) * 0.6 + (currentMa / 40) * 0.4));
    this.setLoopTarget('circuit', 0.01 + norm * 0.035, 110 + norm * 55);
  }

  /** Gel Electrophoresis power supply hum + buffer fizz */
  public updateGelLoop(running: boolean, voltageV: number): void {
    if (!running || voltageV < 10) {
      this.setLoopTarget('gel', 0);
      return;
    }
    if (!this.getOrCreateOscLoop('gel', 'sine', 100, 200)) return;
    const norm = Math.max(0.1, Math.min(1, voltageV / 200));
    this.setLoopTarget('gel', 0.014 + norm * 0.04, 88 + norm * 64);
  }

  public silenceAllLoops(): void {
    (Object.keys(this.loops) as ContinuousLoopId[]).forEach((id) => {
      this.setLoopTarget(id, 0);
    });
  }

  // ==================== ONE-SHOT PROCEDURAL SFX ====================

  /** Water / titrant droplet plink */
  public playDropPlink(pitchOffset = 0): void {
    if (!this.throttle('drop', 45)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const baseFreq = 680 + pitchOffset * 180 + (Math.random() - 0.5) * 90;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 0.72, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.68, now + 0.068);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.15, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.095);

    osc.connect(gain);
    gain.connect(master);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  /** Pipette suction slurp on draw/aspirate */
  public playPipetteSuction(): void {
    if (!this.throttle('suction', 90)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master, noise } = ready;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 4.2;
    filter.frequency.setValueAtTime(360, now);
    filter.frequency.exponentialRampToValueAtTime(1450, now + 0.16);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start(now);
    src.stop(now + 0.2);
  }

  /** Granular solid pour/scoop rattle or metallic chunk clink */
  public playSolidRattle(isMetal = false): void {
    if (!this.throttle('solid', 70)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master, noise } = ready;
    const now = ctx.currentTime;

    if (isMetal) {
      // Crisp metallic ping + secondary overtone
      [1850, 2940].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq + (Math.random() - 0.5) * 140, now + idx * 0.014);
        g.gain.setValueAtTime(0.001, now + idx * 0.014);
        g.gain.linearRampToValueAtTime(0.11 / (idx + 1), now + idx * 0.014 + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
        osc.connect(g);
        g.connect(master);
        osc.start(now + idx * 0.014);
        osc.stop(now + 0.18);
      });
      return;
    }

    // Crisp granular crystal/powder cascade bursts
    for (let i = 0; i < 4; i++) {
      const t0 = now + i * 0.032 + Math.random() * 0.012;
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 2400 + Math.random() * 1400;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.09, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.055);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start(t0, Math.random() * 1.2, 0.06);
    }
  }

  /** Borosilicate glassware gentle clink on placement/selection */
  public playGlassClink(intensity = 0.7): void {
    if (!this.throttle('glass', 65)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const now = ctx.currentTime;
    const amp = Math.max(0.15, Math.min(1, intensity)) * 0.1;

    [2150, 3420].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq + (Math.random() - 0.5) * 110, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(amp / (idx + 1), now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0005, now + (idx === 0 ? 0.16 : 0.09));
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + 0.18);
    });
  }

  /** Dramatic borosilicate over-pressure shatter crash */
  public playGlassShatter(): void {
    if (!this.throttle('shatter', 250)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master, noise } = ready;
    const now = ctx.currentTime;

    // Pressure burst thump + high-frequency glass shards
    const burst = ctx.createBufferSource();
    burst.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    burst.connect(hp);
    hp.connect(g);
    g.connect(master);
    burst.start(now);
    burst.stop(now + 0.45);

    for (let i = 0; i < 6; i++) {
      const t0 = now + 0.02 + i * 0.045;
      const osc = ctx.createOscillator();
      const sg = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(2400 + Math.random() * 2800, t0);
      sg.gain.setValueAtTime(0.08, t0);
      sg.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.09);
      osc.connect(sg);
      sg.connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.1);
    }
  }

  /** Piezo lighter click + flame whoosh */
  public playLighterIgnite(): void {
    if (!this.throttle('ignite', 120)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master, noise } = ready;
    const now = ctx.currentTime;

    // Sharp piezo click
    const click = ctx.createOscillator();
    const cg = ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(3200, now);
    click.frequency.exponentialRampToValueAtTime(750, now + 0.015);
    cg.gain.setValueAtTime(0.14, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.02);
    click.connect(cg);
    cg.connect(master);
    click.start(now);
    click.stop(now + 0.025);

    // Ignition gas whoosh
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(420, now + 0.02);
    bp.frequency.exponentialRampToValueAtTime(180, now + 0.24);
    bp.Q.value = 1.4;
    const wg = ctx.createGain();
    wg.gain.setValueAtTime(0.001, now + 0.015);
    wg.gain.linearRampToValueAtTime(0.22, now + 0.055);
    wg.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    src.connect(bp);
    bp.connect(wg);
    wg.connect(master);
    src.start(now + 0.015);
    src.stop(now + 0.28);
  }

  /** Hydrogen pop / exothermic spark burst */
  public playReactionPop(): void {
    if (!this.throttle('pop', 180)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master, noise } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.14);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.18);

    const src = ctx.createBufferSource();
    src.buffer = noise;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.18, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    src.connect(ng);
    ng.connect(master);
    src.start(now);
    src.stop(now + 0.14);
  }

  /** Elephant toothpaste / foam eruption frothy whoosh */
  public playFoamWhoosh(): void {
    if (!this.throttle('foam', 300)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master, noise } = ready;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(480, now);
    bp.frequency.exponentialRampToValueAtTime(1600, now + 0.45);
    bp.Q.value = 1.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.2, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    src.connect(bp);
    bp.connect(g);
    g.connect(master);
    src.start(now);
    src.stop(now + 0.68);
  }

  /** Hot ice / rapid crystallization shimmering chime */
  public playCrystalChime(): void {
    if (!this.throttle('crystal', 250)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const now = ctx.currentTime;

    [1568, 2093, 2637, 3136].forEach((freq, idx) => {
      const t0 = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.06, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.35);
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.38);
    });
  }

  /** Analytical balance crisp LCD beep */
  public playBalanceBeep(): void {
    if (!this.throttle('beep', 90)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2480, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.08, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.075);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  /** Laser pointer toggle chirp */
  public playLaserToggle(on: boolean): void {
    if (!this.throttle('laser', 80)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(on ? 880 : 1320, now);
    osc.frequency.exponentialRampToValueAtTime(on ? 1760 : 660, now + 0.07);
    g.gain.setValueAtTime(0.07, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.085);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  /** Breadboard mechanical toggle switch click */
  public playSwitchClick(closed: boolean): void {
    if (!this.throttle('switch', 45)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(closed ? 1400 : 980, now);
    osc.frequency.exponentialRampToValueAtTime(closed ? 480 : 320, now + 0.022);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.032);
  }

  /** Subtle potentiometer / dial tick */
  public playDialTick(): void {
    if (!this.throttle('dial', 45)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1150, now);
    g.gain.setValueAtTime(0.045, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.018);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.022);
  }

  /** Over-current LED burnout sharp pop + electrical sizzle */
  public playLedBurnout(): void {
    if (!this.throttle('led_burn', 250)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master, noise } = ready;
    const now = ctx.currentTime;

    const pop = ctx.createOscillator();
    const pg = ctx.createGain();
    pop.type = 'sawtooth';
    pop.frequency.setValueAtTime(420, now);
    pop.frequency.exponentialRampToValueAtTime(65, now + 0.06);
    pg.gain.setValueAtTime(0.24, now);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    pop.connect(pg);
    pg.connect(master);
    pop.start(now);
    pop.stop(now + 0.08);

    const sizzle = ctx.createBufferSource();
    sizzle.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3400;
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.16, now + 0.02);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    sizzle.connect(hp);
    hp.connect(sg);
    sg.connect(master);
    sizzle.start(now + 0.02);
    sizzle.stop(now + 0.34);
  }

  /** Bio-Lab assay / gel start chime */
  public playBioPing(): void {
    if (!this.throttle('bio', 120)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const now = ctx.currentTime;

    [660, 990].forEach((f, idx) => {
      const t0 = now + idx * 0.06;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.065, t0);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.14);
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.16);
    });
  }

  /** Bench tool actions (centrifuge whir, mortar grind, vacuum hiss, syringe push) */
  public playToolAction(kind: 'grind' | 'spin' | 'hiss' | 'dip' | 'click' = 'click'): void {
    if (!this.throttle(`tool_${kind}`, 90)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master, noise } = ready;
    const now = ctx.currentTime;

    if (kind === 'grind') {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(920, now);
      bp.Q.value = 2.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.14, now + 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      src.connect(bp);
      bp.connect(g);
      g.connect(master);
      src.start(now);
      src.stop(now + 0.3);
      return;
    }

    if (kind === 'spin') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.32);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.08, now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + 0.38);
      return;
    }

    if (kind === 'hiss') {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2200;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      src.connect(hp);
      hp.connect(g);
      g.connect(master);
      src.start(now);
      src.stop(now + 0.24);
      return;
    }

    if (kind === 'dip') {
      this.playDropPlink(-0.3);
      return;
    }

    this.playUiClick();
  }

  /** Clean subtle UI click for navigation & workspace switches */
  public playUiClick(): void {
    if (!this.throttle('ui', 40)) return;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(540, now + 0.028);
    g.gain.setValueAtTime(0.05, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.032);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.036);
  }
}

export const soundEngine = new ChemVerseSoundEngine();
