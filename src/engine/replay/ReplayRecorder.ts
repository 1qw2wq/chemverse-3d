/**
 * Deterministic 30–60 Hz Circular Ring-Buffer Replay Recorder.
 * Features:
 * - 3-second pre-trigger buffer preserved automatically on auto-trigger events
 * - Auto-triggers: drop impact, rate spike, |dT/dt| > 2 °C/s, gas/smoke eruption,
 *   precipitate formation, over-pressure / vessel shatter
 * - Smooth keyframe interpolation across positions, rotations, fluid shaders, colors, telemetry & circuits
 * - A-B loop playback range & JSON serialization / deserialization
 *
 * Pure TypeScript (zero React / Three.js imports).
 */
import type {
  CompactCircuitSnapshot,
  CompactVesselSnapshot,
  ReplayKeyframe,
  VesselState,
} from '@/engine/types';

export type ReplayTriggerReason =
  | 'manual'
  | 'drop_impact'
  | 'rate_spike'
  | 'temp_spike'
  | 'gas_smoke_eruption'
  | 'precipitate'
  | 'over_pressure';

export interface ReplayEventMarker {
  t: number;
  tag: string;
  reason: ReplayTriggerReason;
  vesselId?: string;
}

export interface ReplayRecorderConfig {
  sampleRateHz?: number;
  preTriggerSeconds?: number;
  maxDurationSeconds?: number;
  tempRateThresholdCPerSec?: number;
  rateSpikeThreshold?: number;
  smokeRateThreshold?: number;
  overPressurePaThreshold?: number;
  dropVelocityThreshold?: number;
}

export interface SerializedReplayData {
  version: 1;
  sampleRateHz: number;
  preTriggerSeconds: number;
  maxDurationSeconds: number;
  loopA: number | null;
  loopB: number | null;
  keyframes: ReplayKeyframe[];
  markers: ReplayEventMarker[];
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpTuple3(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [200, 220, 240];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function lerpHex(hexA: string, hexB: string, t: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = clamp(Math.round(lerp(a[0], b[0], t)), 0, 255).toString(16).padStart(2, '0');
  const g = clamp(Math.round(lerp(a[1], b[1], t)), 0, 255).toString(16).padStart(2, '0');
  const bl = clamp(Math.round(lerp(a[2], b[2], t)), 0, 255).toString(16).padStart(2, '0');
  return `#${r}${g}${bl}`;
}

export function createCompactVesselSnapshot(v: VesselState): CompactVesselSnapshot {
  return {
    id: v.id,
    position: [v.position[0], v.position[1], v.position[2]],
    rotation: [v.rotation[0], v.rotation[1], v.rotation[2]],
    volumeMl: v.volumeMl,
    temperatureK: v.temperatureK,
    pressurePa: v.pressurePa,
    stirRpm: v.stirRpm,
    pH: v.pH,
    baseColorHex: v.baseColorHex,
    baseOpacity: v.baseOpacity,
    emissiveIntensity: v.emissiveIntensity,
    emissiveGlowHex: v.emissiveGlowHex,
    sedimentHeight: v.sedimentHeight,
    crystalProgress: v.crystalProgress,
    foamExpansion: v.foamExpansion,
    plumes: v.plumes.map((p) => ({
      ...p,
      originLocal: [p.originLocal[0], p.originLocal[1], p.originLocal[2]],
    })),
    smokeEmissions: v.smokeEmissions.map((s) => ({ ...s })),
  };
}

function cloneKeyframe(kf: ReplayKeyframe): ReplayKeyframe {
  return {
    t: kf.t,
    vessels: kf.vessels.map((v) => ({
      ...v,
      position: [v.position[0], v.position[1], v.position[2]],
      rotation: [v.rotation[0], v.rotation[1], v.rotation[2]],
      plumes: v.plumes.map((p) => ({
        ...p,
        originLocal: [p.originLocal[0], p.originLocal[1], p.originLocal[2]],
      })),
      smokeEmissions: v.smokeEmissions.map((s) => ({ ...s })),
    })),
    telemetry: { ...kf.telemetry },
    circuit: kf.circuit
      ? {
          nodeVoltages: { ...kf.circuit.nodeVoltages },
          branchCurrentsMa: { ...kf.circuit.branchCurrentsMa },
          ledBrightness: { ...kf.circuit.ledBrightness },
          cellVoltageV: kf.circuit.cellVoltageV,
        }
      : undefined,
    eventTag: kf.eventTag,
    prngSeed: kf.prngSeed,
  };
}

export class ReplayRecorder {
  public readonly sampleRateHz: number;
  public readonly preTriggerSeconds: number;
  public readonly maxDurationSeconds: number;

  private readonly preTriggerCapacity: number;
  private readonly captureCapacity: number;
  private readonly tempRateThreshold: number;
  private readonly rateSpikeThreshold: number;
  private readonly smokeRateThreshold: number;
  private readonly overPressurePaThreshold: number;
  private readonly dropVelocityThreshold: number;

  // Circular ring buffer for continuous 3s pre-trigger window
  private ringBuffer: Array<ReplayKeyframe | undefined>;
  private ringWriteIndex = 0;
  private ringCount = 0;

  // Committed recording timeline
  private keyframes: ReplayKeyframe[] = [];
  private markers: ReplayEventMarker[] = [];

  private isRecording = false;
  private autoTriggerEnabled = true;
  private loopA: number | null = null;
  private loopB: number | null = null;
  private lastSampleTime = -Infinity;
  private lastTriggerTime = -Infinity;
  private prngSeedCounter = 1337;

  // Previous state cache for derivative-based trigger checks
  private prevTempByVessel = new Map<string, { t: number; tempK: number }>();
  private prevPosByVessel = new Map<string, { t: number; y: number; vy: number }>();
  private prevSedimentByVessel = new Map<string, number>();
  private prevRateByVessel = new Map<string, number>();

  constructor(config: ReplayRecorderConfig = {}) {
    this.sampleRateHz = clamp(config.sampleRateHz ?? 60, 10, 120);
    this.preTriggerSeconds = clamp(config.preTriggerSeconds ?? 3, 1, 10);
    this.maxDurationSeconds = clamp(config.maxDurationSeconds ?? 30, 5, 180);

    this.preTriggerCapacity = Math.max(10, Math.ceil(this.sampleRateHz * this.preTriggerSeconds));
    this.captureCapacity = Math.max(
      this.preTriggerCapacity,
      Math.ceil(this.sampleRateHz * this.maxDurationSeconds)
    );

    this.tempRateThreshold = config.tempRateThresholdCPerSec ?? 2.0;
    this.rateSpikeThreshold = config.rateSpikeThreshold ?? 0.02;
    this.smokeRateThreshold = config.smokeRateThreshold ?? 0.02;
    this.overPressurePaThreshold = config.overPressurePaThreshold ?? 180000;
    this.dropVelocityThreshold = config.dropVelocityThreshold ?? 1.2;

    this.ringBuffer = new Array<ReplayKeyframe | undefined>(this.preTriggerCapacity);
  }

  public get recording(): boolean {
    return this.isRecording;
  }

  public get autoTrigger(): boolean {
    return this.autoTriggerEnabled;
  }

  public setAutoTrigger(enabled: boolean): void {
    this.autoTriggerEnabled = enabled;
  }

  public getLoopBounds(): { loopA: number | null; loopB: number | null } {
    return { loopA: this.loopA, loopB: this.loopB };
  }

  public setLoopBounds(loopA: number | null, loopB: number | null): void {
    const a = loopA !== null && Number.isFinite(loopA) ? loopA : null;
    const b = loopB !== null && Number.isFinite(loopB) ? loopB : null;
    if (a !== null && b !== null && b < a) {
      this.loopA = b;
      this.loopB = a;
    } else {
      this.loopA = a;
      this.loopB = b;
    }
  }

  /** Resolves a playback time respecting optional A-B loop bounds. */
  public resolveLoopTime(t: number): number {
    const { start, end } = this.getTimeRange();
    const safeT = Number.isFinite(t) ? t : start;
    if (this.loopA !== null && this.loopB !== null && this.loopB > this.loopA) {
      const span = this.loopB - this.loopA;
      if (safeT >= this.loopB) {
        return this.loopA + ((safeT - this.loopA) % span);
      }
      if (safeT < this.loopA) {
        return this.loopA;
      }
      return safeT;
    }
    return clamp(safeT, start, end);
  }

  public getTimeRange(): { start: number; end: number; duration: number } {
    const first = this.keyframes[0];
    const last = this.keyframes[this.keyframes.length - 1];
    if (!first || !last) {
      return { start: 0, end: 0, duration: 0 };
    }
    return { start: first.t, end: last.t, duration: Math.max(0, last.t - first.t) };
  }

  public getKeyframeCount(): number {
    return this.keyframes.length;
  }

  public getKeyframes(): readonly ReplayKeyframe[] {
    return this.keyframes;
  }

  public getEventMarkers(): readonly ReplayEventMarker[] {
    return this.markers;
  }

  public getPreTriggerCount(): number {
    return this.ringCount;
  }

  /** Starts manual or triggered recording, prepending the 3-second circular pre-trigger buffer. */
  public startRecording(reason: ReplayTriggerReason = 'manual', eventTime?: number): void {
    if (this.isRecording) return;
    this.isRecording = true;

    if (this.keyframes.length === 0) {
      const preFrames = this.drainPreTriggerFrames();
      this.keyframes = preFrames;
    }

    const t = eventTime ?? this.keyframes[this.keyframes.length - 1]?.t ?? 0;
    this.markers.push({ t, tag: reason, reason });
    this.lastTriggerTime = t;
  }

  public stopRecording(): void {
    this.isRecording = false;
  }

  public clear(): void {
    this.isRecording = false;
    this.keyframes = [];
    this.markers = [];
    this.ringBuffer = new Array<ReplayKeyframe | undefined>(this.preTriggerCapacity);
    this.ringWriteIndex = 0;
    this.ringCount = 0;
    this.loopA = null;
    this.loopB = null;
    this.lastSampleTime = -Infinity;
    this.lastTriggerTime = -Infinity;
    this.prevTempByVessel.clear();
    this.prevPosByVessel.clear();
    this.prevSedimentByVessel.clear();
    this.prevRateByVessel.clear();
  }

  private pushRing(kf: ReplayKeyframe): void {
    this.ringBuffer[this.ringWriteIndex] = kf;
    this.ringWriteIndex = (this.ringWriteIndex + 1) % this.preTriggerCapacity;
    if (this.ringCount < this.preTriggerCapacity) {
      this.ringCount += 1;
    }
  }

  private drainPreTriggerFrames(): ReplayKeyframe[] {
    const out: ReplayKeyframe[] = [];
    const startIdx =
      this.ringCount < this.preTriggerCapacity ? 0 : this.ringWriteIndex;
    for (let i = 0; i < this.ringCount; i++) {
      const idx = (startIdx + i) % this.preTriggerCapacity;
      const frame = this.ringBuffer[idx];
      if (frame) {
        out.push(cloneKeyframe(frame));
      }
    }
    return out;
  }

  /**
   * Evaluates all physics/chemistry auto-trigger rules against live vessels.
   */
  public detectAutoTrigger(
    t: number,
    vessels: VesselState[],
    eventTag?: string
  ): { reason: ReplayTriggerReason; vesselId?: string } | null {
    if (eventTag) {
      const lower = eventTag.toLowerCase();
      if (lower.includes('drop') || lower.includes('impact')) {
        return { reason: 'drop_impact' };
      }
      if (lower.includes('over_pressure') || lower.includes('shatter')) {
        return { reason: 'over_pressure' };
      }
      if (lower.includes('smoke') || lower.includes('foam')) {
        return { reason: 'gas_smoke_eruption' };
      }
      if (lower.includes('precip')) {
        return { reason: 'precipitate' };
      }
    }

    for (let i = 0; i < vessels.length; i++) {
      const v = vessels[i];
      if (!v) continue;

      // 1. Over-pressure / shatter trigger
      if (v.shattered || v.pressurePa >= this.overPressurePaThreshold) {
        return { reason: 'over_pressure', vesselId: v.id };
      }

      // 2. Temperature rate spike (|dT/dt| > 2 °C/s)
      const prevT = this.prevTempByVessel.get(v.id);
      if (prevT && t - prevT.t > 1e-6 && Number.isFinite(v.temperatureK) && Number.isFinite(prevT.tempK)) {
        const dt = t - prevT.t;
        const dTdt = Math.abs(v.temperatureK - prevT.tempK) / dt;
        if (dTdt > this.tempRateThreshold) {
          return { reason: 'temp_spike', vesselId: v.id };
        }
      }

      // 3. Drop impact (rapid vertical deceleration)
      const prevP = this.prevPosByVessel.get(v.id);
      if (prevP && t - prevP.t > 1e-6) {
        const dt = t - prevP.t;
        const vy = (v.position[1] - prevP.y) / dt;
        if (prevP.vy < -this.dropVelocityThreshold && Math.abs(vy) < 0.25) {
          return { reason: 'drop_impact', vesselId: v.id };
        }
      }

      // 4. Reaction rate spike
      const maxRate = Object.values(v.activeReactionRates).reduce(
        (m, r) => (r > m ? r : m),
        0
      );
      const prevRate = this.prevRateByVessel.get(v.id) ?? 0;
      if (maxRate >= this.rateSpikeThreshold && maxRate - prevRate >= this.rateSpikeThreshold * 0.5) {
        return { reason: 'rate_spike', vesselId: v.id };
      }

      // 5. Gas / smoke eruption
      const maxSmoke = v.smokeEmissions.reduce(
        (m, s) => (s.rateMolPerSec > m ? s.rateMolPerSec : m),
        0
      );
      if (maxSmoke >= this.smokeRateThreshold) {
        return { reason: 'gas_smoke_eruption', vesselId: v.id };
      }

      // 6. Precipitate formation
      const prevSed = this.prevSedimentByVessel.get(v.id) ?? 0;
      if (v.sedimentHeight - prevSed >= 0.025) {
        return { reason: 'precipitate', vesselId: v.id };
      }
    }

    return null;
  }

  private updateTriggerCaches(t: number, vessels: VesselState[]): void {
    for (let i = 0; i < vessels.length; i++) {
      const v = vessels[i];
      if (!v) continue;

      const prevP = this.prevPosByVessel.get(v.id);
      const vy = prevP && t > prevP.t ? (v.position[1] - prevP.y) / (t - prevP.t) : 0;
      this.prevPosByVessel.set(v.id, { t, y: v.position[1], vy });
      this.prevTempByVessel.set(v.id, { t, tempK: v.temperatureK });
      this.prevSedimentByVessel.set(v.id, v.sedimentHeight);

      const maxRate = Object.values(v.activeReactionRates).reduce(
        (m, r) => (r > m ? r : m),
        0
      );
      this.prevRateByVessel.set(v.id, maxRate);
    }
  }

  /**
   * Records a simulation tick. Respects sampleRateHz throttling unless an explicit eventTag fires.
   * Always feeds the 3-second pre-trigger circular buffer.
   */
  public recordTick(
    t: number,
    vessels: VesselState[],
    telemetry: Record<string, number> = {},
    circuit?: CompactCircuitSnapshot,
    eventTag?: string
  ): ReplayEventMarker | null {
    if (!Number.isFinite(t)) {
      return null;
    }
    const minInterval = 1 / this.sampleRateHz;
    const isForced = Boolean(eventTag);
    if (!isForced && t - this.lastSampleTime < minInterval - 1e-6) {
      return null;
    }

    let triggeredMarker: ReplayEventMarker | null = null;
    if (this.autoTriggerEnabled && t - this.lastTriggerTime > 0.75) {
      const hit = this.detectAutoTrigger(t, vessels, eventTag);
      if (hit) {
        const tag = eventTag ?? hit.reason;
        triggeredMarker = {
          t,
          tag,
          reason: hit.reason,
          vesselId: hit.vesselId,
        };
        if (!this.isRecording) {
          this.isRecording = true;
          this.keyframes = this.drainPreTriggerFrames();
        }
        this.markers.push(triggeredMarker);
        this.lastTriggerTime = t;
      }
    }

    this.updateTriggerCaches(t, vessels);
    this.lastSampleTime = t;
    this.prngSeedCounter = (this.prngSeedCounter * 1664525 + 1013904223) >>> 0;

    const kf: ReplayKeyframe = {
      t,
      vessels: vessels.map(createCompactVesselSnapshot),
      telemetry: { ...telemetry },
      circuit: circuit
        ? {
            nodeVoltages: { ...circuit.nodeVoltages },
            branchCurrentsMa: { ...circuit.branchCurrentsMa },
            ledBrightness: { ...circuit.ledBrightness },
            cellVoltageV: circuit.cellVoltageV,
          }
        : undefined,
      eventTag: triggeredMarker?.tag ?? eventTag,
      prngSeed: this.prngSeedCounter,
    };

    if (this.isRecording) {
      this.keyframes.push(kf);
      if (this.keyframes.length > this.captureCapacity) {
        this.keyframes.shift();
        const earliest = this.keyframes[0]?.t ?? 0;
        this.markers = this.markers.filter((m) => m.t >= earliest);
      }
    } else {
      this.pushRing(kf);
    }

    return triggeredMarker;
  }

  /**
   * Returns a smoothly interpolated ReplayKeyframe at arbitrary simulation time `t`.
   */
  public interpolateKeyframe(t: number): ReplayKeyframe | null {
    const n = this.keyframes.length;
    if (n === 0) return null;
    if (n === 1) return cloneKeyframe(this.keyframes[0]!);

    const first = this.keyframes[0]!;
    const last = this.keyframes[n - 1]!;
    if (!Number.isFinite(t) || t <= first.t) return cloneKeyframe(first);
    if (t >= last.t) return cloneKeyframe(last);

    // Binary search for bracketing keyframes
    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.keyframes[mid]?.t ?? 0) <= t) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const a = this.keyframes[lo]!;
    const b = this.keyframes[hi]!;
    const span = b.t - a.t;
    const f = span > 1e-9 ? clamp((t - a.t) / span, 0, 1) : 0;

    const bMap = new Map<string, CompactVesselSnapshot>(b.vessels.map((v) => [v.id, v]));
    const vessels: CompactVesselSnapshot[] = a.vessels.map((va) => {
      const vb = bMap.get(va.id);
      if (!vb) {
        return {
          ...va,
          position: [va.position[0], va.position[1], va.position[2]],
          rotation: [va.rotation[0], va.rotation[1], va.rotation[2]],
          plumes: va.plumes.map((p) => ({
            ...p,
            originLocal: [p.originLocal[0], p.originLocal[1], p.originLocal[2]],
          })),
          smokeEmissions: va.smokeEmissions.map((s) => ({ ...s })),
        };
      }
      return {
        id: va.id,
        position: lerpTuple3(va.position, vb.position, f),
        rotation: lerpTuple3(va.rotation, vb.rotation, f),
        volumeMl: lerp(va.volumeMl, vb.volumeMl, f),
        temperatureK: lerp(va.temperatureK, vb.temperatureK, f),
        pressurePa: lerp(va.pressurePa, vb.pressurePa, f),
        stirRpm: lerp(va.stirRpm, vb.stirRpm, f),
        pH: lerp(va.pH, vb.pH, f),
        baseColorHex: lerpHex(va.baseColorHex, vb.baseColorHex, f),
        baseOpacity: lerp(va.baseOpacity, vb.baseOpacity, f),
        emissiveIntensity: lerp(va.emissiveIntensity, vb.emissiveIntensity, f),
        emissiveGlowHex:
          va.emissiveGlowHex && vb.emissiveGlowHex
            ? lerpHex(va.emissiveGlowHex, vb.emissiveGlowHex, f)
            : f < 0.5
              ? va.emissiveGlowHex
              : vb.emissiveGlowHex,
        sedimentHeight: lerp(va.sedimentHeight, vb.sedimentHeight, f),
        crystalProgress: lerp(va.crystalProgress, vb.crystalProgress, f),
        foamExpansion: lerp(va.foamExpansion, vb.foamExpansion, f),
        plumes: va.plumes.map((pa) => {
          const pb = vb.plumes.find((x) => x.id === pa.id);
          if (!pb) return { ...pa, originLocal: [...pa.originLocal] as [number, number, number] };
          return {
            ...pa,
            originLocal: lerpTuple3(pa.originLocal, pb.originLocal, f),
            radius: lerp(pa.radius, pb.radius, f),
            intensity: lerp(pa.intensity, pb.intensity, f),
            ageSec: lerp(pa.ageSec, pb.ageSec, f),
            colorHex: lerpHex(pa.colorHex, pb.colorHex, f),
          };
        }),
        smokeEmissions: (f < 0.5 ? va.smokeEmissions : vb.smokeEmissions).map((s) => ({ ...s })),
      };
    });

    // Telemetry interpolation
    const telemetry: Record<string, number> = {};
    const keys = new Set([...Object.keys(a.telemetry), ...Object.keys(b.telemetry)]);
    for (const k of keys) {
      const av = a.telemetry[k];
      const bv = b.telemetry[k];
      if (av !== undefined && bv !== undefined) {
        telemetry[k] = lerp(av, bv, f);
      } else {
        telemetry[k] = av ?? bv ?? 0;
      }
    }

    // Circuit interpolation
    let circuit: CompactCircuitSnapshot | undefined;
    if (a.circuit && b.circuit) {
      const nodeVoltages: Record<string, number> = {};
      for (const k of new Set([...Object.keys(a.circuit.nodeVoltages), ...Object.keys(b.circuit.nodeVoltages)])) {
        nodeVoltages[k] = lerp(a.circuit.nodeVoltages[k] ?? 0, b.circuit.nodeVoltages[k] ?? 0, f);
      }
      const branchCurrentsMa: Record<string, number> = {};
      for (const k of new Set([...Object.keys(a.circuit.branchCurrentsMa), ...Object.keys(b.circuit.branchCurrentsMa)])) {
        branchCurrentsMa[k] = lerp(a.circuit.branchCurrentsMa[k] ?? 0, b.circuit.branchCurrentsMa[k] ?? 0, f);
      }
      const ledBrightness: Record<string, number> = {};
      for (const k of new Set([...Object.keys(a.circuit.ledBrightness), ...Object.keys(b.circuit.ledBrightness)])) {
        ledBrightness[k] = lerp(a.circuit.ledBrightness[k] ?? 0, b.circuit.ledBrightness[k] ?? 0, f);
      }
      circuit = {
        nodeVoltages,
        branchCurrentsMa,
        ledBrightness,
        cellVoltageV: lerp(a.circuit.cellVoltageV, b.circuit.cellVoltageV, f),
      };
    }

    return {
      t,
      vessels,
      telemetry,
      circuit,
      eventTag: f < 0.5 ? a.eventTag : b.eventTag,
      prngSeed: f < 0.5 ? a.prngSeed : b.prngSeed,
    };
  }

  /** Serializes captured timeline, markers, and loop bounds into JSON. */
  public serialize(): string {
    const payload: SerializedReplayData = {
      version: 1,
      sampleRateHz: this.sampleRateHz,
      preTriggerSeconds: this.preTriggerSeconds,
      maxDurationSeconds: this.maxDurationSeconds,
      loopA: this.loopA,
      loopB: this.loopB,
      keyframes: this.keyframes,
      markers: this.markers,
    };
    return JSON.stringify(payload);
  }

  /** Loads serialized JSON replay data back into the recorder. */
  public deserialize(json: string): void {
    const data = JSON.parse(json) as Partial<SerializedReplayData>;
    if (!Array.isArray(data.keyframes)) {
      throw new Error('Invalid replay payload: missing keyframes array.');
    }
    this.keyframes = data.keyframes
      .filter((kf) => kf && Number.isFinite(kf.t) && Array.isArray(kf.vessels))
      .map(cloneKeyframe)
      .sort((a, b) => a.t - b.t);
    this.markers = Array.isArray(data.markers)
      ? data.markers.filter((m) => m && Number.isFinite(m.t)).map((m) => ({ ...m }))
      : [];
    const a = typeof data.loopA === 'number' && Number.isFinite(data.loopA) ? data.loopA : null;
    const b = typeof data.loopB === 'number' && Number.isFinite(data.loopB) ? data.loopB : null;
    this.setLoopBounds(a, b);
    this.lastSampleTime = -Infinity;
    this.isRecording = false;
  }
}
