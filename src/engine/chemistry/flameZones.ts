/**
 * Bunsen burner & piezo lighter flame-zone thermophysics.
 * Computes realistic axial flame layers (cool gas core, inner cone tip,
 * outer oxidizing mantle, luminous sooty yellow zones, hot plume, above flame)
 * as a function of vessel/gauze height above the benchtop.
 *
 * Pure TypeScript (zero React / Three.js imports).
 */
import { clamp } from '@/engine/chemistry/constants';

export type FlameZoneId =
  | 'cool_gas_core'
  | 'inner_cone_tip'
  | 'outer_mantle'
  | 'hot_plume'
  | 'above_flame'
  | 'yellow_base'
  | 'yellow_luminous'
  | 'yellow_tip'
  | 'lighter_core'
  | 'lighter_tip'
  | 'lighter_plume'
  | 'off';

export interface FlameZoneResult {
  zoneId: FlameZoneId;
  label: string;
  flameTempC: number;
  powerWatts: number;
  sooty: boolean;
  badgeColor: string;
  normalizedU: number;
}

/** Bunsen burner barrel nozzle top height above benchtop (meters) */
export const BUNSEN_NOZZLE_TOP_Y = 0.138;

/** Lab piezo lighter nozzle top height above benchtop (meters) */
export const LIGHTER_NOZZLE_TOP_Y = 0.092;

/**
 * Computes the active Bunsen burner flame zone and thermal power delivered to
 * a vessel/gauze positioned at `heightAboveBenchM` meters above the benchtop.
 */
export function computeBunsenFlameZone(
  heightAboveBenchM: number,
  airCollarOpen: number,
  gasFlow: number
): FlameZoneResult {
  if (!Number.isFinite(heightAboveBenchM) || gasFlow <= 0) {
    return {
      zoneId: 'off',
      label: 'Burner Off',
      flameTempC: 22,
      powerWatts: 0,
      sooty: false,
      badgeColor: '#94a3b8',
      normalizedU: 0,
    };
  }

  const safeGas = clamp(gasFlow, 0.1, 1.0);
  const safeCollar = clamp(airCollarOpen, 0, 1);
  const flameH = (0.055 + 0.095 * safeGas) * (1.16 - 0.22 * safeCollar);
  const h = heightAboveBenchM - BUNSEN_NOZZLE_TOP_Y;
  const u = h / Math.max(0.03, flameH);
  const gasScale = 0.45 + 0.85 * safeGas;

  // Roaring Blue non-luminous flame
  if (safeCollar >= 0.5) {
    if (u < 0.3) {
      return {
        zoneId: 'cool_gas_core',
        label: 'Cool Unburned Gas Core',
        flameTempC: 350,
        powerWatts: Math.round(230 * gasScale),
        sooty: false,
        badgeColor: '#38bdf8',
        normalizedU: u,
      };
    }
    if (u < 0.56) {
      return {
        zoneId: 'inner_cone_tip',
        label: 'Inner Cone Tip (Hottest)',
        flameTempC: 1500,
        powerWatts: Math.round(1150 * gasScale),
        sooty: false,
        badgeColor: '#60a5fa',
        normalizedU: u,
      };
    }
    if (u <= 1.02) {
      return {
        zoneId: 'outer_mantle',
        label: 'Outer Oxidizing Mantle',
        flameTempC: 1050,
        powerWatts: Math.round(700 * gasScale),
        sooty: false,
        badgeColor: '#818cf8',
        normalizedU: u,
      };
    }
    if (u <= 1.65) {
      const t = clamp((u - 1.02) / (1.65 - 1.02), 0, 1);
      return {
        zoneId: 'hot_plume',
        label: 'Hot Combustion Plume',
        flameTempC: Math.round(650 + (180 - 650) * t),
        powerWatts: Math.round((360 + (75 - 360) * t) * gasScale),
        sooty: false,
        badgeColor: '#fbbf24',
        normalizedU: u,
      };
    }
    return {
      zoneId: 'above_flame',
      label: 'High Above Flame',
      flameTempC: 75,
      powerWatts: 30,
      sooty: false,
      badgeColor: '#94a3b8',
      normalizedU: u,
    };
  }

  // Yellow Safety luminous flame
  if (u < 0.25) {
    return {
      zoneId: 'yellow_base',
      label: 'Dark Base Zone',
      flameTempC: 340,
      powerWatts: Math.round(160 * gasScale),
      sooty: false,
      badgeColor: '#94a3b8',
      normalizedU: u,
    };
  }
  if (u < 0.78) {
    return {
      zoneId: 'yellow_luminous',
      label: 'Luminous Sooty Zone',
      flameTempC: 760,
      powerWatts: Math.round(440 * gasScale),
      sooty: true,
      badgeColor: '#f59e0b',
      normalizedU: u,
    };
  }
  if (u <= 1.12) {
    return {
      zoneId: 'yellow_tip',
      label: 'Luminous Outer Tip',
      flameTempC: 920,
      powerWatts: Math.round(560 * gasScale),
      sooty: true,
      badgeColor: '#fb923c',
      normalizedU: u,
    };
  }
  if (u <= 1.75) {
    const t = clamp((u - 1.12) / (1.75 - 1.12), 0, 1);
    return {
      zoneId: 'hot_plume',
      label: 'Warm Sooty Plume',
      flameTempC: Math.round(280 + (55 - 280) * t),
      powerWatts: Math.round(180 + (25 - 180) * t),
      sooty: false,
      badgeColor: '#fbbf24',
      normalizedU: u,
    };
  }
  return {
    zoneId: 'above_flame',
    label: 'High Above Flame',
    flameTempC: 55,
    powerWatts: 25,
    sooty: false,
    badgeColor: '#94a3b8',
    normalizedU: u,
  };
}

/**
 * Computes the active piezo lab lighter flame zone and thermal power delivered to
 * a vessel/gauze positioned at `heightAboveBenchM` meters above the benchtop.
 */
export function computeLighterFlameZone(
  heightAboveBenchM: number,
  flamePower: number
): FlameZoneResult {
  if (!Number.isFinite(heightAboveBenchM) || !Number.isFinite(flamePower) || flamePower <= 0.01) {
    return {
      zoneId: 'off',
      label: 'Lighter Off',
      flameTempC: 22,
      powerWatts: 0,
      sooty: false,
      badgeColor: '#94a3b8',
      normalizedU: 0,
    };
  }

  const safePower = clamp(flamePower, 0, 1.0);
  const flameH = 0.042 + 0.036 * safePower;
  const h = heightAboveBenchM - LIGHTER_NOZZLE_TOP_Y;
  const u = h / Math.max(0.03, flameH);

  if (u < 0.55) {
    return {
      zoneId: 'lighter_core',
      label: 'Lighter Inner Core',
      flameTempC: 600,
      powerWatts: 140,
      sooty: false,
      badgeColor: '#38bdf8',
      normalizedU: u,
    };
  }
  if (u <= 1.08) {
    return {
      zoneId: 'lighter_tip',
      label: 'Lighter Flame Tip',
      flameTempC: 1100,
      powerWatts: 320,
      sooty: false,
      badgeColor: '#f59e0b',
      normalizedU: u,
    };
  }
  if (u <= 1.75) {
    return {
      zoneId: 'lighter_plume',
      label: 'Warm Lighter Plume',
      flameTempC: 260,
      powerWatts: 85,
      sooty: false,
      badgeColor: '#fbbf24',
      normalizedU: u,
    };
  }
  return {
    zoneId: 'above_flame',
    label: 'High Above Lighter',
    flameTempC: 55,
    powerWatts: 20,
    sooty: false,
    badgeColor: '#94a3b8',
    normalizedU: u,
  };
}
