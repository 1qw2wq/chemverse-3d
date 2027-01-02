import { LabScene } from '@/scene/LabScene';
import { SoundBridge } from '@/scene/SoundBridge';
import { LabHUD } from '@/ui/LabHUD';
import { LandingPage } from '@/ui/LandingPage';
import { TelemetryDock } from '@/ui/TelemetryDock';
import { MolecularModal } from '@/ui/MolecularModal';
import { OfflineManager } from '@/ui/OfflineManager';
import {
  KeyboardShortcutsModal,
  KeyFeedbackToast,
} from '@/ui/KeyboardControlsOverlay';
import { useGlobalKeyboardControls } from '@/lib/keyboardControls';
import { useLabStore } from '@/store/labStore';
import { useReplayStore } from '@/store/replayStore';
import { saveBench, type SavedBenchRecord, type SavedReplayRecord } from '@/lib/offlineDb';

export function App() {
  useGlobalKeyboardControls();

  const showLandingPage = useLabStore((s) => s.showLandingPage);
  const offlineOpen = useLabStore((s) => s.offlineModalOpen);
  const setOfflineOpen = useLabStore((s) => s.setOfflineModalOpen);
  const mobileMode = useLabStore((s) => s.mobileMode);
  const zenMinimized = useLabStore((s) => s.zenMinimized);

  const handleSaveCurrentBench = async (name: string) => {
    const lab = useLabStore.getState();
    const record: SavedBenchRecord = {
      id: `bench-${Date.now()}`,
      name: name || `Lab Bench (${new Date().toLocaleTimeString()})`,
      updatedAt: Date.now(),
      lighting: lab.lightingMode,
      vessels: lab.vessels,
      equipment: {
        burner: lab.burner,
        hotplate: lab.hotplate,
        burette: lab.burette,
        smokeGenerator: lab.smokeGenerator,
        laserPointer: lab.laserPointer,
      },
      sandbox: { ...lab.sandbox },
    };
    await saveBench(record);
  };

  const handleLoadBench = (bench: SavedBenchRecord) => {
    useLabStore.setState((s) => ({
      vessels: bench.vessels,
      selectedVesselId: bench.vessels[0]?.id ?? s.selectedVesselId,
    }));
    setOfflineOpen(false);
  };

  const handleLoadReplay = (replay: SavedReplayRecord) => {
    const startT = replay.keyframes[0]?.t ?? 0;
    const endT = replay.keyframes[replay.keyframes.length - 1]?.t ?? startT;
    useReplayStore.setState({
      mode: 'playback',
      isPlaying: false,
      playbackPaused: true,
      keyframes: replay.keyframes,
      eventMarkers: replay.eventTags.map((tag, i) => ({
        t: replay.keyframes[Math.min(i, Math.max(0, replay.keyframes.length - 1))]?.t ?? startT,
        tag,
      })),
      currentTime: startT,
      duration: Math.max(0, Number((endT - startT).toFixed(2))),
      currentSnapshot: replay.keyframes[0] ?? null,
    });
    setOfflineOpen(false);
  };

  if (showLandingPage) {
    return (
      <>
        <LandingPage />
        <KeyboardShortcutsModal />
        <KeyFeedbackToast />
      </>
    );
  }

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#060911]">
      <SoundBridge />
      <LabScene />
      <LabHUD />
      {!mobileMode && !zenMinimized && <TelemetryDock />}
      <MolecularModal />
      <OfflineManager
        open={offlineOpen}
        onClose={() => setOfflineOpen(false)}
        onSaveCurrentBench={handleSaveCurrentBench}
        onLoadBench={handleLoadBench}
        onLoadReplay={handleLoadReplay}
      />
      <KeyboardShortcutsModal />
      <KeyFeedbackToast />
    </main>
  );
}

export default App;
