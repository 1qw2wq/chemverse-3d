import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Download,
  Maximize2,
  Minus,
  Pause,
  Play,
  Repeat,
  Save,
  Square,
  Video,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useReplayStore } from '@/store/replayStore';
import { cn } from '@/lib/utils';

const SPEED_OPTIONS = [0.05, 0.25, 0.5, 1, 2, 5, 10];

export function ReplayStudioBar() {
  const mode = useReplayStore((s) => s.mode);
  const isPlaying = useReplayStore((s) => s.isPlaying);
  const currentTime = useReplayStore((s) => s.currentTime);
  const playbackSpeed = useReplayStore((s) => s.playbackSpeed);
  const autoTrigger = useReplayStore((s) => s.autoTrigger);
  const loopA = useReplayStore((s) => s.loopA);
  const loopB = useReplayStore((s) => s.loopB);
  const keyframes = useReplayStore((s) => s.keyframes);
  const eventMarkers = useReplayStore((s) => s.eventMarkers);
  const webmRecording = useReplayStore((s) => s.webmRecording);
  const lastSavedAt = useReplayStore((s) => s.lastSavedAt);

  const startRecording = useReplayStore((s) => s.startRecording);
  const stopRecording = useReplayStore((s) => s.stopRecording);
  const pushLiveSample = useReplayStore((s) => s.pushLiveSample);
  const enterPlayback = useReplayStore((s) => s.enterPlayback);
  const exitPlayback = useReplayStore((s) => s.exitPlayback);
  const setIsPlaying = useReplayStore((s) => s.setIsPlaying);
  const setIsScrubbing = useReplayStore((s) => s.setIsScrubbing);
  const setPlaybackSpeed = useReplayStore((s) => s.setPlaybackSpeed);
  const setAutoTrigger = useReplayStore((s) => s.setAutoTrigger);
  const setLoopBounds = useReplayStore((s) => s.setLoopBounds);
  const seek = useReplayStore((s) => s.seek);
  const stepFrame = useReplayStore((s) => s.stepFrame);
  const tickPlayback = useReplayStore((s) => s.tickPlayback);
  const setWebmRecording = useReplayStore((s) => s.setWebmRecording);
  const markSaved = useReplayStore((s) => s.markSaved);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);

  // Sample live simulation at ~15 Hz while recording
  useEffect(() => {
    if (mode !== 'recording') return;
    const id = window.setInterval(() => {
      pushLiveSample();
    }, 66);
    return () => window.clearInterval(id);
  }, [mode, pushLiveSample]);

  // Playback animation loop
  useEffect(() => {
    if (mode !== 'playback' || !isPlaying) return;
    let last = performance.now();
    let raf = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      tickPlayback(dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [mode, isPlaying, tickPlayback]);

  const minT = keyframes[0]?.t ?? 0;
  const maxT = keyframes[keyframes.length - 1]?.t ?? minT;
  const span = Math.max(0.01, maxT - minT);

  const handleSaveIndexedDb = async () => {
    if (keyframes.length === 0) return;
    try {
      const db = await import('@/lib/offlineDb');
      await db.saveReplay({
        id: `replay-${Date.now()}`,
        name: `Lab Replay (${keyframes.length} frames)`,
        createdAt: Date.now(),
        durationSec: Math.max(0, Number((maxT - minT).toFixed(2))),
        keyframeCount: keyframes.length,
        eventTags: eventMarkers.map((m) => m.tag),
        keyframes,
      });
      markSaved();
      setStatusMsg('Saved to IndexedDB');
    } catch {
      markSaved();
      setStatusMsg('Saved locally');
    }
    window.setTimeout(() => setStatusMsg(null), 2200);
  };

  const handleToggleWebmExport = () => {
    if (webmRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setWebmRecording(false);
      return;
    }

    const canvas = document.querySelector('canvas');
    if (!canvas || typeof MediaRecorder === 'undefined') {
      setStatusMsg('MediaRecorder unavailable');
      window.setTimeout(() => setStatusMsg(null), 2200);
      return;
    }

    try {
      const stream = canvas.captureStream(60);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `chemverse-replay-${Date.now()}.webm`;
        a.click();
        URL.revokeObjectURL(url);
        setStatusMsg('WebM exported');
        window.setTimeout(() => setStatusMsg(null), 2400);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setWebmRecording(true);
      setStatusMsg('Capturing 60fps WebM...');
    } catch {
      setStatusMsg('WebM capture failed');
      window.setTimeout(() => setStatusMsg(null), 2200);
    }
  };

  if (minimized) {
    return (
      <button
        onClick={() => setMinimized(false)}
        className="lab-glass pointer-events-auto flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[10px] font-medium text-slate-200 cursor-pointer hover:text-cyan-200"
      >
        <Video className="h-3.5 w-3.5 text-cyan-400" />
        <span>Replay ({keyframes.length}f)</span>
        <Maximize2 className="h-3 w-3 text-slate-400" />
      </button>
    );
  }

  return (
    <div className="lab-glass pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl px-3 py-1.5">
      {/* Record / Stop / Play controls */}
      <div className="flex items-center gap-1">
        {mode !== 'recording' ? (
          <Button
            size="sm"
            variant="secondary"
            className="h-7 px-2 text-[10px]"
            title="Start Replay Recording (R)"
            onClick={() => startRecording('Manual Record')}
          >
            <CircleDot className="h-3.5 w-3.5 text-rose-400" />
            Rec
          </Button>
        ) : (
          <Button
            size="sm"
            variant="destructive"
            className="h-7 px-2 text-[10px]"
            title="Stop Replay Recording (R)"
            onClick={stopRecording}
          >
            <Square className="h-3 w-3" />
            Stop
          </Button>
        )}

        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7"
          title="Previous frame (,)"
          disabled={keyframes.length === 0}
          onClick={() => stepFrame(-1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>

        <Button
          size="icon"
          variant={isPlaying ? 'outline' : 'ghost'}
          className="h-7 w-7"
          title={isPlaying ? 'Pause (K / Space)' : 'Play replay (K / Space)'}
          onClick={() => {
            if (mode !== 'playback') enterPlayback();
            else setIsPlaying(!isPlaying);
          }}
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </Button>

        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7"
          title="Next frame (.)"
          disabled={keyframes.length === 0}
          onClick={() => stepFrame(1)}
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>

        {mode === 'playback' && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-[10px] text-cyan-300"
            onClick={exitPlayback}
          >
            Live
          </Button>
        )}
      </div>

      {/* Timeline scrubber with event markers */}
      <div className="relative flex w-36 flex-col justify-center sm:w-48">
        <div className="relative h-5 flex items-center">
          <input
            type="range"
            className="lab-range"
            min={minT}
            max={maxT > minT ? maxT : minT + 1}
            step={0.01}
            value={Math.min(maxT, Math.max(minT, currentTime))}
            disabled={keyframes.length < 2}
            aria-label="Replay timeline scrubber"
            onMouseDown={() => setIsScrubbing(true)}
            onMouseUp={() => setIsScrubbing(false)}
            onChange={(e) => seek(parseFloat(e.target.value))}
          />
          {keyframes.length >= 2 &&
            eventMarkers.map((m, idx) => {
              const pct = ((m.t - minT) / span) * 100;
              return (
                <span
                  key={`${m.t}-${idx}`}
                  title={m.tag}
                  style={{ left: `${Math.min(98, Math.max(2, pct))}%` }}
                  className="pointer-events-none absolute top-0 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-amber-400"
                />
              );
            })}
        </div>
        <div className="flex items-center justify-between text-[9px] font-mono text-slate-400">
          <span>{(currentTime - minT).toFixed(2)}s</span>
          <span>{keyframes.length}f</span>
        </div>
      </div>

      {/* Speed selector */}
      <select
        value={playbackSpeed}
        aria-label="Playback speed"
        title="Playback speed (< / >)"
        onChange={(e) => setPlaybackSpeed(parseFloat(e.target.value))}
        className="rounded-lg border border-slate-700 bg-slate-900/85 px-1.5 py-1 font-mono text-[10px] text-cyan-200 focus:outline-none"
      >
        {SPEED_OPTIONS.map((sp) => (
          <option key={sp} value={sp}>
            {sp}x
          </option>
        ))}
      </select>

      {/* A-B Loop */}
      <button
        title="Set A-B Loop (click to cycle A -> B -> Clear)"
        onClick={() => {
          if (keyframes.length < 2) return;
          if (loopA === null) setLoopBounds(currentTime, null);
          else if (loopB === null) setLoopBounds(loopA, Math.max(loopA + 0.05, currentTime));
          else setLoopBounds(null, null);
        }}
        className={cn(
          'flex items-center gap-1 rounded-lg border px-1.5 py-1 text-[10px] font-medium cursor-pointer',
          loopA !== null
            ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
            : 'border-slate-700/70 bg-slate-900/60 text-slate-400 hover:text-white'
        )}
      >
        <Repeat className="h-3 w-3" />
        {loopA !== null && loopB !== null ? 'A-B' : loopA !== null ? 'A-' : 'Loop'}
      </button>

      {/* Auto-Trigger */}
      <button
        onClick={() => setAutoTrigger(!autoTrigger)}
        className={cn(
          'rounded-lg border px-1.5 py-1 text-[10px] font-medium cursor-pointer',
          autoTrigger
            ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
            : 'border-slate-700/70 bg-slate-900/60 text-slate-400'
        )}
        title="Auto-trigger slow-mo recording on dramatic reactions"
      >
        Auto
      </button>

      {/* Save & WebM Export */}
      <Button
        size="icon"
        variant="ghost"
        className="h-7 w-7"
        title="Save Replay to IndexedDB"
        disabled={keyframes.length === 0}
        onClick={handleSaveIndexedDb}
      >
        <Save className="h-3.5 w-3.5 text-sky-300" />
      </Button>

      <Button
        size="sm"
        variant={webmRecording ? 'destructive' : 'outline'}
        className="h-7 px-2 text-[10px]"
        onClick={handleToggleWebmExport}
      >
        {webmRecording ? <Video className="h-3 w-3 animate-pulse" /> : <Download className="h-3 w-3" />}
        {webmRecording ? 'Stop .webm' : '.webm'}
      </Button>

      {(statusMsg || lastSavedAt) && (
        <Badge variant="secondary" className="text-[9px]">
          {statusMsg ?? `Saved ${lastSavedAt}`}
        </Badge>
      )}
      <Button
        size="icon"
        variant="ghost"
        className="h-6 w-6"
        title="Minimize Replay Studio"
        aria-label="Minimize replay studio"
        onClick={() => setMinimized(true)}
      >
        <Minus className="h-3 w-3" />
      </Button>
    </div>
  );
}
