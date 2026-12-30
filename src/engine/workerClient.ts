/**
 * ChemVerse 3D — Simulation Backend Client & Catalog Exports.
 * Provides:
 * - LocalWorkerBackend (default browser Web Worker via Comlink with safe sync fallback)
 * - RemoteFastAPIBackend (pluggable adapter for optional Python FastAPI + Cantera + ChemPy server)
 * - Re-exported catalog and local solver functions for direct tests / UI lookups
 *
 * Pure TypeScript (zero React / Three.js imports).
 */
import * as Comlink from 'comlink';
import {
  computeSolutionConductivityMsCm,
  computeVesselMetrics,
  type VesselMetrics,
} from '@/engine/chemistry/metrics';
import {
  build3DMolecule,
  computeMolecularDipole,
  measureBondAngleDeg,
  measureBondDistanceAngstrom,
  PAULING_EN,
  sampleElectrostaticPotential,
  stepDipoleInElectricField,
} from '@/engine/chemistry/molecularDipole';
import {
  addReagentToVesselLocal,
  resetSimulationStateLocal,
  stepSimulationLocal,
  type SimulationEvent,
  type StepSimulationResult,
} from '@/engine/chemistry/simulationEngine';
import {
  getReactionRuleById,
  getReactionRules,
  getReagentById,
  getReagents,
  getToolById,
  getToolsCatalog,
  type LabToolCategory,
  type LabToolItem,
  type LabToolItemModel,
  type LabToolSpawnType,
} from '@/engine/chemistry/reagentCatalog';
import type { ChemWorkerApi } from '@/engine/worker';
import type { ISimulationBackend, VesselState } from '@/engine/types';

export {
  getReagents,
  getReagentById,
  getReactionRules,
  getReactionRuleById,
  getToolsCatalog,
  getToolById,
  stepSimulationLocal,
  addReagentToVesselLocal,
  resetSimulationStateLocal,
  computeVesselMetrics,
  computeSolutionConductivityMsCm,
  build3DMolecule,
  computeMolecularDipole,
  sampleElectrostaticPotential,
  stepDipoleInElectricField,
  measureBondDistanceAngstrom,
  measureBondAngleDeg,
  PAULING_EN,
};
export type {
  LabToolCategory,
  LabToolItem,
  LabToolItemModel,
  LabToolSpawnType,
  SimulationEvent,
  StepSimulationResult,
  VesselMetrics,
};

/**
 * Local Web Worker backend implementing ISimulationBackend.
 * Gracefully falls back to synchronous local execution in headless/SSR/Node environments
 * where `Worker` is unavailable.
 */
export class LocalWorkerBackend implements ISimulationBackend {
  public readonly id = 'local-worker';
  public readonly isRemote = false;

  private worker: Worker | null = null;
  private proxy: Comlink.Remote<ChemWorkerApi> | null = null;
  private failedInit = false;

  private ensureWorker(): Comlink.Remote<ChemWorkerApi> | null {
    if (this.proxy) return this.proxy;
    if (this.failedInit || typeof Worker === 'undefined') {
      return null;
    }
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
        type: 'module',
      });
      this.proxy = Comlink.wrap<ChemWorkerApi>(this.worker);
      return this.proxy;
    } catch {
      this.failedInit = true;
      this.worker = null;
      this.proxy = null;
      return null;
    }
  }

  public async step(
    vessels: VesselState[],
    dt: number,
    ambientTempK: number
  ): Promise<StepSimulationResult> {
    const api = this.ensureWorker();
    if (!api) {
      return stepSimulationLocal(vessels, dt, ambientTempK);
    }
    return await api.step(vessels, dt, ambientTempK);
  }

  public async addReagent(
    vessel: VesselState,
    reagentId: string,
    moles: number,
    originLocal?: [number, number, number]
  ): Promise<VesselState> {
    const api = this.ensureWorker();
    if (!api) {
      return addReagentToVesselLocal(vessel, reagentId, moles, originLocal);
    }
    return await api.addReagent(vessel, reagentId, moles, originLocal);
  }

  public async reset(): Promise<void> {
    const api = this.ensureWorker();
    if (!api) {
      resetSimulationStateLocal();
      return;
    }
    await api.reset();
  }

  public dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      this.proxy = null;
    }
  }
}

/**
 * Pluggable remote backend adapter for Python FastAPI + Cantera + ChemPy microservice.
 */
export class RemoteFastAPIBackend implements ISimulationBackend {
  public readonly id: string;
  public readonly isRemote = true;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fallbackOnError: boolean;

  constructor(options: {
    baseUrl: string;
    id?: string;
    timeoutMs?: number;
    fallbackOnError?: boolean;
  }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.id = options.id ?? `remote-fastapi:${this.baseUrl}`;
    this.timeoutMs = options.timeoutMs ?? 2500;
    this.fallbackOnError = options.fallbackOnError ?? true;
  }

  private async postJson<T>(path: string, body: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Remote backend HTTP ${res.status} on ${path}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  public async step(
    vessels: VesselState[],
    dt: number,
    ambientTempK: number
  ): Promise<StepSimulationResult> {
    try {
      return await this.postJson<StepSimulationResult>('/v1/step', {
        vessels,
        dt,
        ambientTempK,
      });
    } catch (err) {
      if (this.fallbackOnError) {
        return stepSimulationLocal(vessels, dt, ambientTempK);
      }
      throw err;
    }
  }

  public async addReagent(
    vessel: VesselState,
    reagentId: string,
    moles: number,
    originLocal?: [number, number, number]
  ): Promise<VesselState> {
    try {
      const res = await this.postJson<{ vessel: VesselState }>('/v1/add_reagent', {
        vessel,
        reagentId,
        moles,
        originLocal,
      });
      return res.vessel;
    } catch (err) {
      if (this.fallbackOnError) {
        return addReagentToVesselLocal(vessel, reagentId, moles, originLocal);
      }
      throw err;
    }
  }

  public async reset(): Promise<void> {
    try {
      await this.postJson<{ ok: boolean }>('/v1/reset', {});
    } catch (err) {
      if (this.fallbackOnError) {
        resetSimulationStateLocal();
        return;
      }
      throw err;
    }
  }
}

let defaultBackend: LocalWorkerBackend | null = null;

/** Returns the singleton default local Web Worker simulation backend. */
export function getDefaultSimulationBackend(): LocalWorkerBackend {
  if (!defaultBackend) {
    defaultBackend = new LocalWorkerBackend();
  }
  return defaultBackend;
}

/** Factory to construct either the local Web Worker backend or a remote FastAPI backend. */
export function createSimulationBackend(remoteUrl?: string): ISimulationBackend {
  if (remoteUrl && remoteUrl.trim().length > 0) {
    return new RemoteFastAPIBackend({ baseUrl: remoteUrl.trim() });
  }
  return getDefaultSimulationBackend();
}
