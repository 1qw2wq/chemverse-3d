/**
 * Core local chemistry simulation engine.
 * Orchestrates stoichiometry, Arrhenius kinetics, thermochemistry, boiling/melting plateaus,
 * exact acid-base pH, Ksp precipitation, ideal gas + Antoine pressure, gas-phase buoyancy,
 * indicator/dye optical mixing, and simulation events.
 *
 * Pure TypeScript (zero React / Three.js imports).
 */
import {
  clamp,
  MAX_FLUID_PLUMES,
  STANDARD_PRESSURE_PA,
  STANDARD_TEMP_K,
} from '@/engine/chemistry/constants';
import { computeLiquidVisuals, getIndicatorColorForPH } from '@/engine/chemistry/colorMixer';
import {
  computePassiveSmokeEmissions,
  computeVesselPressure,
  createSmokeEmission,
} from '@/engine/chemistry/gasAndPressure';
import { solveExactPH } from '@/engine/chemistry/phSolver';
import {
  computeAqueousVolumeL,
  computeContentsVolumeMl,
  computeTotalHeatCapacityJPerK,
  getReactionRules,
  getReagentById,
} from '@/engine/chemistry/reagentCatalog';
import { evaluateSolubilityEquilibria } from '@/engine/chemistry/solubilitySolver';
import {
  computeArrheniusRateConstant,
  stepThermalEnergy,
} from '@/engine/chemistry/thermoKinetics';
import type { FluidPlume, SmokeEmission, VesselState } from '@/engine/types';

export interface SimulationEvent {
  vesselId: string;
  tag: string;
  severity: 'info' | 'warning' | 'critical';
}

export interface StepSimulationResult {
  vessels: VesselState[];
  events: SimulationEvent[];
}

// Persistent simulation trackers (reset cleanly via resetSimulationStateLocal)
const clockTimersSec = new Map<string, number>();
const lastPlumeSpawnSec = new Map<string, number>();
let simClockSec = 0;
let plumeSeq = 1;

function nextPlumeId(prefix: string): string {
  plumeSeq += 1;
  return `${prefix}-${plumeSeq}`;
}

export function resetSimulationStateLocal(): void {
  clockTimersSec.clear();
  lastPlumeSpawnSec.clear();
  simClockSec = 0;
  plumeSeq = 1;
}

function cloneVessel(v: VesselState): VesselState {
  const cleanContents: Record<string, number> = {};
  for (const [k, mol] of Object.entries(v.contents)) {
    if (Number.isFinite(mol) && mol > 0) {
      cleanContents[k] = mol;
    }
  }
  return {
    ...v,
    capacityMl: Number.isFinite(v.capacityMl) && v.capacityMl > 0 ? v.capacityMl : 250,
    volumeMl: Number.isFinite(v.volumeMl) && v.volumeMl >= 0 ? v.volumeMl : 0,
    temperatureK: Number.isFinite(v.temperatureK) ? clamp(v.temperatureK, 63.15, 923.15) : STANDARD_TEMP_K,
    pressurePa: Number.isFinite(v.pressurePa) && v.pressurePa > 0 ? v.pressurePa : STANDARD_PRESSURE_PA,
    stirRpm: Number.isFinite(v.stirRpm) ? clamp(v.stirRpm, 0, 2000) : 0,
    heatPower: Number.isFinite(v.heatPower) ? clamp(v.heatPower, 0, 1.5) : 0,
    position: [v.position[0], v.position[1], v.position[2]],
    rotation: [v.rotation[0], v.rotation[1], v.rotation[2]],
    contents: cleanContents,
    layers: v.layers ? v.layers.map((l) => ({ ...l })) : undefined,
    plumes: v.plumes.map((p) => ({
      ...p,
      originLocal: [p.originLocal[0], p.originLocal[1], p.originLocal[2]],
    })),
    smokeEmissions: v.smokeEmissions.map((s) => ({ ...s })),
    activeReactionRates: { ...v.activeReactionRates },
  };
}

function maybeSpawnPlume(
  vessel: VesselState,
  key: string,
  kind: FluidPlume['kind'],
  colorHex: string,
  minIntervalSec = 0.65,
  originLocal?: [number, number, number]
): boolean {
  const last = lastPlumeSpawnSec.get(key) ?? -999;
  if (simClockSec - last < minIntervalSec) {
    return false;
  }
  lastPlumeSpawnSec.set(key, simClockSec);

  const hash = (plumeSeq * 2654435761) >>> 0;
  const rx = ((hash % 1000) / 1000 - 0.5) * 0.44;
  const rz = (((hash >>> 10) % 1000) / 1000 - 0.5) * 0.44;
  const origin: [number, number, number] =
    originLocal ??
    (kind === 'clock_wave'
      ? [0, 0.14, 0]
      : [rx, kind === 'diffusion' ? 0.78 : kind === 'precipitate_cloud' ? 0.64 : 0.52, rz]);

  const plume: FluidPlume = {
    id: nextPlumeId(kind),
    originLocal: origin,
    colorHex,
    radius: kind === 'clock_wave' ? 0.16 : 0.22,
    intensity: kind === 'glow' ? 1.45 : 1.2,
    ageSec: 0,
    kind,
  };

  vessel.plumes = [...vessel.plumes.slice(-(MAX_FLUID_PLUMES - 1)), plume];
  return true;
}

/**
 * Adds a reagent (in moles) into a vessel and updates immediate physical/optical properties
 * including localized diffusion/indicator/glow plumes.
 */
export function addReagentToVesselLocal(
  inputVessel: VesselState,
  reagentId: string,
  moles: number,
  originLocal?: [number, number, number]
): VesselState {
  const vessel = cloneVessel(inputVessel);
  if (!Number.isFinite(moles) || moles <= 0) return vessel;
  const safeMoles = moles;

  vessel.contents[reagentId] = (vessel.contents[reagentId] ?? 0) + safeMoles;

  const reagent = getReagentById(reagentId);
  const nextVolume = computeContentsVolumeMl(vessel.contents);
  vessel.volumeMl = Number(Math.max(0, Math.min(vessel.capacityMl * 1.15, nextVolume)).toFixed(2));

  // Dissolution enthalpy approximation for classic demo salts
  if (reagentId === 'nh4no3' || reagentId === 'nh4scn') {
    const cTotal = computeTotalHeatCapacityJPerK(vessel.contents);
    vessel.temperatureK = clamp(vessel.temperatureK - (safeMoles * 25700) / cTotal, 243.15, 390);
  } else if (reagentId === 'naoh' || reagentId === 'h2so4') {
    const cTotal = computeTotalHeatCapacityJPerK(vessel.contents);
    vessel.temperatureK = clamp(vessel.temperatureK + (safeMoles * 18000) / cTotal, 260, 390);
  }

  // Recalculate exact pH & liquid visuals
  vessel.pH = Number(solveExactPH(vessel.contents, vessel.volumeMl, vessel.temperatureK).toFixed(2));
  const visuals = computeLiquidVisuals(vessel.contents, vessel.pH);
  vessel.baseColorHex = visuals.baseColorHex;
  vessel.baseOpacity = visuals.baseOpacity;
  vessel.layers = visuals.layers;

  // Determine plume color for visual feedback on pour/drop (keep clear/metal additions subtle, never harsh magenta/blue)
  const indicatorColor = getIndicatorColorForPH(reagentId, vessel.pH);
  const hasPhenolphthalein = (vessel.contents['phenolphthalein'] ?? 0) > 1e-7;
  const isOpaqueSolidMetal = reagent?.category === 'metal';
  let plumeColor =
    indicatorColor ??
    (isOpaqueSolidMetal ? '#e6eff5' : (reagent?.colorHex ?? '#dce4ea'));
  let plumeKind: FluidPlume['kind'] = 'diffusion';

  if (reagentId === 'naoh' || reagentId === 'koh' || reagentId === 'nh3') {
    if (hasPhenolphthalein) {
      plumeColor = '#c41e68';
    }
  } else if (reagent?.category === 'smoke_former' && !vessel.sealed) {
    const passive = computePassiveSmokeEmissions(vessel);
    vessel.smokeEmissions = passive;
  } else if (reagentId === 'luminol' && (vessel.contents['h2o2'] ?? 0) > 1e-5) {
    plumeColor = '#1d63e6';
    plumeKind = 'glow';
    vessel.emissiveGlowHex = '#1d63e6';
    vessel.emissiveIntensity = Math.max(vessel.emissiveIntensity, 0.55);
  }

  const spawnOrigin: [number, number, number] = originLocal ?? [
    0.04,
    0.84,
    0.04,
  ];

  const isColorlessRipple =
    plumeColor === '#e6eff5' || plumeColor === '#dce4ea' || plumeColor === '#eceae2';

  vessel.plumes = [
    ...vessel.plumes.slice(-(MAX_FLUID_PLUMES - 1)),
    {
      id: nextPlumeId('drop'),
      originLocal: spawnOrigin,
      colorHex: plumeColor,
      radius: 0.2,
      intensity: plumeKind === 'glow' ? 0.85 : isColorlessRipple ? 0.22 : 1.05,
      ageSec: 0,
      kind: plumeKind,
    },
  ];

  // Immediate Ksp check so pouring KI into Pb(NO3)2 spawns gold cloud immediately
  const precipResults = evaluateSolubilityEquilibria(vessel.contents, vessel.volumeMl);
  for (const pr of precipResults) {
    if (pr.precipitates) {
      vessel.sedimentColorHex = pr.colorHex;
      vessel.plumes = [
        ...vessel.plumes.slice(-(MAX_FLUID_PLUMES - 1)),
        {
          id: nextPlumeId('precip'),
          originLocal: [spawnOrigin[0], Math.max(0.45, spawnOrigin[1] - 0.12), spawnOrigin[2]],
          colorHex: pr.colorHex,
          radius: 0.28,
          intensity: 1.3,
          ageSec: 0,
          kind: 'precipitate_cloud',
        },
      ];
    }
  }

  return vessel;
}

/**
 * Advances all vessels by dt seconds with full scientific coupling.
 */
export function stepSimulationLocal(
  inputVessels: VesselState[],
  dtRaw: number,
  ambientTempK = STANDARD_TEMP_K
): StepSimulationResult {
  const dt = Number.isFinite(dtRaw) ? clamp(dtRaw, 0, 0.25) : 0;
  const safeAmbientTempK = Number.isFinite(ambientTempK)
    ? clamp(ambientTempK, 200, 400)
    : STANDARD_TEMP_K;
  simClockSec += dt;

  const rules = getReactionRules();
  const nextVessels: VesselState[] = [];
  const events: SimulationEvent[] = [];

  for (let vi = 0; vi < inputVessels.length; vi++) {
    const src = inputVessels[vi];
    if (!src) continue;
    const v = cloneVessel(src);
    const prevTempK = v.temperatureK;
    const prevShattered = Boolean(v.shattered);

    // Advance existing shader plumes
    const stirBoost = 1 + (v.stirRpm / 400) * 1.35;
    const heatBoost = 1 + v.heatPower * 0.7;
    for (let j = v.plumes.length - 1; j >= 0; j--) {
      const p = v.plumes[j];
      if (!p) continue;
      p.ageSec += dt;
      const speed =
        p.kind === 'clock_wave'
          ? 0.45
          : p.kind === 'precipitate_cloud'
            ? 0.15 * heatBoost
            : 0.22 * stirBoost * heatBoost;
      p.radius = Math.min(2.35, p.radius + speed * dt);
      if (p.kind === 'precipitate_cloud') {
        p.originLocal[1] = Math.max(0.08, p.originLocal[1] - 0.06 * dt);
      }
      if (p.ageSec > 16 && p.kind !== 'glow') {
        p.intensity = Math.max(0.18, p.intensity - dt * 0.08);
      }
    }

    if (v.shattered) {
      v.pressurePa = STANDARD_PRESSURE_PA;
      v.smokeEmissions = computePassiveSmokeEmissions(v).slice(0, 4);
      nextVessels.push(v);
      continue;
    }

    const volumeL = computeAqueousVolumeL(v.contents, v.volumeMl);
    const heatCapacityJPerK = computeTotalHeatCapacityJPerK(v.contents);
    const newRates: Record<string, number> = {};
    const smokeMap = new Map<string, SmokeEmission>();

    let reactionHeatInJ = 0;
    let producedGasMoles = 0;
    let activeGlowColor: string | undefined;
    let activeGlowStrength = 0;

    for (let ri = 0; ri < rules.length; ri++) {
      const rule = rules[ri];
      if (!rule) continue;

      // Minimum temperature gate
      if (rule.minTempK !== undefined && v.temperatureK < rule.minTempK) {
        continue;
      }

      // Check reactants availability & limiting extent
      let limitingExtent = Infinity;
      let concProduct = 1;
      let hasAllReactants = true;

      for (const [rid, coeff] of Object.entries(rule.reactants)) {
        const moles = v.contents[rid] ?? 0;
        if (moles <= 1e-8) {
          hasAllReactants = false;
          break;
        }
        limitingExtent = Math.min(limitingExtent, moles / coeff);
        const rConc = Math.min(5.0, moles / volumeL);
        concProduct *= Math.pow(Math.max(1e-4, rConc), Math.min(coeff, 2));
      }

      if (!hasAllReactants || limitingExtent <= 1e-9 || !Number.isFinite(limitingExtent)) {
        continue;
      }

      // UV-only fluorescence (e.g. fluorescein) does not consume moles
      if (rule.requiresUv) {
        activeGlowColor = rule.glowColorHex ?? '#3d9e58';
        activeGlowStrength = Math.max(activeGlowStrength, 0.72);
        if (rule.plumeKind && rule.plumeColorHex) {
          maybeSpawnPlume(v, `${v.id}:${rule.id}`, rule.plumeKind, rule.plumeColorHex, 1.4);
        }
        continue;
      }

      // Clock reaction induction delay
      if (rule.inductionSec && rule.inductionSec > 0) {
        const timerKey = `${v.id}:${rule.id}`;
        const prevElapsed = clockTimersSec.get(timerKey) ?? 0;
        // Higher temperature & stirring shorten induction period via Arrhenius sensitivity
        const tempSpeedup = clamp(Math.exp((v.temperatureK - 293.15) * 0.05), 0.4, 3.5);
        const nextElapsed = prevElapsed + dt * tempSpeedup;
        clockTimersSec.set(timerKey, nextElapsed);
        if (nextElapsed < rule.inductionSec) {
          continue;
        }
        // Trigger clock wave!
        maybeSpawnPlume(
          v,
          timerKey,
          rule.plumeKind ?? 'clock_wave',
          rule.plumeColorHex ?? '#0d1024',
          1.2,
          [0, 0.14, 0]
        );
        events.push({ vesselId: v.id, tag: 'clock_wave', severity: 'info' });
      }

      // Check catalyst presence
      const catalystPresent = Boolean(
        rule.catalysts && rule.catalysts.some((cid) => (v.contents[cid] ?? 0) > 1e-6)
      );

      // Arrhenius kinetics with stir & catalyst factors
      const k = computeArrheniusRateConstant(rule, v.temperatureK, v.stirRpm, catalystPresent);
      // Scale rate cleanly for real-time 60Hz interactive observation
      const rawRateMolPerLSec = k * concProduct * 0.015;
      const clampedRateMolPerLSec = clamp(rawRateMolPerLSec, 0, 2.5);
      const maxStepExtent = Math.min(limitingExtent, clampedRateMolPerLSec * volumeL * dt);

      // Avoid consuming entire solid/liquid demo instantaneously for gentle showcase feel
      const extent =
        rule.id === 'iodine_sublimation' || rule.id === 'hot_ice_crystallization'
          ? Math.min(limitingExtent * 0.25, maxStepExtent)
          : Math.min(limitingExtent, maxStepExtent);

      if (extent <= 1e-10) continue;

      const rateActual = extent / Math.max(1e-6, volumeL * dt);
      newRates[rule.id] = Number(rateActual.toFixed(6));

      // Stoichiometric reactant consumption & product creation
      if (rule.id !== 'iodine_sublimation' && rule.id !== 'hot_ice_crystallization') {
        for (const [rid, coeff] of Object.entries(rule.reactants)) {
          const nextMol = (v.contents[rid] ?? 0) - coeff * extent;
          if (nextMol <= 1e-10) {
            delete v.contents[rid];
          } else {
            v.contents[rid] = nextMol;
          }
        }
        for (const [pid, coeff] of Object.entries(rule.products)) {
          const prodReagent = getReagentById(pid);
          const added = coeff * extent;
          if (prodReagent?.phase === 'gas') {
            producedGasMoles += added;
            if (v.sealed) {
              v.contents[pid] = (v.contents[pid] ?? 0) + added;
            }
          } else {
            v.contents[pid] = (v.contents[pid] ?? 0) + added;
          }
        }
      }

      // Thermochemistry: exothermic ΔH < 0 adds positive heat to the liquid
      reactionHeatInJ += -rule.deltaHrxnKjPerMol * 1000 * extent;

      // Smoke emission generation
      if (rule.smokeGasId) {
        const gasRate = extent / Math.max(1e-4, dt);
        const gasTempK =
          rule.smokeGasId === 'co2' && rule.id === 'dry_ice_sublimation'
            ? 210
            : v.temperatureK + (rule.deltaHrxnKjPerMol < 0 ? 15 : -8);
        const emission = createSmokeEmission(rule.smokeGasId, gasRate, gasTempK);
        const existing = smokeMap.get(rule.smokeGasId);
        if (!existing || emission.rateMolPerSec > existing.rateMolPerSec) {
          smokeMap.set(rule.smokeGasId, emission);
        }
        if (gasRate > 0.01) {
          events.push({ vesselId: v.id, tag: 'smoke_eruption', severity: 'warning' });
        }
      }

      // Localized shader plumes
      if (rule.plumeKind && rule.plumeColorHex) {
        maybeSpawnPlume(v, `${v.id}:${rule.id}`, rule.plumeKind, rule.plumeColorHex, 0.72);
      }

      // Precipitate sediment accumulation
      if (rule.category === 'precipitation' || rule.precipitateColorHex) {
        v.sedimentHeight = clamp(v.sedimentHeight + extent * 1.8, 0, 0.34);
        if (rule.precipitateColorHex) {
          v.sedimentColorHex = rule.precipitateColorHex;
        }
        if (extent > 1e-5) {
          events.push({ vesselId: v.id, tag: 'precipitate', severity: 'info' });
        }
      }

      // Catalytic foam eruption (Elephant Toothpaste)
      if (rule.producesFoam && ((v.contents['dish_soap'] ?? 0) > 1e-5 || catalystPresent)) {
        v.foamExpansion = clamp(v.foamExpansion + extent * 3.8, 0, 1.5);
        if (v.foamExpansion > 0.15) {
          events.push({ vesselId: v.id, tag: 'foam_eruption', severity: 'warning' });
        }
      }

      // Crystallization growth (hot ice & silver-on-copper dendrites)
      if (rule.category === 'crystallization') {
        v.crystalProgress = clamp(v.crystalProgress + dt * 0.16, 0, 1.0);
        if (rule.id === 'hot_ice_crystallization') {
          reactionHeatInJ += 45 * dt; // Exothermic heat release during solidification
        }
      }

      // Chemiluminescence glow (kept physically subtle, never blown-out neon)
      if (rule.glowColorHex) {
        activeGlowColor = rule.glowColorHex;
        activeGlowStrength = Math.max(activeGlowStrength, 0.78);
      }
    }

    // Secondary Ksp solubility precipitation check
    const kspHits = evaluateSolubilityEquilibria(v.contents, v.volumeMl);
    for (const hit of kspHits) {
      if (hit.precipitates) {
        v.sedimentColorHex = hit.colorHex;
        maybeSpawnPlume(v, `${v.id}:ksp:${hit.solidId}`, 'precipitate_cloud', hit.colorHex, 1.2);
      }
    }

    // Passive smoke emissions from volatile/subliming smoke-formers
    const passiveSmokes = computePassiveSmokeEmissions(v);
    for (const ps of passiveSmokes) {
      const existing = smokeMap.get(ps.gasId);
      if (!existing || ps.rateMolPerSec > existing.rateMolPerSec) {
        smokeMap.set(ps.gasId, ps);
      }
    }

    v.smokeEmissions = Array.from(smokeMap.values());
    v.activeReactionRates = newRates;

    // Update glow state
    if (activeGlowColor) {
      v.emissiveGlowHex = activeGlowColor;
      v.emissiveIntensity = Math.min(0.95, Math.max(v.emissiveIntensity, activeGlowStrength));
    } else if (v.emissiveIntensity > 0 && (v.contents['luminol'] ?? 0) < 1e-6 && (v.contents['fluorescein'] ?? 0) < 1e-6) {
      v.emissiveIntensity = Math.max(0, v.emissiveIntensity - dt * 0.4);
    }

    // Thermal step (dQ, dT, boiling/freezing plateaus, cooling to ambient)
    const waterMoles = v.contents['h2o'] ?? 0;
    const thermal = stepThermalEnergy(
      v.temperatureK,
      heatCapacityJPerK,
      reactionHeatInJ,
      v.heatPower,
      safeAmbientTempK,
      waterMoles,
      dt,
      v.sealed,
      v.pressurePa
    );
    v.temperatureK = Number(thermal.nextTempK.toFixed(2));
    if (thermal.evaporatedWaterMol > 0 && !v.sealed) {
      v.contents['h2o'] = Math.max(0, waterMoles - thermal.evaporatedWaterMol);
    }
    if (thermal.isBoiling) {
      events.push({ vesselId: v.id, tag: 'boiling', severity: 'info' });
    }

    if (dt > 0) {
      const dTempPerSec = Math.abs(v.temperatureK - prevTempK) / dt;
      if (dTempPerSec > 2.0) {
        events.push({ vesselId: v.id, tag: 'temp_spike', severity: 'warning' });
      }
    }

    // Update volume, exact pH, and optical visuals
    const nextVol = computeContentsVolumeMl(v.contents);
    v.volumeMl = Number(Math.max(0, Math.min(v.capacityMl * 1.15, nextVol)).toFixed(2));
    v.pH = Number(solveExactPH(v.contents, v.volumeMl, v.temperatureK).toFixed(2));
    const visuals = computeLiquidVisuals(v.contents, v.pH);
    v.baseColorHex = visuals.baseColorHex;
    v.baseOpacity = visuals.baseOpacity;
    v.layers = visuals.layers;

    // Ideal gas + Antoine vapor pressure + over-pressure shatter check
    const pressureRes = computeVesselPressure(v, producedGasMoles);
    v.pressurePa = pressureRes.pressurePa;
    if (pressureRes.overPressureEvent && !pressureRes.shattered) {
      events.push({ vesselId: v.id, tag: 'over_pressure', severity: 'warning' });
    }
    if (pressureRes.shattered && !prevShattered) {
      v.shattered = true;
      v.sealed = false;
      v.pressurePa = STANDARD_PRESSURE_PA;
      events.push({ vesselId: v.id, tag: 'vessel_shattered', severity: 'critical' });
    }

    nextVessels.push(v);
  }

  return { vessels: nextVessels, events };
}
