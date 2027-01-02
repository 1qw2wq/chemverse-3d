import { useEffect } from 'react';
import { soundEngine } from '@/lib/soundEngine';
import { useLabStore } from '@/store/labStore';

/**
 * Mounts while the 3D lab workspace is open.
 * Polls live store state at ~10 Hz (outside React render!) to smoothly drive
 * continuous Web Audio loops for ALL simulations:
 *   - Pouring (vessel-to-vessel AND solvent/solution bottles identically)
 *   - Bunsen burner flame roar & Lab lighter
 *   - Boiling & simmering liquids
 *   - Chemical fizzing / effervescence
 *   - Magnetic stirrer hum
 *   - Smoke generator hiss
 *   - Electrochemistry electrolysis bubbling
 *   - Circuits DC supply hum
 *   - Bio-Lab Gel Electrophoresis hum
 */
export function SoundBridge() {
  useEffect(() => {
    const id = window.setInterval(() => {
      const s = useLabStore.getState();
      if (s.soundMuted || s.showLandingPage || !s.simulationRunning) {
        soundEngine.silenceAllLoops();
        return;
      }

      const inSandbox = s.showElectroSandbox || s.sandbox.activeTab !== 'none';

      if (inSandbox) {
        // Silence chemistry bench loops when in Electro / Bio / Circuits sandbox
        soundEngine.updatePourLoop(false);
        soundEngine.updateBurnerLoop(false);
        soundEngine.updateBoilingLoop(0);
        soundEngine.updateFizzLoop(0);
        soundEngine.updateStirLoop(0);
        soundEngine.updateSmokeLoop(false);

        const sb = s.sandbox;
        const circuitLive = sb.switchClosed && !sb.ledBurnedOut;
        const activeCurrentMa = circuitLive ? Math.max(0, sb.cellCurrentMa) : 0;
        const inElectroOrCircuits = sb.activeTab === 'electro' || sb.activeTab === 'circuits';
        const electroActive =
          inElectroOrCircuits &&
          sb.saltBridge !== 'none' &&
          (sb.cellMode === 'electrolytic' || activeCurrentMa > 0.4);
        soundEngine.updateElectroLoop(electroActive, activeCurrentMa);

        const circuitActive =
          inElectroOrCircuits &&
          circuitLive &&
          (sb.powerMode === 'dc_supply' || activeCurrentMa > 0.2);
        soundEngine.updateCircuitHum(
          circuitActive,
          sb.powerMode === 'dc_supply' ? sb.supplyVoltageV : sb.cellVoltageV,
          activeCurrentMa
        );

        soundEngine.updateGelLoop(
          sb.activeTab === 'biolab' && Boolean(sb.gelRunning),
          sb.gelVoltageV
        );
        return;
      }

      // Silence sandbox loops when in Chemistry Lab
      soundEngine.updateElectroLoop(false, 0);
      soundEngine.updateCircuitHum(false, 0, 0);
      soundEngine.updateGelLoop(false, 0);

      // 1) Unified Pouring Sound (vessel-to-vessel, reagent/solvent bottles, AND streaming burette!)
      const vesselPouring = Boolean(
        s.activePour?.isStreaming && !s.activePour.isDrySolidPour && s.activePour.targetId
      );
      const vesselDrySolidPour = Boolean(s.activePour?.isStreaming && s.activePour.isDrySolidPour);
      const activeBottle = s.stagedReagent;
      const bottlePouringLiquid = Boolean(
        activeBottle &&
          activeBottle.isDispensing &&
          activeBottle.phase !== 'solid' &&
          activeBottle.toolMode === 'pour'
      );
      const bottlePouringSolid = Boolean(
        activeBottle &&
          activeBottle.isDispensing &&
          activeBottle.phase === 'solid'
      );
      const buretteStreaming = Boolean(
        s.burette.visible &&
          s.burette.dropping &&
          s.burette.flowMode === 'stream' &&
          s.burette.volumeMl > 0.01
      );

      if (vesselPouring || bottlePouringLiquid || buretteStreaming) {
        const flowRate = vesselPouring
          ? (s.activePour?.flowRate ?? 10)
          : bottlePouringLiquid
            ? (activeBottle?.flowRateMlPerSec ?? 10)
            : 5;
        const targetId = vesselPouring
          ? s.activePour?.targetId
          : bottlePouringLiquid
            ? (activeBottle?.targetVesselId ?? s.selectedVesselId ?? s.lastVesselId)
            : (s.burette.targetVesselId ?? s.selectedVesselId ?? s.lastVesselId);
        const targetV = s.vessels.find((v) => v.id === targetId);
        const fillFrac = targetV
          ? Math.max(0.05, Math.min(0.98, targetV.volumeMl / Math.max(1, targetV.capacityMl)))
          : 0.25;
        soundEngine.updatePourLoop(true, flowRate, fillFrac);
      } else {
        soundEngine.updatePourLoop(false);
      }

      if (vesselDrySolidPour || bottlePouringSolid) {
        soundEngine.playSolidRattle(false);
      }

      // 2) Burner / Lighter flame roar
      if (s.burner.enabled) {
        soundEngine.updateBurnerLoop(true, s.burner.gasFlow, s.burner.airCollarOpen);
      } else if (s.lighter.enabled) {
        soundEngine.updateBurnerLoop(true, Math.max(0.25, s.lighter.flamePower * 0.5), 0.25);
      } else {
        soundEngine.updateBurnerLoop(false);
      }

      // 3) Boiling, Fizzing & Stirring/Motor Hum across vessels & active bench appliances
      let maxBoil = 0;
      let maxFizz = 0;
      let maxRpm = s.hotplate.enabled ? s.hotplate.stirRpm : 0;
      let applianceHiss = false;

      for (let i = 0; i < s.benchItems.length; i++) {
        const it = s.benchItems[i]!;
        if (!it.active) continue;
        if (it.itemModel === 'centrifuge' || it.itemModel === 'vortex_mixer') {
          maxRpm = Math.max(maxRpm, Math.min(1200, (it.customRpm ?? 900) * 0.35));
        } else if (it.itemModel === 'vacuum_pump' || it.itemModel === 'kipp_generator') {
          applianceHiss = true;
        }
      }

      for (let i = 0; i < s.vessels.length; i++) {
        const v = s.vessels[i]!;
        if (v.shattered) continue;
        if (v.volumeMl > 1 && v.temperatureK > 362) {
          const boil = Math.min(1, (v.temperatureK - 362) / 14);
          if (boil > maxBoil) maxBoil = boil;
        }
        if (v.hasStirBar && v.stirRpm > maxRpm) {
          maxRpm = v.stirRpm;
        }
        const gasRate = v.smokeEmissions.reduce(
          (sum, em) => sum + (em.gasId !== 'h2o_steam' ? em.rateMolPerSec : 0),
          0
        );
        if (gasRate > 0.002) {
          maxFizz = Math.max(maxFizz, Math.min(1, gasRate * 8));
        }
      }

      // Also check actively effervescing solid chunks (alkali metals / zinc + acid / CaCO3 + acid)
      let effChunks = 0;
      for (let i = 0; i < s.solidParticles.length; i++) {
        if (s.solidParticles[i]!.effervescent) effChunks++;
      }
      if (effChunks > 0) {
        maxFizz = Math.max(maxFizz, Math.min(1, 0.28 + effChunks * 0.08));
      }

      soundEngine.updateBoilingLoop(maxBoil);
      soundEngine.updateFizzLoop(maxFizz);
      soundEngine.updateStirLoop(maxRpm);

      // 4) Smoke generator / vacuum pump / Kipp gas hiss
      soundEngine.updateSmokeLoop(
        Boolean(s.smokeGenerator.enabled) || applianceHiss,
        s.smokeGenerator.enabled ? s.smokeGenerator.rate : 0.45
      );
    }, 100);

    return () => {
      window.clearInterval(id);
      soundEngine.silenceAllLoops();
    };
  }, []);

  return null;
}
