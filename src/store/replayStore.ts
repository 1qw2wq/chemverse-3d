import { create } from 'zustand';
import type { ReplayKeyframe } from '@/engine/types';
import {
  ReplayRecorder,
  type ReplayEventMarker as RecorderMarker,
} from '@/engine/replay/ReplayRecorder';
import { registerReplaySnapshotGetter } from '@/scene/vfx/sceneBridge';
import { registerResetReplayCallback, useLabStore } from './labStore';

export type ReplayMode = 'live' | 'recording' | 'playback';

export interface ReplayEventMarker {
  t: number;
  tag: string;
}

const sharedRecorder = new ReplayRecorder({
  sampleRateHz: 30,
  preTriggerSeconds: 3,
  maxDurationSeconds: 60,
});

function syncFromRecorder(): {
  keyframes: ReplayKeyframe[];
  eventMarkers: ReplayEventMarker[];
  duration: number;
} {
  const frames = [...sharedRecorder.getKeyframes()];
  const markers: ReplayEventMarker[] = sharedRecorder
    .getEventMarkers()
    .map((m: RecorderMarker) => ({ t: m.t, tag: m.tag }));
  const range = sharedRecorder.getTimeRange();
  return {
    keyframes: frames,
    eventMarkers: markers,
    duration: Number(range.duration.toFixed(2)),
  };
}

function captureCurrentTelemetryAndCircuit() {
  const lab = useLabStore.getState();
  const selected = lab.vessels.find((v) => v.id === lab.selectedVesselId);
  const telemetry: Record<string, number> = {
    tempC: selected ? selected.temperatureK - 273.15 : 22,
    pressureKpa: selected ? selected.pressurePa / 1000 : 101.325,
    pH: selected ? selected.pH : 7,
    cellVoltageV: lab.sandbox.cellVoltageV,
  };
  const circuit = {
    nodeVoltages: { v_cell: lab.sandbox.cellVoltageV },
    branchCurrentsMa: { i_led: lab.sandbox.cellCurrentMa },
    ledBrightness: { led1: lab.sandbox.ledBrightness },
    cellVoltageV: lab.sandbox.cellVoltageV,
  };
  return { lab, telemetry, circuit };
}

export interface ReplayStoreState {
  mode: ReplayMode;
  isPlaying: boolean;
  isScrubbing: boolean;
  playbackPaused: boolean;
  currentTime: number;
  duration: number;
  playbackSpeed: number; // 0.05x .. 10x
  loopA: number | null;
  loopB: number | null;
  autoTrigger: boolean;
  keyframes: ReplayKeyframe[];
  eventMarkers: ReplayEventMarker[];
  currentSnapshot: ReplayKeyframe | null;
  webmRecording: boolean;
  lastSavedAt: string | null;

  startRecording: (eventTag?: string) => void;
  stopRecording: () => void;
  pushLiveSample: (eventTag?: string) => void;
  enterPlayback: () => void;
  exitPlayback: () => void;
  setIsPlaying: (playing: boolean) => void;
  setIsScrubbing: (scrubbing: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;
  setAutoTrigger: (enabled: boolean) => void;
  setLoopBounds: (a: number | null, b: number | null) => void;
  seek: (t: number) => void;
  stepFrame: (direction: -1 | 1) => void;
  tickPlayback: (realDt: number) => void;
  setWebmRecording: (recording: boolean) => void;
  markSaved: () => void;
  clearReplay: () => void;
}

export const useReplayStore = create<ReplayStoreState>((set, get) => ({
  mode: 'live',
  isPlaying: false,
  isScrubbing: false,
  playbackPaused: true,
  currentTime: 0,
  duration: 0,
  playbackSpeed: 1,
  loopA: null,
  loopB: null,
  autoTrigger: true,
  keyframes: [],
  eventMarkers: [],
  currentSnapshot: null,
  webmRecording: false,
  lastSavedAt: null,

  startRecording: (eventTag = 'Manual Record') => {
    const { lab, telemetry, circuit } = captureCurrentTelemetryAndCircuit();
    sharedRecorder.clear();
    sharedRecorder.startRecording('manual', lab.simulationTime);
    sharedRecorder.recordTick(
      lab.simulationTime,
      lab.vessels,
      telemetry,
      circuit,
      eventTag
    );
    const synced = syncFromRecorder();
    set({
      mode: 'recording',
      isPlaying: false,
      playbackPaused: true,
      keyframes: synced.keyframes,
      eventMarkers: synced.eventMarkers,
      currentTime: lab.simulationTime,
      duration: synced.duration,
      currentSnapshot: synced.keyframes[0] ?? null,
      loopA: null,
      loopB: null,
    });
  },

  stopRecording: () => {
    const { lab, telemetry, circuit } = captureCurrentTelemetryAndCircuit();
    const tickT = Math.max(
      lab.simulationTime,
      (sharedRecorder.getTimeRange().end || 0) + 0.05
    );
    sharedRecorder.recordTick(
      tickT,
      lab.vessels,
      telemetry,
      circuit,
      'Recording Stopped'
    );
    sharedRecorder.stopRecording();
    const synced = syncFromRecorder();
    const startT = sharedRecorder.getTimeRange().start;
    set({
      mode: 'playback',
      isPlaying: false,
      playbackPaused: true,
      keyframes: synced.keyframes,
      eventMarkers: synced.eventMarkers,
      currentTime: startT,
      duration: synced.duration,
      currentSnapshot:
        sharedRecorder.interpolateKeyframe(startT) ?? synced.keyframes[0] ?? null,
    });
  },

  pushLiveSample: (eventTag) => {
    const s = get();
    const { lab, telemetry, circuit } = captureCurrentTelemetryAndCircuit();
    const minNextT = sharedRecorder.getTimeRange().end;
    const t =
      lab.simulationTime > minNextT ? lab.simulationTime : minNextT + 0.034;

    if (s.mode === 'recording') {
      sharedRecorder.recordTick(t, lab.vessels, telemetry, circuit, eventTag);
      const synced = syncFromRecorder();
      set({
        keyframes: synced.keyframes,
        eventMarkers: synced.eventMarkers,
        duration: synced.duration,
        currentTime: t,
        currentSnapshot:
          synced.keyframes[synced.keyframes.length - 1] ?? s.currentSnapshot,
      });
    } else if (s.mode === 'live' && s.autoTrigger) {
      const triggered = sharedRecorder.recordTick(
        t,
        lab.vessels,
        telemetry,
        circuit,
        eventTag
      );
      if (triggered) {
        const synced = syncFromRecorder();
        set({
          mode: 'recording',
          keyframes: synced.keyframes,
          eventMarkers: synced.eventMarkers,
          duration: synced.duration,
          currentTime: t,
        });
      }
    }
  },

  enterPlayback: () => {
    const synced = syncFromRecorder();
    if (synced.keyframes.length === 0) {
      const { lab, telemetry, circuit } = captureCurrentTelemetryAndCircuit();
      sharedRecorder.startRecording('manual', lab.simulationTime);
      sharedRecorder.recordTick(
        lab.simulationTime,
        lab.vessels,
        telemetry,
        circuit,
        'Snapshot'
      );
      sharedRecorder.stopRecording();
      const fresh = syncFromRecorder();
      set({
        mode: 'playback',
        isPlaying: false,
        playbackPaused: true,
        keyframes: fresh.keyframes,
        eventMarkers: fresh.eventMarkers,
        currentTime: lab.simulationTime,
        duration: fresh.duration,
        currentSnapshot: fresh.keyframes[0] ?? null,
      });
      return;
    }
    const startT = sharedRecorder.getTimeRange().start;
    set({
      mode: 'playback',
      isPlaying: true,
      playbackPaused: false,
      keyframes: synced.keyframes,
      eventMarkers: synced.eventMarkers,
      currentTime: startT,
      duration: synced.duration,
      currentSnapshot: sharedRecorder.interpolateKeyframe(startT),
    });
  },

  exitPlayback: () =>
    set({
      mode: 'live',
      isPlaying: false,
      isScrubbing: false,
      playbackPaused: true,
      currentSnapshot: null,
    }),

  setIsPlaying: (isPlaying) =>
    set({ isPlaying, playbackPaused: !isPlaying }),

  setIsScrubbing: (isScrubbing) => set({ isScrubbing }),

  setPlaybackSpeed: (speed) =>
    set({ playbackSpeed: Math.min(10, Math.max(0.05, speed)) }),

  setAutoTrigger: (autoTrigger) => {
    sharedRecorder.setAutoTrigger(autoTrigger);
    set({ autoTrigger });
  },

  setLoopBounds: (loopA, loopB) => {
    sharedRecorder.setLoopBounds(loopA, loopB);
    const bounds = sharedRecorder.getLoopBounds();
    set({ loopA: bounds.loopA, loopB: bounds.loopB });
  },

  seek: (t) => {
    const range = sharedRecorder.getTimeRange();
    if (sharedRecorder.getKeyframeCount() === 0) return;
    const clamped = Math.min(range.end, Math.max(range.start, t));
    set({
      mode: 'playback',
      currentTime: clamped,
      currentSnapshot: sharedRecorder.interpolateKeyframe(clamped),
    });
  },

  stepFrame: (direction) => {
    const s = get();
    if (s.keyframes.length === 0) return;
    const idx = s.keyframes.findIndex((f) => f.t >= s.currentTime);
    const baseIdx = idx >= 0 ? idx : s.keyframes.length - 1;
    const nextIdx = Math.min(
      s.keyframes.length - 1,
      Math.max(0, baseIdx + direction)
    );
    const kf = s.keyframes[nextIdx];
    if (!kf) return;
    set({
      mode: 'playback',
      isPlaying: false,
      playbackPaused: true,
      currentTime: kf.t,
      currentSnapshot: kf,
    });
  },

  tickPlayback: (realDt) => {
    const s = get();
    if (s.mode !== 'playback' || !s.isPlaying || s.keyframes.length < 2) return;
    const rawNext = s.currentTime + realDt * s.playbackSpeed;
    const range = sharedRecorder.getTimeRange();
    let nextT = sharedRecorder.resolveLoopTime(rawNext);
    if (s.loopB === null && rawNext >= range.end) {
      nextT = range.start;
    }
    set({
      currentTime: nextT,
      currentSnapshot: sharedRecorder.interpolateKeyframe(nextT),
    });
  },

  setWebmRecording: (webmRecording) => set({ webmRecording }),
  markSaved: () => set({ lastSavedAt: new Date().toLocaleTimeString() }),

  clearReplay: () => {
    sharedRecorder.clear();
    set({
      mode: 'live',
      isPlaying: false,
      isScrubbing: false,
      playbackPaused: true,
      keyframes: [],
      eventMarkers: [],
      currentTime: 0,
      duration: 0,
      loopA: null,
      loopB: null,
      currentSnapshot: null,
    });
  },
}));

// Register transient snapshot reader for zero-re-render 3D playback & scrubbing
registerReplaySnapshotGetter(() => {
  const s = useReplayStore.getState();
  if (s.mode !== 'playback' || !s.currentSnapshot) return null;
  return {
    isActive: true,
    isPlaying: s.isPlaying,
    isScrubbing: s.isScrubbing,
    t: s.currentTime,
    vessels: s.currentSnapshot.vessels,
  };
});

// Clear replay playback immediately when user clicks Clear Table (resetBench)
registerResetReplayCallback(() => {
  useReplayStore.getState().exitPlayback();
});
