/**
 * ChemVerse 3D — Comlink Web Worker host.
 * Runs pure TypeScript chemistry simulation off the main UI/WebGL thread.
 */
import * as Comlink from 'comlink';
import {
  addReagentToVesselLocal,
  resetSimulationStateLocal,
  stepSimulationLocal,
  type StepSimulationResult,
} from '@/engine/chemistry/simulationEngine';
import type { VesselState } from '@/engine/types';

export interface ChemWorkerApi {
  step(
    vessels: VesselState[],
    dt: number,
    ambientTempK: number
  ): StepSimulationResult;
  addReagent(
    vessel: VesselState,
    reagentId: string,
    moles: number,
    originLocal?: [number, number, number]
  ): VesselState;
  reset(): void;
}

const workerApi: ChemWorkerApi = {
  step(vessels, dt, ambientTempK) {
    return stepSimulationLocal(vessels, dt, ambientTempK);
  },
  addReagent(vessel, reagentId, moles, originLocal) {
    return addReagentToVesselLocal(vessel, reagentId, moles, originLocal);
  },
  reset() {
    resetSimulationStateLocal();
  },
};

Comlink.expose(workerApi);
