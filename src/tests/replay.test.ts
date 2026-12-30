import { describe, expect, it } from 'vitest';
import { ReplayRecorder } from '@/engine/replay/ReplayRecorder';
import type { VesselState } from '@/engine/types';

function makeVessel(overrides: Partial<VesselState> = {}): VesselState {
  return {
    id: 'v1',
    label: 'Beaker',
    kind: 'beaker',
    capacityMl: 250,
    volumeMl: 100,
    position: [0, 0.78, 0],
    rotation: [0, 0, 0],
    sealed: false,
    inFumeHood: false,
    hasStirBar: true,
    temperatureK: 298.15,
    pressurePa: 101325,
    stirRpm: 200,
    heatPower: 0,
    contents: { h2o: 5.55 },
    pH: 7.0,
    baseColorHex: '#0000ff',
    baseOpacity: 0.4,
    emissiveIntensity: 0,
    plumes: [],
    smokeEmissions: [],
    sedimentHeight: 0,
    sedimentColorHex: '#facc15',
    crystalProgress: 0,
    foamExpansion: 0,
    activeReactionRates: {},
    ...overrides,
  };
}

describe('ChemVerse 3D — ReplayRecorder', () => {
  it('retains a 3-second pre-trigger circular buffer when auto-trigger fires', () => {
    const rec = new ReplayRecorder({ sampleRateHz: 30, preTriggerSeconds: 3 });

    // Feed 4 seconds of idle frames at 30 Hz (120 frames); buffer keeps latest 90 frames (~3s)
    for (let i = 0; i < 120; i++) {
      const t = i / 30;
      const m = rec.recordTick(t, [makeVessel()], { tempC: 25 });
      expect(m).toBeNull();
    }
    expect(rec.recording).toBe(false);
    expect(rec.getPreTriggerCount()).toBe(90);

    // Trigger temp spike (> 2 C/s)
    const spikeTime = 120 / 30;
    const marker = rec.recordTick(
      spikeTime,
      [makeVessel({ temperatureK: 305.15 })],
      { tempC: 32 }
    );
    expect(marker).not.toBeNull();
    expect(marker!.reason).toBe('temp_spike');
    expect(rec.recording).toBe(true);
    // 90 pre-trigger frames + 1 trigger frame
    expect(rec.getKeyframeCount()).toBe(91);
    const range = rec.getTimeRange();
    expect(range.duration).toBeGreaterThanOrEqual(2.9);
  });

  it('auto-triggers on over-pressure, gas/smoke eruption, precipitate, rate spike, and drop impact', () => {
    const rec = new ReplayRecorder({ sampleRateHz: 60 });
    expect(
      rec.detectAutoTrigger(1.0, [makeVessel({ pressurePa: 250000 })])?.reason
    ).toBe('over_pressure');
    expect(
      rec.detectAutoTrigger(1.0, [
        makeVessel({
          smokeEmissions: [
            {
              gasId: 'nh4cl',
              rateMolPerSec: 0.1,
              molarMass: 53.5,
              temperatureK: 310,
              colorHex: '#ffffff',
              opacity: 0.9,
              buoyancyFactor: -0.7,
            },
          ],
        }),
      ])?.reason
    ).toBe('gas_smoke_eruption');
    expect(
      rec.detectAutoTrigger(1.0, [makeVessel({ activeReactionRates: { rxn: 0.08 } })])?.reason
    ).toBe('rate_spike');
    expect(
      rec.detectAutoTrigger(1.0, [makeVessel({ sedimentHeight: 0.08 })])?.reason
    ).toBe('precipitate');
    expect(rec.detectAutoTrigger(1.0, [makeVessel()], 'drop_impact')?.reason).toBe(
      'drop_impact'
    );
  });

  it('smoothly interpolates vessel state, colors, telemetry, and circuit values between keyframes', () => {
    const rec = new ReplayRecorder({ sampleRateHz: 30 });
    rec.startRecording('manual', 0);

    rec.recordTick(
      0,
      [makeVessel({ temperatureK: 300, baseColorHex: '#000000', position: [0, 0, 0] })],
      { pH: 2.0 },
      {
        nodeVoltages: { n1: 0 },
        branchCurrentsMa: { r1: 0 },
        ledBrightness: { led1: 0 },
        cellVoltageV: 1.0,
      }
    );
    rec.recordTick(
      1,
      [makeVessel({ temperatureK: 320, baseColorHex: '#ffffff', position: [1, 2, 3] })],
      { pH: 12.0 },
      {
        nodeVoltages: { n1: 5 },
        branchCurrentsMa: { r1: 20 },
        ledBrightness: { led1: 1 },
        cellVoltageV: 1.1,
      }
    );

    const mid = rec.interpolateKeyframe(0.5);
    expect(mid).not.toBeNull();
    expect(mid!.vessels[0]!.temperatureK).toBeCloseTo(310, 2);
    expect(mid!.vessels[0]!.position[0]).toBeCloseTo(0.5, 2);
    expect(mid!.vessels[0]!.position[2]).toBeCloseTo(1.5, 2);
    expect(mid!.vessels[0]!.baseColorHex).toBe('#808080');
    expect(mid!.telemetry['pH']).toBeCloseTo(7.0, 2);
    expect(mid!.circuit!.nodeVoltages['n1']).toBeCloseTo(2.5, 2);
    expect(mid!.circuit!.ledBrightness['led1']).toBeCloseTo(0.5, 2);
  });

  it('wraps A-B loop playback bounds and round-trips JSON serialization', () => {
    const rec = new ReplayRecorder({ sampleRateHz: 20 });
    rec.startRecording('manual', 0);
    for (let i = 0; i <= 10; i++) {
      rec.recordTick(i * 0.1, [makeVessel({ temperatureK: 298 + i })], { step: i });
    }
    rec.setLoopBounds(0.2, 0.6);
    expect(rec.resolveLoopTime(0.7)).toBeCloseTo(0.3, 4);
    expect(rec.resolveLoopTime(0.1)).toBeCloseTo(0.2, 4);

    const json = rec.serialize();
    const restored = new ReplayRecorder();
    restored.deserialize(json);

    expect(restored.getKeyframeCount()).toBe(rec.getKeyframeCount());
    expect(restored.getLoopBounds()).toEqual({ loopA: 0.2, loopB: 0.6 });
    expect(restored.getEventMarkers().length).toBeGreaterThanOrEqual(1);
    const interp = restored.interpolateKeyframe(0.45);
    expect(interp!.vessels[0]!.temperatureK).toBeCloseTo(302.5, 1);
  });

  it('handles empty buffer, single keyframe, A>B swap, NaN inputs, out-of-range seek, and unsorted deserialize', () => {
    const rec = new ReplayRecorder({ sampleRateHz: 30 });
    expect(rec.interpolateKeyframe(0)).toBeNull();
    expect(rec.resolveLoopTime(5)).toBe(0);
    expect(rec.recordTick(Number.NaN, [makeVessel()])).toBeNull();

    // Single frame
    rec.startRecording('manual', 2.0);
    rec.recordTick(2.0, [makeVessel({ temperatureK: 301 })], { a: 1 });
    expect(rec.interpolateKeyframe(0)?.vessels[0]?.temperatureK).toBe(301);
    expect(rec.interpolateKeyframe(99)?.vessels[0]?.temperatureK).toBe(301);
    expect(rec.interpolateKeyframe(Number.NaN)?.vessels[0]?.temperatureK).toBe(301);

    // Inverted loop bounds auto-swap & NaN bounds normalize to null
    rec.setLoopBounds(5.0, 2.0);
    expect(rec.getLoopBounds()).toEqual({ loopA: 2.0, loopB: 5.0 });
    rec.setLoopBounds(Number.NaN, Number.POSITIVE_INFINITY);
    expect(rec.getLoopBounds()).toEqual({ loopA: null, loopB: null });

    // Unsorted deserialize auto-sorts keyframes & filters malformed entries
    const unsortedPayload = JSON.stringify({
      version: 1,
      keyframes: [
        { t: 2.0, vessels: [makeVessel({ temperatureK: 320 })], telemetry: {}, prngSeed: 2 },
        { t: Number.NaN, vessels: [], telemetry: {}, prngSeed: 99 },
        { t: 0.0, vessels: [makeVessel({ temperatureK: 300 })], telemetry: {}, prngSeed: 1 },
      ],
      markers: [{ t: 1.0, tag: 'ok', reason: 'manual' }],
      loopA: 2.0,
      loopB: 0.0,
    });
    rec.deserialize(unsortedPayload);
    expect(rec.getKeyframeCount()).toBe(2);
    expect(rec.getLoopBounds()).toEqual({ loopA: 0.0, loopB: 2.0 });
    expect(rec.interpolateKeyframe(1.0)?.vessels[0]?.temperatureK).toBeCloseTo(310, 2);
    expect(rec.resolveLoopTime(-10)).toBe(0.0);
    expect(rec.resolveLoopTime(Number.NaN)).toBe(0.0);
  });
});
