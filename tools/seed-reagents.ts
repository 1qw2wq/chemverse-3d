#!/usr/bin/env tsx
/**
 * ChemVerse 3D — PubChem PUG-REST Reagent Seeder & Enricher
 *
 * Uses Node.js native fetch() against the PubChem PUG-REST API to enrich
 * existing reagents in src/engine/data/reagents.json and expand the catalog
 * to 200+ real laboratory compounds with verified CID, molecular formula,
 * molar mass, and Isomeric/Canonical SMILES.
 *
 * Usage:
 *   npx tsx tools/seed-reagents.ts --dry-run
 *   npx tsx tools/seed-reagents.ts --limit 30 --delay-ms 250
 *   npx tsx tools/seed-reagents.ts --offline   # scaffold missing entries without network
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { GHSHazard, Phase, Reagent, ReagentCategory } from '../src/engine/types.ts';

interface SeedSpec {
  id: string;
  query: string;
  formula: string;
  name: string;
  category: ReagentCategory;
  phase: Phase;
  molarMass: number;
  density: number;
  colorHex: string;
  opacity: number;
  miscibilityGroup: Reagent['miscibilityGroup'];
  ghsHazards: GHSHazard[];
  smiles?: string;
}

interface CliOptions {
  dryRun: boolean;
  offline: boolean;
  limit: number;
  delayMs: number;
  targetFile: string;
  verbose: boolean;
}

interface PubChemProperty {
  CID: number;
  MolecularFormula?: string;
  MolecularWeight?: string | number;
  IsomericSMILES?: string;
  CanonicalSMILES?: string;
  SMILES?: string;
  IUPACName?: string;
}

const DEFAULT_TARGET = path.resolve(process.cwd(), 'src/engine/data/reagents.json');
const PUBCHEM_BASE = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name';

/**
 * Curated 220+ compound seed list covering AP / IB / A-Level / undergrad labs.
 * Preserves existing detailed thermodynamic records in reagents.json and adds
 * any missing compounds enriched with live PubChem metadata.
 */
const SEED_SPECS: SeedSpec[] = [
  // Solvents & Water
  ['water', 'water', 'H2O', 'Distilled Water', 'solvent', 'liquid', 18.015, 0.998, '#d8f1ff', 0.22, 'aqueous', []],
  ['ethanol', 'ethanol', 'C2H5OH', 'Ethanol', 'solvent', 'liquid', 46.068, 0.789, '#eef7ff', 0.24, 'aqueous', ['flammable', 'irritant']],
  ['methanol', 'methanol', 'CH3OH', 'Methanol', 'solvent', 'liquid', 32.042, 0.792, '#eef7ff', 0.24, 'aqueous', ['flammable', 'toxic', 'health_hazard']],
  ['isopropanol', 'isopropanol', 'C3H8O', 'Isopropyl Alcohol', 'solvent', 'liquid', 60.095, 0.786, '#f0f7ff', 0.24, 'aqueous', ['flammable', 'irritant']],
  ['acetone', 'acetone', 'C3H6O', 'Acetone', 'solvent', 'liquid', 58.08, 0.784, '#f2f7ff', 0.23, 'aqueous', ['flammable', 'irritant']],
  ['hexane', 'hexane', 'C6H14', 'n-Hexane', 'solvent', 'liquid', 86.175, 0.659, '#fffce8', 0.24, 'nonpolar', ['flammable', 'health_hazard', 'environmental']],
  ['cyclohexane', 'cyclohexane', 'C6H12', 'Cyclohexane', 'solvent', 'liquid', 84.16, 0.779, '#fbfbe8', 0.24, 'nonpolar', ['flammable', 'health_hazard', 'environmental']],
  ['heptane', 'heptane', 'C7H16', 'n-Heptane', 'solvent', 'liquid', 100.204, 0.684, '#fafae8', 0.24, 'nonpolar', ['flammable', 'health_hazard', 'environmental']],
  ['toluene', 'toluene', 'C7H8', 'Toluene', 'solvent', 'liquid', 92.14, 0.867, '#f8f6e8', 0.26, 'nonpolar', ['flammable', 'health_hazard', 'irritant']],
  ['diethyl_ether', 'diethyl ether', 'C4H10O', 'Diethyl Ether', 'solvent', 'liquid', 74.122, 0.713, '#f7f8ff', 0.2, 'nonpolar', ['flammable', 'irritant']],
  ['ethyl_acetate', 'ethyl acetate', 'C4H8O2', 'Ethyl Acetate', 'solvent', 'liquid', 88.106, 0.902, '#fffef0', 0.22, 'nonpolar', ['flammable', 'irritant']],
  ['dichloromethane', 'dichloromethane', 'CH2Cl2', 'Dichloromethane', 'solvent', 'liquid', 84.933, 1.326, '#eef2f5', 0.26, 'nonpolar', ['health_hazard', 'irritant']],
  ['chloroform', 'chloroform', 'CHCl3', 'Chloroform', 'solvent', 'liquid', 119.378, 1.489, '#edf1f5', 0.26, 'nonpolar', ['toxic', 'health_hazard']],
  ['dmso', 'dimethyl sulfoxide', 'C2H6OS', 'Dimethyl Sulfoxide', 'solvent', 'liquid', 78.133, 1.1, '#f4f7fb', 0.26, 'aqueous', []],
  ['dmf', 'dimethylformamide', 'C3H7NO', 'N,N-Dimethylformamide', 'solvent', 'liquid', 73.095, 0.944, '#f5f6fa', 0.25, 'aqueous', ['flammable', 'health_hazard', 'irritant']],
  ['acetonitrile', 'acetonitrile', 'CH3CN', 'Acetonitrile', 'solvent', 'liquid', 41.053, 0.786, '#f4f8ff', 0.22, 'aqueous', ['flammable', 'irritant']],
  ['glycerol', 'glycerol', 'C3H8O3', 'Glycerol', 'solvent', 'liquid', 92.094, 1.261, '#f6f8fa', 0.3, 'aqueous', []],
  ['tetrahydrofuran', 'tetrahydrofuran', 'C4H8O', 'Tetrahydrofuran', 'solvent', 'liquid', 72.107, 0.889, '#f6f8ff', 0.22, 'aqueous', ['flammable', 'health_hazard', 'irritant']],
  ['heavy_water', 'deuterium oxide', 'D2O', 'Heavy Water', 'solvent', 'liquid', 20.028, 1.107, '#d0eeff', 0.22, 'aqueous', []],
  ['carbon_tetrachloride', 'carbon tetrachloride', 'CCl4', 'Carbon Tetrachloride', 'solvent', 'liquid', 153.82, 1.594, '#edf3f7', 0.26, 'nonpolar', ['toxic', 'health_hazard', 'environmental']],
  ['mineral_oil', 'mineral oil', 'C18H38', 'Mineral Oil', 'solvent', 'liquid', 254.5, 0.84, '#f7f3dd', 0.32, 'nonpolar', []],
  ['pyridine', 'pyridine', 'C5H5N', 'Pyridine', 'solvent', 'liquid', 79.101, 0.982, '#fff9de', 0.28, 'aqueous', ['flammable', 'irritant']],
  ['dioxane', '1,4-dioxane', 'C4H8O2', '1,4-Dioxane', 'solvent', 'liquid', 88.106, 1.033, '#f6f7fc', 0.24, 'aqueous', ['flammable', 'health_hazard', 'irritant']],
  ['butanol_1', '1-butanol', 'C4H10O', '1-Butanol', 'solvent', 'liquid', 74.122, 0.81, '#f4f8ff', 0.25, 'nonpolar', ['flammable', 'corrosive', 'irritant']],
  ['pentane', 'pentane', 'C5H12', 'n-Pentane', 'solvent', 'liquid', 72.15, 0.626, '#f9fbff', 0.2, 'nonpolar', ['flammable', 'health_hazard', 'environmental']],

  // Strong & Weak Acids
  ['hcl', 'hydrochloric acid', 'HCl', 'Hydrochloric Acid', 'acid', 'aqueous', 36.458, 1.18, '#eef6ff', 0.25, 'aqueous', ['corrosive', 'irritant']],
  ['h2so4', 'sulfuric acid', 'H2SO4', 'Sulfuric Acid', 'acid', 'aqueous', 98.079, 1.84, '#f8fafc', 0.32, 'aqueous', ['corrosive']],
  ['hno3', 'nitric acid', 'HNO3', 'Nitric Acid', 'acid', 'aqueous', 63.013, 1.51, '#fff6d6', 0.3, 'aqueous', ['oxidizer', 'corrosive']],
  ['h3po4', 'phosphoric acid', 'H3PO4', 'Phosphoric Acid', 'acid', 'aqueous', 97.994, 1.685, '#f2f6fb', 0.28, 'aqueous', ['corrosive']],
  ['hbr', 'hydrobromic acid', 'HBr', 'Hydrobromic Acid', 'acid', 'aqueous', 80.912, 1.49, '#fff2dd', 0.28, 'aqueous', ['corrosive', 'irritant']],
  ['hi', 'hydroiodic acid', 'HI', 'Hydroiodic Acid', 'acid', 'aqueous', 127.912, 1.7, '#f8e9c9', 0.3, 'aqueous', ['corrosive']],
  ['hf', 'hydrofluoric acid', 'HF', 'Hydrofluoric Acid', 'acid', 'aqueous', 20.006, 1.15, '#eef6fc', 0.26, 'aqueous', ['toxic', 'corrosive']],
  ['hclo4', 'perchloric acid', 'HClO4', 'Perchloric Acid', 'acid', 'aqueous', 100.458, 1.67, '#f4f8fc', 0.28, 'aqueous', ['oxidizer', 'corrosive']],
  ['acetic_acid', 'acetic acid', 'CH3COOH', 'Acetic Acid', 'acid', 'liquid', 60.052, 1.049, '#f6f9ff', 0.25, 'aqueous', ['flammable', 'corrosive']],
  ['formic_acid', 'formic acid', 'HCOOH', 'Formic Acid', 'acid', 'liquid', 46.025, 1.22, '#f5f8fc', 0.25, 'aqueous', ['flammable', 'corrosive']],
  ['citric_acid', 'citric acid', 'C6H8O7', 'Citric Acid', 'acid', 'solid', 192.124, 1.665, '#ffffff', 0.88, 'aqueous', ['irritant']],
  ['oxalic_acid', 'oxalic acid', 'C2H2O4', 'Oxalic Acid', 'acid', 'solid', 90.034, 1.9, '#fafcff', 0.9, 'aqueous', ['corrosive', 'irritant']],
  ['lactic_acid', 'lactic acid', 'C3H6O3', 'Lactic Acid', 'acid', 'liquid', 90.078, 1.209, '#faf9f0', 0.28, 'aqueous', ['corrosive', 'irritant']],
  ['tartaric_acid', 'tartaric acid', 'C4H6O6', 'Tartaric Acid', 'acid', 'solid', 150.087, 1.79, '#ffffff', 0.9, 'aqueous', ['corrosive']],
  ['benzoic_acid', 'benzoic acid', 'C7H6O2', 'Benzoic Acid', 'acid', 'solid', 122.123, 1.266, '#fbfcfe', 0.92, 'nonpolar', ['corrosive', 'health_hazard']],
  ['salicylic_acid', 'salicylic acid', 'C7H6O3', 'Salicylic Acid', 'acid', 'solid', 138.122, 1.443, '#ffffff', 0.92, 'nonpolar', ['corrosive', 'irritant']],
  ['boric_acid', 'boric acid', 'H3BO3', 'Boric Acid', 'acid', 'solid', 61.833, 1.435, '#ffffff', 0.9, 'aqueous', ['health_hazard']],
  ['malic_acid', 'malic acid', 'C4H6O5', 'Malic Acid', 'acid', 'solid', 134.087, 1.609, '#ffffff', 0.9, 'aqueous', ['irritant']],
  ['succinic_acid', 'succinic acid', 'C4H6O4', 'Succinic Acid', 'acid', 'solid', 118.088, 1.56, '#ffffff', 0.9, 'aqueous', ['corrosive']],
  ['propionic_acid', 'propionic acid', 'C3H6O2', 'Propionic Acid', 'acid', 'liquid', 74.079, 0.993, '#f6f8fb', 0.24, 'aqueous', ['flammable', 'corrosive']],
  ['butyric_acid', 'butyric acid', 'C4H8O2', 'Butyric Acid', 'acid', 'liquid', 88.106, 0.96, '#faf8e8', 0.26, 'aqueous', ['corrosive']],
  ['ascorbic_acid', 'ascorbic acid', 'C6H8O6', 'Ascorbic Acid (Vitamin C)', 'acid', 'solid', 176.124, 1.65, '#fffdf5', 0.9, 'aqueous', []],
  ['carbonic_acid', 'carbonic acid', 'H2CO3', 'Carbonic Acid', 'acid', 'aqueous', 62.025, 1.0, '#e6f4ff', 0.22, 'aqueous', []],
  ['sulfamic_acid', 'sulfamic acid', 'H3NO3S', 'Sulfamic Acid', 'acid', 'solid', 97.094, 2.15, '#ffffff', 0.9, 'aqueous', ['irritant', 'environmental']],
  ['trichloroacetic_acid', 'trichloroacetic acid', 'C2HCl3O2', 'Trichloroacetic Acid', 'acid', 'solid', 163.386, 1.62, '#fdfeff', 0.9, 'aqueous', ['corrosive', 'environmental']],

  // Bases
  ['naoh', 'sodium hydroxide', 'NaOH', 'Sodium Hydroxide', 'base', 'aqueous', 39.997, 2.13, '#f0f7ff', 0.26, 'aqueous', ['corrosive']],
  ['koh', 'potassium hydroxide', 'KOH', 'Potassium Hydroxide', 'base', 'aqueous', 56.105, 2.044, '#f0f7ff', 0.26, 'aqueous', ['corrosive']],
  ['lioh', 'lithium hydroxide', 'LiOH', 'Lithium Hydroxide', 'base', 'solid', 23.948, 1.46, '#ffffff', 0.92, 'aqueous', ['corrosive']],
  ['caoh2', 'calcium hydroxide', 'Ca(OH)2', 'Calcium Hydroxide', 'base', 'solid', 74.093, 2.211, '#f8fafc', 0.85, 'aqueous', ['corrosive']],
  ['baoh2', 'barium hydroxide', 'Ba(OH)2', 'Barium Hydroxide', 'base', 'solid', 171.342, 3.74, '#f9fbff', 0.92, 'aqueous', ['corrosive', 'irritant']],
  ['sroh2', 'strontium hydroxide', 'Sr(OH)2', 'Strontium Hydroxide', 'base', 'solid', 121.635, 3.625, '#fafcff', 0.9, 'aqueous', ['corrosive']],
  ['mgoh2', 'magnesium hydroxide', 'Mg(OH)2', 'Magnesium Hydroxide', 'base', 'solid', 58.32, 2.34, '#ffffff', 0.92, 'aqueous', []],
  ['nh3', 'ammonia', 'NH3', 'Ammonia', 'smoke_former', 'aqueous', 17.031, 0.88, '#eef9ff', 0.24, 'aqueous', ['corrosive', 'toxic', 'environmental']],
  ['nahco3', 'sodium bicarbonate', 'NaHCO3', 'Sodium Bicarbonate', 'base', 'solid', 84.007, 2.2, '#ffffff', 0.94, 'aqueous', []],
  ['na2co3', 'sodium carbonate', 'Na2CO3', 'Sodium Carbonate', 'base', 'solid', 105.988, 2.54, '#ffffff', 0.94, 'aqueous', ['irritant']],
  ['k2co3', 'potassium carbonate', 'K2CO3', 'Potassium Carbonate', 'base', 'solid', 138.205, 2.43, '#ffffff', 0.94, 'aqueous', ['irritant']],
  ['khco3', 'potassium bicarbonate', 'KHCO3', 'Potassium Bicarbonate', 'base', 'solid', 100.115, 2.17, '#ffffff', 0.92, 'aqueous', []],
  ['na3po4', 'trisodium phosphate', 'Na3PO4', 'Trisodium Phosphate', 'base', 'solid', 163.94, 2.536, '#ffffff', 0.92, 'aqueous', ['corrosive']],
  ['triethylamine', 'triethylamine', 'C6H15N', 'Triethylamine', 'base', 'liquid', 101.19, 0.726, '#fffdf2', 0.24, 'nonpolar', ['flammable', 'corrosive', 'toxic']],
  ['tris', 'tris(hydroxymethyl)aminomethane', 'C4H11NO3', 'Tris Base', 'base', 'solid', 121.136, 1.328, '#ffffff', 0.9, 'aqueous', []],
  ['borax', 'sodium tetraborate', 'Na2B4O7', 'Sodium Tetraborate (Borax)', 'base', 'solid', 201.22, 1.73, '#ffffff', 0.9, 'aqueous', ['health_hazard', 'irritant']],
  ['cao', 'calcium oxide', 'CaO', 'Calcium Oxide (Quicklime)', 'base', 'solid', 56.077, 3.34, '#f5f5f0', 0.94, 'solid', ['corrosive']],
  ['mgo', 'magnesium oxide', 'MgO', 'Magnesium Oxide', 'base', 'solid', 40.304, 3.58, '#fbfbf8', 0.95, 'solid', []],

  // Common Salts & Ionic Solids
  ['nacl', 'sodium chloride', 'NaCl', 'Sodium Chloride', 'salt', 'solid', 58.44, 2.16, '#ffffff', 0.9, 'aqueous', []],
  ['kcl', 'potassium chloride', 'KCl', 'Potassium Chloride', 'salt', 'solid', 74.551, 1.984, '#ffffff', 0.9, 'aqueous', []],
  ['licl', 'lithium chloride', 'LiCl', 'Lithium Chloride', 'salt', 'solid', 42.394, 2.068, '#ffffff', 0.9, 'aqueous', ['irritant']],
  ['cacl2', 'calcium chloride', 'CaCl2', 'Calcium Chloride', 'salt', 'solid', 110.98, 2.15, '#ffffff', 0.9, 'aqueous', ['irritant']],
  ['mgcl2', 'magnesium chloride', 'MgCl2', 'Magnesium Chloride', 'salt', 'solid', 95.211, 2.32, '#f8fbff', 0.9, 'aqueous', []],
  ['bacl2', 'barium chloride', 'BaCl2', 'Barium Chloride', 'salt', 'solid', 208.23, 3.856, '#ffffff', 0.92, 'aqueous', ['toxic']],
  ['srcl2', 'strontium chloride', 'SrCl2', 'Strontium Chloride', 'salt', 'solid', 158.526, 3.052, '#ffffff', 0.92, 'aqueous', ['corrosive']],
  ['alcl3', 'aluminum chloride', 'AlCl3', 'Aluminum Chloride', 'salt', 'solid', 133.34, 2.48, '#fffde0', 0.92, 'aqueous', ['corrosive']],
  ['fecl3', 'ferric chloride', 'FeCl3', 'Iron(III) Chloride', 'salt', 'aqueous', 162.204, 2.9, '#b85c14', 0.72, 'aqueous', ['corrosive', 'irritant']],
  ['fecl2', 'ferrous chloride', 'FeCl2', 'Iron(II) Chloride', 'salt', 'solid', 126.751, 3.16, '#8ac794', 0.85, 'aqueous', ['corrosive', 'irritant']],
  ['cucl2', 'cupric chloride', 'CuCl2', 'Copper(II) Chloride', 'salt', 'aqueous', 134.45, 3.386, '#10b981', 0.65, 'aqueous', ['corrosive', 'irritant', 'environmental']],
  ['zncl2', 'zinc chloride', 'ZnCl2', 'Zinc Chloride', 'salt', 'solid', 136.315, 2.907, '#ffffff', 0.9, 'aqueous', ['corrosive', 'environmental']],
  ['cocl2', 'cobalt chloride', 'CoCl2', 'Cobalt(II) Chloride', 'salt', 'solid', 129.839, 3.356, '#db4a73', 0.88, 'aqueous', ['toxic', 'health_hazard', 'environmental']],
  ['nicl2', 'nickel chloride', 'NiCl2', 'Nickel(II) Chloride', 'salt', 'solid', 129.599, 3.55, '#34d399', 0.85, 'aqueous', ['toxic', 'health_hazard', 'environmental']],
  ['mncl2', 'manganese chloride', 'MnCl2', 'Manganese(II) Chloride', 'salt', 'solid', 125.844, 2.977, '#f8b4c8', 0.85, 'aqueous', ['toxic']],
  ['sncl2', 'stannous chloride', 'SnCl2', 'Tin(II) Chloride', 'salt', 'solid', 189.6, 3.95, '#ffffff', 0.9, 'aqueous', ['corrosive', 'irritant', 'environmental']],
  ['cuso4', 'copper(II) sulfate', 'CuSO4', 'Copper(II) Sulfate', 'salt', 'aqueous', 159.609, 3.6, '#0284c7', 0.68, 'aqueous', ['irritant', 'environmental']],
  ['znso4', 'zinc sulfate', 'ZnSO4', 'Zinc Sulfate', 'salt', 'aqueous', 161.47, 3.54, '#f0f7ff', 0.25, 'aqueous', ['corrosive', 'environmental']],
  ['feso4', 'iron(II) sulfate', 'FeSO4', 'Iron(II) Sulfate', 'salt', 'aqueous', 151.908, 2.84, '#a7f3d0', 0.42, 'aqueous', ['irritant']],
  ['fe2so43', 'iron(III) sulfate', 'Fe2(SO4)3', 'Iron(III) Sulfate', 'salt', 'solid', 399.88, 3.097, '#eab308', 0.85, 'aqueous', ['corrosive']],
  ['mgso4', 'magnesium sulfate', 'MgSO4', 'Magnesium Sulfate', 'salt', 'solid', 120.366, 2.66, '#ffffff', 0.9, 'aqueous', []],
  ['na2so4', 'sodium sulfate', 'Na2SO4', 'Sodium Sulfate', 'salt', 'solid', 142.04, 2.664, '#ffffff', 0.9, 'aqueous', []],
  ['k2so4', 'potassium sulfate', 'K2SO4', 'Potassium Sulfate', 'salt', 'solid', 174.259, 2.66, '#ffffff', 0.9, 'aqueous', []],
  ['caso4', 'calcium sulfate', 'CaSO4', 'Calcium Sulfate', 'salt', 'solid', 136.14, 2.32, '#f8fafc', 0.94, 'solid', []],
  ['baso4', 'barium sulfate', 'BaSO4', 'Barium Sulfate', 'salt', 'solid', 233.39, 4.49, '#ffffff', 0.96, 'solid', []],
  ['al2so43', 'aluminum sulfate', 'Al2(SO4)3', 'Aluminum Sulfate', 'salt', 'solid', 342.15, 2.672, '#ffffff', 0.9, 'aqueous', ['corrosive']],
  ['niso4', 'nickel(II) sulfate', 'NiSO4', 'Nickel(II) Sulfate', 'salt', 'solid', 154.75, 4.01, '#10b981', 0.82, 'aqueous', ['health_hazard', 'environmental']],
  ['agno3', 'silver nitrate', 'AgNO3', 'Silver Nitrate', 'salt', 'aqueous', 169.873, 4.35, '#eef5ff', 0.24, 'aqueous', ['oxidizer', 'corrosive', 'environmental']],
  ['pbno32', 'lead(II) nitrate', 'Pb(NO3)2', 'Lead(II) Nitrate', 'salt', 'aqueous', 331.21, 4.53, '#f3f6fa', 0.24, 'aqueous', ['oxidizer', 'toxic', 'health_hazard', 'environmental']],
  ['kno3', 'potassium nitrate', 'KNO3', 'Potassium Nitrate', 'oxidizer', 'solid', 101.103, 2.109, '#ffffff', 0.9, 'aqueous', ['oxidizer']],
  ['nano3', 'sodium nitrate', 'NaNO3', 'Sodium Nitrate', 'oxidizer', 'solid', 84.995, 2.257, '#ffffff', 0.9, 'aqueous', ['oxidizer', 'irritant']],
  ['nh4no3', 'ammonium nitrate', 'NH4NO3', 'Ammonium Nitrate', 'oxidizer', 'solid', 80.043, 1.72, '#ffffff', 0.9, 'aqueous', ['oxidizer', 'irritant']],
  ['cano32', 'calcium nitrate', 'Ca(NO3)2', 'Calcium Nitrate', 'salt', 'solid', 164.088, 2.504, '#ffffff', 0.9, 'aqueous', ['oxidizer', 'corrosive']],
  ['cuno32', 'copper(II) nitrate', 'Cu(NO3)2', 'Copper(II) Nitrate', 'salt', 'aqueous', 187.556, 3.05, '#0ea5e9', 0.68, 'aqueous', ['oxidizer', 'corrosive', 'environmental']],
  ['znno32', 'zinc nitrate', 'Zn(NO3)2', 'Zinc Nitrate', 'salt', 'solid', 189.36, 2.065, '#ffffff', 0.9, 'aqueous', ['oxidizer', 'irritant', 'environmental']],
  ['feno33', 'iron(III) nitrate', 'Fe(NO3)3', 'Iron(III) Nitrate', 'salt', 'aqueous', 241.86, 1.68, '#d97706', 0.56, 'aqueous', ['oxidizer', 'corrosive']],
  ['ki', 'potassium iodide', 'KI', 'Potassium Iodide', 'salt', 'aqueous', 166.003, 3.123, '#f8fafc', 0.24, 'aqueous', ['health_hazard']],
  ['nai', 'sodium iodide', 'NaI', 'Sodium Iodide', 'salt', 'solid', 149.894, 3.67, '#ffffff', 0.9, 'aqueous', ['irritant', 'environmental']],
  ['kbr', 'potassium bromide', 'KBr', 'Potassium Bromide', 'salt', 'solid', 119.002, 2.74, '#ffffff', 0.9, 'aqueous', ['irritant']],
  ['nabr', 'sodium bromide', 'NaBr', 'Sodium Bromide', 'salt', 'solid', 102.894, 3.21, '#ffffff', 0.9, 'aqueous', []],
  ['naf', 'sodium fluoride', 'NaF', 'Sodium Fluoride', 'salt', 'solid', 41.988, 2.558, '#ffffff', 0.9, 'aqueous', ['toxic']],
  ['kf', 'potassium fluoride', 'KF', 'Potassium Fluoride', 'salt', 'solid', 58.097, 2.48, '#ffffff', 0.9, 'aqueous', ['toxic']],
  ['pbi2', 'lead(II) iodide', 'PbI2', 'Lead(II) Iodide', 'salt', 'solid', 461.01, 6.16, '#facc15', 0.96, 'solid', ['toxic', 'health_hazard', 'environmental']],
  ['agcl', 'silver chloride', 'AgCl', 'Silver Chloride', 'salt', 'solid', 143.32, 5.56, '#f8fafc', 0.95, 'solid', ['environmental']],
  ['agbr', 'silver bromide', 'AgBr', 'Silver Bromide', 'salt', 'solid', 187.77, 6.47, '#fef3c7', 0.95, 'solid', ['environmental']],
  ['agi', 'silver iodide', 'AgI', 'Silver Iodide', 'salt', 'solid', 234.77, 5.68, '#fde047', 0.95, 'solid', ['environmental']],
  ['caco3', 'calcium carbonate', 'CaCO3', 'Calcium Carbonate', 'salt', 'solid', 100.087, 2.711, '#f8fafc', 0.96, 'solid', []],
  ['baco3', 'barium carbonate', 'BaCO3', 'Barium Carbonate', 'salt', 'solid', 197.336, 4.286, '#ffffff', 0.95, 'solid', ['irritant']],
  ['na_acetate', 'sodium acetate', 'CH3COONa', 'Sodium Acetate', 'salt', 'solid', 82.034, 1.528, '#ffffff', 0.9, 'aqueous', []],
  ['k_acetate', 'potassium acetate', 'CH3COOK', 'Potassium Acetate', 'salt', 'solid', 98.142, 1.57, '#ffffff', 0.9, 'aqueous', []],
  ['nh4cl', 'ammonium chloride', 'NH4Cl', 'Ammonium Chloride', 'salt', 'solid', 53.491, 1.527, '#ffffff', 0.92, 'aqueous', ['irritant']],
  ['nh4scn', 'ammonium thiocyanate', 'NH4SCN', 'Ammonium Thiocyanate', 'salt', 'solid', 76.122, 1.305, '#ffffff', 0.9, 'aqueous', ['irritant']],
  ['kscn', 'potassium thiocyanate', 'KSCN', 'Potassium Thiocyanate', 'salt', 'aqueous', 97.181, 1.886, '#f6f9ff', 0.24, 'aqueous', ['irritant']],
  ['nascn', 'sodium thiocyanate', 'NaSCN', 'Sodium Thiocyanate', 'salt', 'solid', 81.072, 1.735, '#ffffff', 0.9, 'aqueous', ['irritant']],
  ['na2s2o3', 'sodium thiosulfate', 'Na2S2O3', 'Sodium Thiosulfate', 'reducer', 'aqueous', 158.11, 1.667, '#f2f7ff', 0.24, 'aqueous', []],
  ['na2so3', 'sodium sulfite', 'Na2SO3', 'Sodium Sulfite', 'reducer', 'solid', 126.043, 2.63, '#ffffff', 0.9, 'aqueous', []],
  ['nahso3', 'sodium bisulfite', 'NaHSO3', 'Sodium Bisulfite', 'reducer', 'solid', 104.061, 1.48, '#ffffff', 0.9, 'aqueous', ['irritant']],
  ['na2s', 'sodium sulfide', 'Na2S', 'Sodium Sulfide', 'salt', 'solid', 78.045, 1.856, '#fef9c3', 0.88, 'aqueous', ['corrosive', 'toxic', 'environmental']],
  ['k2cro4', 'potassium chromate', 'K2CrO4', 'Potassium Chromate', 'oxidizer', 'aqueous', 194.19, 2.732, '#facc15', 0.72, 'aqueous', ['toxic', 'health_hazard', 'environmental']],
  ['k2cr2o7', 'potassium dichromate', 'K2Cr2O7', 'Potassium Dichromate', 'oxidizer', 'aqueous', 294.185, 2.676, '#ea580c', 0.78, 'aqueous', ['oxidizer', 'toxic', 'corrosive', 'health_hazard', 'environmental']],
  ['k3fecnn6', 'potassium ferricyanide', 'K3[Fe(CN)6]', 'Potassium Ferricyanide', 'oxidizer', 'aqueous', 329.248, 1.89, '#dc2626', 0.7, 'aqueous', ['irritant']],
  ['k4fecnn6', 'potassium ferrocyanide', 'K4[Fe(CN)6]', 'Potassium Ferrocyanide', 'reducer', 'solid', 368.343, 1.85, '#fde047', 0.85, 'aqueous', []],
  ['na2hpo4', 'disodium phosphate', 'Na2HPO4', 'Disodium Phosphate', 'salt', 'solid', 141.96, 1.7, '#ffffff', 0.9, 'aqueous', []],
  ['nah2po4', 'monosodium phosphate', 'NaH2PO4', 'Monosodium Phosphate', 'salt', 'solid', 119.98, 2.04, '#ffffff', 0.9, 'aqueous', []],
  ['kh2po4', 'monopotassium phosphate', 'KH2PO4', 'Monopotassium Phosphate', 'salt', 'solid', 136.086, 2.338, '#ffffff', 0.9, 'aqueous', []],
  ['k2hpo4', 'dipotassium phosphate', 'K2HPO4', 'Dipotassium Phosphate', 'salt', 'solid', 174.18, 2.44, '#ffffff', 0.9, 'aqueous', []],
  ['nahco2', 'sodium formate', 'HCOONa', 'Sodium Formate', 'salt', 'solid', 68.007, 1.92, '#ffffff', 0.9, 'aqueous', []],
  ['na_citrate', 'sodium citrate', 'Na3C6H5O7', 'Sodium Citrate', 'salt', 'solid', 258.06, 1.76, '#ffffff', 0.9, 'aqueous', []],
  ['edta_na2', 'disodium EDTA', 'C10H14N2Na2O8', 'Disodium EDTA', 'salt', 'solid', 336.208, 0.86, '#ffffff', 0.9, 'aqueous', ['irritant']],
  ['nh42so4', 'ammonium sulfate', '(NH4)2SO4', 'Ammonium Sulfate', 'salt', 'solid', 132.14, 1.77, '#ffffff', 0.9, 'aqueous', []],
  ['nh4_acetate', 'ammonium acetate', 'CH3COONH4', 'Ammonium Acetate', 'salt', 'solid', 77.083, 1.17, '#ffffff', 0.9, 'aqueous', []],
  ['na2cro4', 'sodium chromate', 'Na2CrO4', 'Sodium Chromate', 'oxidizer', 'solid', 161.97, 2.72, '#fde047', 0.9, 'aqueous', ['toxic', 'corrosive', 'health_hazard', 'environmental']],
  ['kclO3', 'potassium chlorate', 'KClO3', 'Potassium Chlorate', 'oxidizer', 'solid', 122.55, 2.32, '#ffffff', 0.92, 'aqueous', ['oxidizer', 'irritant', 'environmental']],
  ['naclo3', 'sodium chlorate', 'NaClO3', 'Sodium Chlorate', 'oxidizer', 'solid', 106.44, 2.49, '#ffffff', 0.92, 'aqueous', ['oxidizer', 'irritant', 'environmental']],
  ['kclo4', 'potassium perchlorate', 'KClO4', 'Potassium Perchlorate', 'oxidizer', 'solid', 138.55, 2.52, '#ffffff', 0.92, 'aqueous', ['oxidizer', 'irritant']],
  ['kio3', 'potassium iodate', 'KIO3', 'Potassium Iodate', 'oxidizer', 'aqueous', 214.001, 3.89, '#f6f9ff', 0.24, 'aqueous', ['oxidizer', 'irritant']],
  ['na2s2o8', 'sodium persulfate', 'Na2S2O8', 'Sodium Persulfate', 'oxidizer', 'solid', 238.105, 2.4, '#ffffff', 0.9, 'aqueous', ['oxidizer', 'health_hazard', 'irritant']],
  ['k2s2o8', 'potassium persulfate', 'K2S2O8', 'Potassium Persulfate', 'oxidizer', 'solid', 270.322, 2.477, '#ffffff', 0.9, 'aqueous', ['oxidizer', 'health_hazard', 'irritant']],

  // Oxidizers, Reducers & Catalysts
  ['h2o2', 'hydrogen peroxide', 'H2O2', 'Hydrogen Peroxide', 'oxidizer', 'aqueous', 34.015, 1.11, '#eef8ff', 0.24, 'aqueous', ['oxidizer', 'corrosive']],
  ['kmno4', 'potassium permanganate', 'KMnO4', 'Potassium Permanganate', 'oxidizer', 'aqueous', 158.034, 2.7, '#7e22ce', 0.82, 'aqueous', ['oxidizer', 'corrosive', 'environmental']],
  ['naclo', 'sodium hypochlorite', 'NaClO', 'Sodium Hypochlorite', 'oxidizer', 'aqueous', 74.442, 1.11, '#fefce8', 0.3, 'aqueous', ['corrosive', 'environmental']],
  ['mno2', 'manganese dioxide', 'MnO2', 'Manganese(IV) Oxide', 'catalyst', 'solid', 86.937, 5.026, '#1f2937', 0.98, 'solid', ['irritant']],
  ['v2o5', 'vanadium pentoxide', 'V2O5', 'Vanadium(V) Oxide', 'catalyst', 'solid', 181.88, 3.357, '#ea580c', 0.95, 'solid', ['toxic', 'health_hazard', 'environmental']],
  ['nabh4', 'sodium borohydride', 'NaBH4', 'Sodium Borohydride', 'reducer', 'solid', 37.83, 1.074, '#ffffff', 0.92, 'solid', ['flammable', 'toxic', 'corrosive']],
  ['lialh4', 'lithium aluminum hydride', 'LiAlH4', 'Lithium Aluminum Hydride', 'reducer', 'solid', 37.95, 0.917, '#e2e8f0', 0.92, 'solid', ['flammable', 'corrosive']],
  ['oxalic_salt', 'sodium oxalate', 'Na2C2O4', 'Sodium Oxalate', 'reducer', 'solid', 134.0, 2.34, '#ffffff', 0.9, 'aqueous', ['irritant']],
  ['iodine', 'iodine', 'I2', 'Iodine', 'smoke_former', 'solid', 253.809, 4.933, '#4c1d95', 0.95, 'nonpolar', ['irritant', 'health_hazard', 'environmental']],
  ['bromine', 'bromine', 'Br2', 'Bromine', 'smoke_former', 'liquid', 159.808, 3.102, '#9a3412', 0.88, 'nonpolar', ['toxic', 'corrosive', 'environmental']],
  ['chlorine', 'chlorine', 'Cl2', 'Chlorine Gas', 'smoke_former', 'gas', 70.906, 3.214, '#bef264', 0.45, 'gas', ['oxidizer', 'toxic', 'corrosive', 'compressed_gas', 'environmental']],
  ['ozone', 'ozone', 'O3', 'Ozone', 'oxidizer', 'gas', 47.998, 2.144, '#bfdbfe', 0.28, 'gas', ['oxidizer', 'toxic', 'corrosive', 'environmental']],

  // Metals & Nonmetals
  ['cu', 'copper', 'Cu', 'Copper Metal', 'metal', 'solid', 63.546, 8.96, '#d97745', 0.98, 'solid', []],
  ['zn', 'zinc', 'Zn', 'Zinc Metal', 'metal', 'solid', 65.38, 7.14, '#94a3b8', 0.98, 'solid', ['environmental']],
  ['mg', 'magnesium', 'Mg', 'Magnesium Ribbon', 'metal', 'solid', 24.305, 1.738, '#e2e8f0', 0.98, 'solid', ['flammable']],
  ['na', 'sodium', 'Na', 'Sodium Metal', 'metal', 'solid', 22.99, 0.968, '#cbd5e1', 0.98, 'solid', ['flammable', 'corrosive']],
  ['k', 'potassium', 'K', 'Potassium Metal', 'metal', 'solid', 39.098, 0.862, '#94a3b8', 0.98, 'solid', ['flammable', 'corrosive']],
  ['li', 'lithium', 'Li', 'Lithium Metal', 'metal', 'solid', 6.94, 0.534, '#cbd5e1', 0.98, 'solid', ['flammable', 'corrosive']],
  ['fe', 'iron', 'Fe', 'Iron Filings', 'metal', 'solid', 55.845, 7.874, '#475569', 0.98, 'solid', []],
  ['al', 'aluminum', 'Al', 'Aluminum Foil', 'metal', 'solid', 26.982, 2.7, '#cbd5e1', 0.98, 'solid', ['flammable']],
  ['ag', 'silver', 'Ag', 'Silver Metal', 'metal', 'solid', 107.868, 10.49, '#e5e7eb', 0.98, 'solid', []],
  ['au', 'gold', 'Au', 'Gold Foil', 'metal', 'solid', 196.967, 19.3, '#f59e0b', 0.98, 'solid', []],
  ['pt', 'platinum', 'Pt', 'Platinum Wire', 'catalyst', 'solid', 195.084, 21.45, '#e2e8f0', 0.98, 'solid', []],
  ['pd', 'palladium', 'Pd', 'Palladium Catalyst', 'catalyst', 'solid', 106.42, 12.023, '#cbd5e1', 0.98, 'solid', []],
  ['pb', 'lead', 'Pb', 'Lead Metal', 'metal', 'solid', 207.2, 11.34, '#64748b', 0.98, 'solid', ['toxic', 'health_hazard', 'environmental']],
  ['sn', 'tin', 'Sn', 'Tin Metal', 'metal', 'solid', 118.71, 7.265, '#cbd5e1', 0.98, 'solid', []],
  ['ni', 'nickel', 'Ni', 'Nickel Metal', 'metal', 'solid', 58.693, 8.908, '#cbd5e1', 0.98, 'solid', ['health_hazard', 'irritant']],
  ['co', 'cobalt', 'Co', 'Cobalt Metal', 'metal', 'solid', 58.933, 8.9, '#94a3b8', 0.98, 'solid', ['health_hazard', 'environmental']],
  ['ca', 'calcium', 'Ca', 'Calcium Turnings', 'metal', 'solid', 40.078, 1.55, '#cbd5e1', 0.98, 'solid', ['flammable']],
  ['carbon_graphite', 'graphite', 'C', 'Carbon (Graphite)', 'metal', 'solid', 12.011, 2.26, '#1e293b', 0.99, 'solid', []],
  ['sulfur', 'sulfur', 'S8', 'Sulfur Powder', 'reducer', 'solid', 32.06, 2.07, '#fde047', 0.96, 'solid', ['irritant']],
  ['silicon', 'silicon', 'Si', 'Silicon', 'metal', 'solid', 28.085, 2.329, '#334155', 0.98, 'solid', []],
  ['phosphorus_red', 'red phosphorus', 'P4', 'Red Phosphorus', 'reducer', 'solid', 123.895, 2.2, '#b91c1c', 0.96, 'solid', ['flammable', 'environmental']],
  ['titanium', 'titanium', 'Ti', 'Titanium', 'metal', 'solid', 47.867, 4.506, '#94a3b8', 0.98, 'solid', []],

  // Gases & Smoke Formers
  ['co2', 'carbon dioxide', 'CO2', 'Carbon Dioxide', 'gas', 'gas', 44.01, 1.977, '#e2e8f0', 0.25, 'gas', ['compressed_gas']],
  ['co2_solid', 'dry ice', 'CO2', 'Dry Ice (Solid CO₂)', 'smoke_former', 'solid', 44.01, 1.56, '#f1f5f9', 0.92, 'solid', ['compressed_gas']],
  ['h2', 'hydrogen', 'H2', 'Hydrogen Gas', 'gas', 'gas', 2.016, 0.0899, '#f8fafc', 0.14, 'gas', ['flammable', 'compressed_gas']],
  ['o2', 'oxygen', 'O2', 'Oxygen Gas', 'gas', 'gas', 31.999, 1.429, '#e0f2fe', 0.15, 'gas', ['oxidizer', 'compressed_gas']],
  ['n2', 'nitrogen', 'N2', 'Nitrogen Gas', 'gas', 'gas', 28.013, 1.251, '#f1f5f9', 0.14, 'gas', ['compressed_gas']],
  ['he', 'helium', 'He', 'Helium Gas', 'gas', 'gas', 4.003, 0.1786, '#f8fafc', 0.12, 'gas', ['compressed_gas']],
  ['ar', 'argon', 'Ar', 'Argon Gas', 'gas', 'gas', 39.948, 1.784, '#ede9fe', 0.15, 'gas', ['compressed_gas']],
  ['ch4', 'methane', 'CH4', 'Methane Gas', 'gas', 'gas', 16.043, 0.717, '#f8fafc', 0.16, 'gas', ['flammable', 'compressed_gas']],
  ['c2h4', 'ethylene', 'C2H4', 'Ethylene Gas', 'gas', 'gas', 28.054, 1.178, '#f8fafc', 0.16, 'gas', ['flammable', 'compressed_gas']],
  ['c2h2', 'acetylene', 'C2H2', 'Acetylene Gas', 'gas', 'gas', 26.038, 1.17, '#f8fafc', 0.16, 'gas', ['flammable', 'compressed_gas']],
  ['no2', 'nitrogen dioxide', 'NO2', 'Nitrogen Dioxide', 'smoke_former', 'gas', 46.005, 1.88, '#c2410c', 0.66, 'gas', ['oxidizer', 'toxic', 'corrosive', 'compressed_gas']],
  ['no', 'nitric oxide', 'NO', 'Nitric Oxide', 'gas', 'gas', 30.006, 1.34, '#e2e8f0', 0.2, 'gas', ['oxidizer', 'toxic', 'corrosive', 'compressed_gas']],
  ['n2o', 'nitrous oxide', 'N2O', 'Nitrous Oxide', 'gas', 'gas', 44.013, 1.977, '#e2e8f0', 0.2, 'gas', ['oxidizer', 'compressed_gas']],
  ['so2', 'sulfur dioxide', 'SO2', 'Sulfur Dioxide', 'gas', 'gas', 64.066, 2.927, '#fef3c7', 0.26, 'gas', ['toxic', 'corrosive', 'compressed_gas']],
  ['h2s', 'hydrogen sulfide', 'H2S', 'Hydrogen Sulfide', 'gas', 'gas', 34.08, 1.539, '#fef9c3', 0.25, 'gas', ['flammable', 'toxic', 'compressed_gas', 'environmental']],
  ['co_gas', 'carbon monoxide', 'CO', 'Carbon Monoxide', 'gas', 'gas', 28.01, 1.25, '#e2e8f0', 0.15, 'gas', ['flammable', 'toxic', 'health_hazard', 'compressed_gas']],
  ['propane', 'propane', 'C3H8', 'Propane', 'gas', 'gas', 44.097, 2.01, '#f8fafc', 0.16, 'gas', ['flammable', 'compressed_gas']],
  ['butane', 'butane', 'C4H10', 'Butane', 'gas', 'gas', 58.122, 2.48, '#f8fafc', 0.16, 'gas', ['flammable', 'compressed_gas']],

  // Indicators & Fluorophores
  ['phenolphthalein', 'phenolphthalein', 'C20H14O4', 'Phenolphthalein', 'indicator', 'aqueous', 318.32, 1.299, '#fdf2f8', 0.22, 'aqueous', ['health_hazard']],
  ['bromothymol_blue', 'bromothymol blue', 'C27H28Br2O5S', 'Bromothymol Blue', 'indicator', 'aqueous', 624.38, 1.25, '#2563eb', 0.55, 'aqueous', []],
  ['methyl_orange', 'methyl orange', 'C14H14N3NaO3S', 'Methyl Orange', 'indicator', 'aqueous', 327.33, 1.28, '#f97316', 0.62, 'aqueous', ['toxic']],
  ['methyl_red', 'methyl red', 'C15H15N3O2', 'Methyl Red', 'indicator', 'aqueous', 269.3, 0.79, '#dc2626', 0.62, 'aqueous', []],
  ['bromocresol_green', 'bromocresol green', 'C21H14Br4O5S', 'Bromocresol Green', 'indicator', 'aqueous', 698.01, 1.5, '#0d9488', 0.58, 'aqueous', []],
  ['phenol_red', 'phenol red', 'C19H14O5S', 'Phenol Red', 'indicator', 'aqueous', 354.38, 1.4, '#e11d48', 0.58, 'aqueous', ['irritant']],
  ['thymol_blue', 'thymol blue', 'C27H30O5S', 'Thymol Blue', 'indicator', 'aqueous', 466.59, 1.2, '#f59e0b', 0.58, 'aqueous', []],
  ['litmus', 'litmus', 'C7H7NO4', 'Litmus Indicator', 'indicator', 'aqueous', 169.13, 1.2, '#6366f1', 0.58, 'aqueous', []],
  ['universal_indicator', 'universal indicator', 'C20H14O4', 'Universal pH Indicator', 'indicator', 'aqueous', 318.32, 0.99, '#22c55e', 0.55, 'aqueous', ['flammable']],
  ['luminol', 'luminol', 'C8H7N3O2', 'Luminol', 'fluorophore', 'aqueous', 177.16, 1.4, '#60a5fa', 0.3, 'aqueous', ['irritant']],
  ['fluorescein', 'fluorescein', 'C20H12O5', 'Fluorescein', 'fluorophore', 'aqueous', 332.31, 1.6, '#84cc16', 0.62, 'aqueous', []],
  ['rhodamine_b', 'rhodamine b', 'C28H31ClN2O3', 'Rhodamine B', 'fluorophore', 'aqueous', 479.02, 1.3, '#f43f5e', 0.68, 'aqueous', ['corrosive', 'irritant']],
  ['methylene_blue', 'methylene blue', 'C16H18ClN3S', 'Methylene Blue', 'indicator', 'aqueous', 319.85, 1.0, '#1d4ed8', 0.72, 'aqueous', ['irritant']],
  ['crystal_violet', 'crystal violet', 'C25H30ClN3', 'Crystal Violet', 'indicator', 'aqueous', 407.98, 1.19, '#7c3aed', 0.78, 'aqueous', ['corrosive', 'health_hazard', 'environmental']],
  ['congo_red', 'congo red', 'C32H22N6Na2O6S2', 'Congo Red', 'indicator', 'aqueous', 696.66, 1.0, '#dc2626', 0.72, 'aqueous', ['health_hazard']],
  ['indigo_carmine', 'indigo carmine', 'C16H8N2Na2O8S2', 'Indigo Carmine', 'indicator', 'aqueous', 466.35, 1.0, '#3730a3', 0.72, 'aqueous', []],
  ['erichrome_black_t', 'eriochrome black T', 'C20H12N3NaO7S', 'Eriochrome Black T', 'indicator', 'aqueous', 461.38, 1.0, '#6d28d9', 0.72, 'aqueous', ['irritant', 'environmental']],
  ['sybr_safe', 'ethidium bromide', 'C21H20BrN3', 'DNA Intercalating Dye', 'fluorophore', 'aqueous', 394.31, 1.0, '#f59e0b', 0.55, 'aqueous', ['health_hazard']],

  // Organics & Functional Groups
  ['urea', 'urea', 'CH4N2O', 'Urea', 'organic', 'solid', 60.056, 1.32, '#ffffff', 0.9, 'aqueous', []],
  ['aspirin', 'aspirin', 'C9H8O4', 'Acetylsalicylic Acid', 'organic', 'solid', 180.158, 1.4, '#ffffff', 0.92, 'nonpolar', ['irritant']],
  ['caffeine', 'caffeine', 'C8H10N4O2', 'Caffeine', 'organic', 'solid', 194.19, 1.23, '#ffffff', 0.92, 'aqueous', ['irritant']],
  ['paracetamol', 'acetaminophen', 'C8H9NO2', 'Acetaminophen', 'organic', 'solid', 151.163, 1.263, '#ffffff', 0.92, 'aqueous', ['irritant']],
  ['ibuprofen', 'ibuprofen', 'C13H18O2', 'Ibuprofen', 'organic', 'solid', 206.285, 1.03, '#ffffff', 0.92, 'nonpolar', ['irritant']],
  ['benzaldehyde', 'benzaldehyde', 'C7H6O', 'Benzaldehyde', 'organic', 'liquid', 106.12, 1.044, '#fefce8', 0.28, 'nonpolar', ['irritant']],
  ['acetaldehyde', 'acetaldehyde', 'C2H4O', 'Acetaldehyde', 'organic', 'liquid', 44.053, 0.784, '#f8fafc', 0.22, 'aqueous', ['flammable', 'health_hazard', 'irritant']],
  ['formaldehyde', 'formaldehyde', 'CH2O', 'Formaldehyde', 'organic', 'aqueous', 30.026, 0.815, '#f1f5f9', 0.24, 'aqueous', ['toxic', 'corrosive', 'health_hazard']],
  ['phenol', 'phenol', 'C6H6O', 'Phenol', 'organic', 'solid', 94.113, 1.07, '#fdf2f8', 0.88, 'aqueous', ['toxic', 'corrosive', 'health_hazard']],
  ['aniline', 'aniline', 'C6H7N', 'Aniline', 'organic', 'liquid', 93.129, 1.022, '#fef3c7', 0.35, 'nonpolar', ['toxic', 'corrosive', 'health_hazard', 'environmental']],
  ['ethylene_glycol', 'ethylene glycol', 'C2H6O2', 'Ethylene Glycol', 'organic', 'liquid', 62.068, 1.113, '#e0f2fe', 0.24, 'aqueous', ['health_hazard', 'irritant']],
  ['propylene_glycol', 'propylene glycol', 'C3H8O2', 'Propylene Glycol', 'organic', 'liquid', 76.095, 1.036, '#f0f9ff', 0.24, 'aqueous', []],
  ['oleic_acid', 'oleic acid', 'C18H34O2', 'Oleic Acid', 'organic', 'liquid', 282.46, 0.895, '#fef08a', 0.42, 'nonpolar', []],
  ['palmitic_acid', 'palmitic acid', 'C16H32O2', 'Palmitic Acid', 'organic', 'solid', 256.424, 0.852, '#fefce8', 0.9, 'nonpolar', []],
  ['acetic_anhydride', 'acetic anhydride', 'C4H6O3', 'Acetic Anhydride', 'organic', 'liquid', 102.089, 1.08, '#f6f8fb', 0.24, 'nonpolar', ['flammable', 'corrosive']],
  ['benzoyl_peroxide', 'benzoyl peroxide', 'C14H10O4', 'Benzoyl Peroxide', 'oxidizer', 'solid', 242.23, 1.334, '#ffffff', 0.92, 'nonpolar', ['explosive', 'oxidizer', 'irritant']],
  ['naphthalene', 'naphthalene', 'C10H8', 'Naphthalene', 'organic', 'solid', 128.174, 1.14, '#f8fafc', 0.92, 'nonpolar', ['flammable', 'health_hazard', 'environmental']],
  ['camphor', 'camphor', 'C10H16O', 'Camphor', 'organic', 'solid', 152.23, 0.992, '#f8fafc', 0.9, 'nonpolar', ['flammable', 'irritant']],
  ['menthol', 'menthol', 'C10H20O', 'Menthol', 'organic', 'solid', 156.269, 0.89, '#f8fafc', 0.9, 'nonpolar', ['irritant']],
  ['vanillin', 'vanillin', 'C8H8O3', 'Vanillin', 'organic', 'solid', 152.149, 1.056, '#fef9c3', 0.92, 'nonpolar', ['irritant']],
  ['limonene', 'limonene', 'C10H16', 'D-Limonene', 'organic', 'liquid', 136.238, 0.841, '#fef9c3', 0.26, 'nonpolar', ['flammable', 'irritant', 'environmental']],
  ['cinnamaldehyde', 'cinnamaldehyde', 'C9H8O', 'Cinnamaldehyde', 'organic', 'liquid', 132.162, 1.05, '#fef08a', 0.36, 'nonpolar', ['irritant']],
  ['isoamyl_acetate', 'isoamyl acetate', 'C7H14O2', 'Isoamyl Acetate (Banana Oil)', 'organic', 'liquid', 130.185, 0.876, '#fefce8', 0.25, 'nonpolar', ['flammable']],
  ['methyl_salicylate', 'methyl salicylate', 'C8H8O3', 'Methyl Salicylate (Wintergreen)', 'organic', 'liquid', 152.149, 1.174, '#fefce8', 0.26, 'nonpolar', ['irritant']],
  ['ethyl_butyrate', 'ethyl butyrate', 'C6H12O2', 'Ethyl Butyrate', 'organic', 'liquid', 116.16, 0.879, '#fefce8', 0.24, 'nonpolar', ['flammable', 'irritant']],
  ['cyclohexanol', 'cyclohexanol', 'C6H12O', 'Cyclohexanol', 'organic', 'liquid', 100.16, 0.962, '#f8fafc', 0.26, 'nonpolar', ['irritant']],
  ['cyclohexanone', 'cyclohexanone', 'C6H10O', 'Cyclohexanone', 'organic', 'liquid', 98.145, 0.948, '#f8fafc', 0.25, 'nonpolar', ['flammable', 'irritant']],
  ['styrene', 'styrene', 'C8H8', 'Styrene', 'organic', 'liquid', 104.15, 0.909, '#f8fafc', 0.25, 'nonpolar', ['flammable', 'health_hazard', 'irritant']],
  ['acrylic_acid', 'acrylic acid', 'C3H4O2', 'Acrylic Acid', 'organic', 'liquid', 72.063, 1.051, '#f8fafc', 0.24, 'aqueous', ['flammable', 'corrosive', 'environmental']],
  ['acrylamide', 'acrylamide', 'C3H5NO', 'Acrylamide', 'organic', 'solid', 71.078, 1.13, '#ffffff', 0.9, 'aqueous', ['toxic', 'health_hazard']],
  ['agarose', 'agarose', 'C24H38O19', 'Agarose', 'biochem', 'solid', 630.55, 1.2, '#f8fafc', 0.9, 'aqueous', []],
  ['soap_sds', 'sodium dodecyl sulfate', 'C12H25NaO4S', 'Dish Soap / SDS Surfactant', 'organic', 'liquid', 288.38, 1.01, '#e0f2fe', 0.34, 'aqueous', ['irritant']],

  // Biochemistry, Sugars, Amino Acids & Enzymes
  ['glucose', 'glucose', 'C6H12O6', 'D-Glucose', 'biochem', 'solid', 180.156, 1.54, '#ffffff', 0.9, 'aqueous', []],
  ['fructose', 'fructose', 'C6H12O6', 'D-Fructose', 'biochem', 'solid', 180.156, 1.694, '#ffffff', 0.9, 'aqueous', []],
  ['sucrose', 'sucrose', 'C12H22O11', 'Sucrose', 'biochem', 'solid', 342.297, 1.587, '#ffffff', 0.9, 'aqueous', []],
  ['lactose', 'lactose', 'C12H22O11', 'Lactose', 'biochem', 'solid', 342.297, 1.525, '#ffffff', 0.9, 'aqueous', []],
  ['maltose', 'maltose', 'C12H22O11', 'Maltose', 'biochem', 'solid', 342.297, 1.54, '#ffffff', 0.9, 'aqueous', []],
  ['starch', 'starch', '(C6H10O5)n', 'Soluble Starch', 'biochem', 'aqueous', 342.3, 1.5, '#f8fafc', 0.38, 'aqueous', []],
  ['glycine', 'glycine', 'C2H5NO2', 'Glycine', 'biochem', 'solid', 75.067, 1.161, '#ffffff', 0.9, 'aqueous', []],
  ['alanine', 'alanine', 'C3H7NO2', 'L-Alanine', 'biochem', 'solid', 89.094, 1.432, '#ffffff', 0.9, 'aqueous', []],
  ['cysteine', 'cysteine', 'C3H7NO2S', 'L-Cysteine', 'biochem', 'solid', 121.158, 1.32, '#ffffff', 0.9, 'aqueous', []],
  ['glutamic_acid', 'glutamic acid', 'C5H9NO4', 'L-Glutamic Acid', 'biochem', 'solid', 147.13, 1.538, '#ffffff', 0.9, 'aqueous', []],
  ['lysine', 'lysine', 'C6H14N2O2', 'L-Lysine', 'biochem', 'solid', 146.19, 1.1, '#ffffff', 0.9, 'aqueous', []],
  ['tryptophan', 'tryptophan', 'C11H12N2O2', 'L-Tryptophan', 'biochem', 'solid', 204.228, 1.34, '#fffdf5', 0.9, 'aqueous', []],
  ['atp', 'adenosine triphosphate', 'C10H16N5O13P3', 'ATP', 'biochem', 'solid', 507.18, 1.04, '#ffffff', 0.9, 'aqueous', []],
  ['adp', 'adenosine diphosphate', 'C10H15N5O10P2', 'ADP', 'biochem', 'solid', 427.2, 1.0, '#ffffff', 0.9, 'aqueous', []],
  ['nadh', 'nicotinamide adenine dinucleotide', 'C21H29N7O14P2', 'NADH', 'biochem', 'solid', 665.44, 1.0, '#fef9c3', 0.88, 'aqueous', []],
  ['cholesterol', 'cholesterol', 'C27H46O', 'Cholesterol', 'biochem', 'solid', 386.65, 1.052, '#fffdf5', 0.9, 'nonpolar', []],
  ['chlorophyll_a', 'chlorophyll a', 'C55H72MgN4O5', 'Chlorophyll a', 'biochem', 'solid', 893.51, 1.08, '#15803d', 0.88, 'nonpolar', []],
  ['beta_carotene', 'beta-carotene', 'C40H56', 'Beta-Carotene', 'biochem', 'solid', 536.87, 0.94, '#f97316', 0.9, 'nonpolar', []],
  ['heme_b', 'hemin', 'C34H32ClFeN4O4', 'Hemin (Catalyst)', 'catalyst', 'solid', 651.94, 1.0, '#7f1d1d', 0.92, 'aqueous', []],
  ['sudan_iii', 'sudan III', 'C22H16N4O', 'Sudan III Lipid Stain', 'indicator', 'aqueous', 352.39, 1.1, '#ef4444', 0.72, 'nonpolar', ['irritant']],
  ['protein', 'albumin', 'C2932H4614N780O898S39', 'Albumin Protein', 'biochem', 'aqueous', 66463, 1.02, '#fef9c3', 0.36, 'aqueous', []],
  ['lipid', 'triolein', 'C57H104O6', 'Lipid (Triglyceride Oil)', 'biochem', 'liquid', 885.43, 0.91, '#fde047', 0.45, 'nonpolar', []],
  ['catalase', 'catalase', 'C100H150N25O30', 'Catalase Enzyme', 'enzyme', 'aqueous', 60000, 1.03, '#fef3c7', 0.35, 'aqueous', []],
  ['amylase', 'amylase', 'C100H150N25O30', 'α-Amylase Enzyme', 'enzyme', 'aqueous', 51000, 1.02, '#f5f3ff', 0.32, 'aqueous', []],
  ['lactase', 'lactase', 'C100H150N25O30', 'Lactase (β-Galactosidase)', 'enzyme', 'aqueous', 116000, 1.02, '#ecfeff', 0.32, 'aqueous', []],
  ['benedicts_reagent', 'copper(II) sulfate', 'CuSO4', "Benedict's Reagent", 'indicator', 'aqueous', 159.609, 1.05, '#0284c7', 0.62, 'aqueous', ['irritant']],
  ['biuret_reagent', 'copper(II) sulfate', 'CuSO4', 'Biuret Reagent', 'indicator', 'aqueous', 159.609, 1.08, '#2563eb', 0.56, 'aqueous', ['corrosive']],
  ['lugols_iodine', 'iodine', 'I2·KI', "Lugol's Iodine Solution", 'indicator', 'aqueous', 253.81, 1.04, '#92400e', 0.72, 'aqueous', ['irritant']],
  ['dna_ladder', 'deoxyribonucleic acid', 'DNA', '1 kb DNA Ladder', 'biochem', 'aqueous', 650, 1.01, '#c4b5fd', 0.35, 'aqueous', []],
  ['tae_buffer', 'tris acetate edta', 'C4H11NO3', '1× TAE Electrophoresis Buffer', 'solvent', 'aqueous', 121.14, 1.0, '#eff6ff', 0.2, 'aqueous', []],
  ['penicillin', 'penicillin g', 'C16H18N2O4S', 'Penicillin G', 'biochem', 'solid', 334.39, 1.41, '#ffffff', 0.9, 'aqueous', ['health_hazard']],
  ['nicotine', 'nicotine', 'C10H14N2', 'Nicotine', 'biochem', 'liquid', 162.23, 1.01, '#fef9c3', 0.3, 'aqueous', ['toxic', 'environmental']],
  ['quercetin', 'quercetin', 'C15H10O7', 'Quercetin', 'biochem', 'solid', 302.236, 1.799, '#eab308', 0.88, 'nonpolar', ['irritant']],
  ['resveratrol', 'resveratrol', 'C14H12O3', 'Resveratrol', 'biochem', 'solid', 228.247, 1.359, '#fffbeb', 0.88, 'nonpolar', []],
  ['creatine', 'creatine', 'C4H9N3O2', 'Creatine', 'biochem', 'solid', 131.13, 1.33, '#ffffff', 0.9, 'aqueous', []],
  ['taurine', 'taurine', 'C2H7NO3S', 'Taurine', 'biochem', 'solid', 125.15, 1.734, '#ffffff', 0.9, 'aqueous', []],
].map((row): SeedSpec => {
  const [id, query, formula, name, category, phase, molarMass, density, colorHex, opacity, miscibilityGroup, ghsHazards] = row as [
    string,
    string,
    string,
    string,
    ReagentCategory,
    Phase,
    number,
    number,
    string,
    number,
    Reagent['miscibilityGroup'],
    GHSHazard[],
  ];
  return {
    id,
    query,
    formula,
    name,
    category,
    phase,
    molarMass,
    density,
    colorHex,
    opacity,
    miscibilityGroup,
    ghsHazards,
  };
});

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    dryRun: false,
    offline: false,
    limit: Infinity,
    delayMs: 220,
    targetFile: DEFAULT_TARGET,
    verbose: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--offline') opts.offline = true;
    else if (arg === '--verbose' || arg === '-v') opts.verbose = true;
    else if (arg === '--limit' && argv[i + 1]) opts.limit = Number(argv[++i]) || Infinity;
    else if (arg === '--delay-ms' && argv[i + 1]) opts.delayMs = Math.max(0, Number(argv[++i]) || 220);
    else if (arg === '--target' && argv[i + 1]) opts.targetFile = path.resolve(argv[++i]!);
  }
  return opts;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchPubChemProperty(query: string, attempt = 0): Promise<PubChemProperty | null> {
  const url = `${PUBCHEM_BASE}/${encodeURIComponent(query)}/property/MolecularFormula,MolecularWeight,IsomericSMILES,CanonicalSMILES,IUPACName/JSON`;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'ChemVerse-3D-Seeder/1.0' },
      signal: AbortSignal.timeout(10000),
    });

    if (res.status === 429 || res.status === 503) {
      if (attempt >= 4) return null;
      const retryAfter = Number(res.headers.get('retry-after')) || 0;
      const backoffMs = Math.max(retryAfter * 1000, 600 * 2 ** attempt);
      console.warn(`  [rate-limit ${res.status}] waiting ${backoffMs}ms for "${query}"...`);
      await sleep(backoffMs);
      return fetchPubChemProperty(query, attempt + 1);
    }

    if (!res.ok) return null;
    const json = (await res.json()) as {
      PropertyTable?: { Properties?: PubChemProperty[] };
    };
    return json.PropertyTable?.Properties?.[0] ?? null;
  } catch (err) {
    if (attempt < 2) {
      await sleep(500 * (attempt + 1));
      return fetchPubChemProperty(query, attempt + 1);
    }
    if (err instanceof Error) {
      console.warn(`  [fetch-skip] "${query}": ${err.message}`);
    }
    return null;
  }
}

function buildDefaultReagent(spec: SeedSpec): Reagent {
  return {
    id: spec.id,
    formula: spec.formula,
    name: spec.name,
    smiles: spec.smiles,
    category: spec.category,
    molarMass: spec.molarMass,
    density: spec.density,
    phase: spec.phase,
    colorHex: spec.colorHex,
    opacity: spec.opacity,
    deltaHf: 0,
    deltaGf: 0,
    entropyS: spec.phase === 'gas' ? 200 : spec.phase === 'liquid' ? 120 : 80,
    heatCapacityCp: spec.phase === 'liquid' ? 75 : spec.phase === 'gas' ? 32 : 45,
    miscibilityGroup: spec.miscibilityGroup,
    ghsHazards: spec.ghsHazards,
  };
}

async function readExistingReagents(targetFile: string): Promise<Reagent[]> {
  try {
    const raw = await fs.readFile(targetFile, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed as Reagent[];
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { reagents?: unknown }).reagents)) {
      return (parsed as { reagents: Reagent[] }).reagents;
    }
    return [];
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const existing = await readExistingReagents(opts.targetFile);
  const byId = new Map<string, Reagent>();
  for (const r of existing) {
    byId.set(r.id, r);
  }

  console.log(
    `[seed-reagents] Loaded ${existing.length} existing reagents from ${opts.targetFile}. Seed bank: ${SEED_SPECS.length} compounds.`
  );
  console.log(
    `[seed-reagents] Mode: dryRun=${opts.dryRun} offline=${opts.offline} limit=${Number.isFinite(opts.limit) ? opts.limit : 'all'} delayMs=${opts.delayMs}`
  );

  let added = 0;
  let enriched = 0;
  let queried = 0;

  for (const spec of SEED_SPECS) {
    const current = byId.get(spec.id);
    const record: Reagent = current ? { ...current } : buildDefaultReagent(spec);
    const needsFetch = !opts.offline && !opts.dryRun && (!record.pubchemCid || !record.smiles);

    if (needsFetch && queried < opts.limit) {
      queried++;
      const prop = await fetchPubChemProperty(spec.query);
      if (prop) {
        record.pubchemCid = prop.CID;
        record.smiles = record.smiles || prop.IsomericSMILES || prop.CanonicalSMILES || prop.SMILES;
        const mw = Number(prop.MolecularWeight);
        if (Number.isFinite(mw) && mw > 0 && !current) {
          record.molarMass = Math.round(mw * 1000) / 1000;
        }
        if (prop.MolecularFormula && !current) {
          record.formula = prop.MolecularFormula;
        }
        enriched++;
        if (opts.verbose) {
          console.log(`  [ok] ${spec.id} -> CID ${prop.CID}, MW ${record.molarMass}`);
        }
      }
      if (opts.delayMs > 0) await sleep(opts.delayMs);
    }

    if (!current) {
      added++;
      byId.set(spec.id, record);
    } else if (record.pubchemCid !== current.pubchemCid || record.smiles !== current.smiles) {
      byId.set(spec.id, record);
    }
  }

  const merged = Array.from(byId.values());
  console.log(
    `[seed-reagents] Summary: total=${merged.length} (existing=${existing.length}, added=${added}, pubchemEnriched=${enriched}, queried=${queried})`
  );

  if (opts.dryRun) {
    console.log('[seed-reagents] Dry run complete — no files written.');
    return;
  }

  await fs.mkdir(path.dirname(opts.targetFile), { recursive: true });
  await fs.writeFile(opts.targetFile, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  console.log(`[seed-reagents] Wrote ${merged.length} reagents to ${opts.targetFile}`);
}

main().catch((err) => {
  console.error('[seed-reagents] Fatal error:', err);
  process.exit(1);
});
