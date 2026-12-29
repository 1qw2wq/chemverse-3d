import { useEffect, useMemo, useRef, useState } from 'react';
import { Atom, Grid, Search, X } from 'lucide-react';
import * as THREE from 'three';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useLabStore } from '@/store/labStore';
import { cn } from '@/lib/utils';

interface ElementInfo {
  z: number;
  sym: string;
  name: string;
  mass: number;
  cat: string;
  row: number;
  col: number;
}

const CAT_COLORS: Record<string, string> = {
  alkali: 'bg-rose-500/25 border-rose-400/50 text-rose-100',
  alkaline: 'bg-amber-500/25 border-amber-400/50 text-amber-100',
  transition: 'bg-sky-500/20 border-sky-400/40 text-sky-100',
  post: 'bg-teal-500/20 border-teal-400/40 text-teal-100',
  metalloid: 'bg-emerald-500/25 border-emerald-400/50 text-emerald-100',
  nonmetal: 'bg-indigo-500/25 border-indigo-400/50 text-indigo-100',
  halogen: 'bg-violet-500/25 border-violet-400/50 text-violet-100',
  noble: 'bg-fuchsia-500/25 border-fuchsia-400/50 text-fuchsia-100',
  lanth: 'bg-pink-500/20 border-pink-400/40 text-pink-100',
  actin: 'bg-orange-500/20 border-orange-400/40 text-orange-100',
};

// Complete 118-element periodic table dataset
const PERIODIC_ELEMENTS: ElementInfo[] = [
  { z: 1, sym: 'H', name: 'Hydrogen', mass: 1.008, cat: 'nonmetal', row: 1, col: 1 },
  { z: 2, sym: 'He', name: 'Helium', mass: 4.0026, cat: 'noble', row: 1, col: 18 },
  { z: 3, sym: 'Li', name: 'Lithium', mass: 6.94, cat: 'alkali', row: 2, col: 1 },
  { z: 4, sym: 'Be', name: 'Beryllium', mass: 9.0122, cat: 'alkaline', row: 2, col: 2 },
  { z: 5, sym: 'B', name: 'Boron', mass: 10.81, cat: 'metalloid', row: 2, col: 13 },
  { z: 6, sym: 'C', name: 'Carbon', mass: 12.011, cat: 'nonmetal', row: 2, col: 14 },
  { z: 7, sym: 'N', name: 'Nitrogen', mass: 14.007, cat: 'nonmetal', row: 2, col: 15 },
  { z: 8, sym: 'O', name: 'Oxygen', mass: 15.999, cat: 'nonmetal', row: 2, col: 16 },
  { z: 9, sym: 'F', name: 'Fluorine', mass: 18.998, cat: 'halogen', row: 2, col: 17 },
  { z: 10, sym: 'Ne', name: 'Neon', mass: 20.18, cat: 'noble', row: 2, col: 18 },
  { z: 11, sym: 'Na', name: 'Sodium', mass: 22.99, cat: 'alkali', row: 3, col: 1 },
  { z: 12, sym: 'Mg', name: 'Magnesium', mass: 24.305, cat: 'alkaline', row: 3, col: 2 },
  { z: 13, sym: 'Al', name: 'Aluminium', mass: 26.982, cat: 'post', row: 3, col: 13 },
  { z: 14, sym: 'Si', name: 'Silicon', mass: 28.085, cat: 'metalloid', row: 3, col: 14 },
  { z: 15, sym: 'P', name: 'Phosphorus', mass: 30.974, cat: 'nonmetal', row: 3, col: 15 },
  { z: 16, sym: 'S', name: 'Sulfur', mass: 32.06, cat: 'nonmetal', row: 3, col: 16 },
  { z: 17, sym: 'Cl', name: 'Chlorine', mass: 35.45, cat: 'halogen', row: 3, col: 17 },
  { z: 18, sym: 'Ar', name: 'Argon', mass: 39.948, cat: 'noble', row: 3, col: 18 },
  { z: 19, sym: 'K', name: 'Potassium', mass: 39.098, cat: 'alkali', row: 4, col: 1 },
  { z: 20, sym: 'Ca', name: 'Calcium', mass: 40.078, cat: 'alkaline', row: 4, col: 2 },
  { z: 21, sym: 'Sc', name: 'Scandium', mass: 44.956, cat: 'transition', row: 4, col: 3 },
  { z: 22, sym: 'Ti', name: 'Titanium', mass: 47.867, cat: 'transition', row: 4, col: 4 },
  { z: 23, sym: 'V', name: 'Vanadium', mass: 50.942, cat: 'transition', row: 4, col: 5 },
  { z: 24, sym: 'Cr', name: 'Chromium', mass: 51.996, cat: 'transition', row: 4, col: 6 },
  { z: 25, sym: 'Mn', name: 'Manganese', mass: 54.938, cat: 'transition', row: 4, col: 7 },
  { z: 26, sym: 'Fe', name: 'Iron', mass: 55.845, cat: 'transition', row: 4, col: 8 },
  { z: 27, sym: 'Co', name: 'Cobalt', mass: 58.933, cat: 'transition', row: 4, col: 9 },
  { z: 28, sym: 'Ni', name: 'Nickel', mass: 58.693, cat: 'transition', row: 4, col: 10 },
  { z: 29, sym: 'Cu', name: 'Copper', mass: 63.546, cat: 'transition', row: 4, col: 11 },
  { z: 30, sym: 'Zn', name: 'Zinc', mass: 65.38, cat: 'transition', row: 4, col: 12 },
  { z: 31, sym: 'Ga', name: 'Gallium', mass: 69.723, cat: 'post', row: 4, col: 13 },
  { z: 32, sym: 'Ge', name: 'Germanium', mass: 72.63, cat: 'metalloid', row: 4, col: 14 },
  { z: 33, sym: 'As', name: 'Arsenic', mass: 74.922, cat: 'metalloid', row: 4, col: 15 },
  { z: 34, sym: 'Se', name: 'Selenium', mass: 78.971, cat: 'nonmetal', row: 4, col: 16 },
  { z: 35, sym: 'Br', name: 'Bromine', mass: 79.904, cat: 'halogen', row: 4, col: 17 },
  { z: 36, sym: 'Kr', name: 'Krypton', mass: 83.798, cat: 'noble', row: 4, col: 18 },
  { z: 37, sym: 'Rb', name: 'Rubidium', mass: 85.468, cat: 'alkali', row: 5, col: 1 },
  { z: 38, sym: 'Sr', name: 'Strontium', mass: 87.62, cat: 'alkaline', row: 5, col: 2 },
  { z: 39, sym: 'Y', name: 'Yttrium', mass: 88.906, cat: 'transition', row: 5, col: 3 },
  { z: 40, sym: 'Zr', name: 'Zirconium', mass: 91.224, cat: 'transition', row: 5, col: 4 },
  { z: 41, sym: 'Nb', name: 'Niobium', mass: 92.906, cat: 'transition', row: 5, col: 5 },
  { z: 42, sym: 'Mo', name: 'Molybdenum', mass: 95.95, cat: 'transition', row: 5, col: 6 },
  { z: 43, sym: 'Tc', name: 'Technetium', mass: 98, cat: 'transition', row: 5, col: 7 },
  { z: 44, sym: 'Ru', name: 'Ruthenium', mass: 101.07, cat: 'transition', row: 5, col: 8 },
  { z: 45, sym: 'Rh', name: 'Rhodium', mass: 102.91, cat: 'transition', row: 5, col: 9 },
  { z: 46, sym: 'Pd', name: 'Palladium', mass: 106.42, cat: 'transition', row: 5, col: 10 },
  { z: 47, sym: 'Ag', name: 'Silver', mass: 107.87, cat: 'transition', row: 5, col: 11 },
  { z: 48, sym: 'Cd', name: 'Cadmium', mass: 112.41, cat: 'transition', row: 5, col: 12 },
  { z: 49, sym: 'In', name: 'Indium', mass: 114.82, cat: 'post', row: 5, col: 13 },
  { z: 50, sym: 'Sn', name: 'Tin', mass: 118.71, cat: 'post', row: 5, col: 14 },
  { z: 51, sym: 'Sb', name: 'Antimony', mass: 121.76, cat: 'metalloid', row: 5, col: 15 },
  { z: 52, sym: 'Te', name: 'Tellurium', mass: 127.6, cat: 'metalloid', row: 5, col: 16 },
  { z: 53, sym: 'I', name: 'Iodine', mass: 126.9, cat: 'halogen', row: 5, col: 17 },
  { z: 54, sym: 'Xe', name: 'Xenon', mass: 131.29, cat: 'noble', row: 5, col: 18 },
  { z: 55, sym: 'Cs', name: 'Cesium', mass: 132.91, cat: 'alkali', row: 6, col: 1 },
  { z: 56, sym: 'Ba', name: 'Barium', mass: 137.33, cat: 'alkaline', row: 6, col: 2 },
  { z: 57, sym: 'La', name: 'Lanthanum', mass: 138.91, cat: 'lanth', row: 9, col: 3 },
  { z: 58, sym: 'Ce', name: 'Cerium', mass: 140.12, cat: 'lanth', row: 9, col: 4 },
  { z: 59, sym: 'Pr', name: 'Praseodymium', mass: 140.91, cat: 'lanth', row: 9, col: 5 },
  { z: 60, sym: 'Nd', name: 'Neodymium', mass: 144.24, cat: 'lanth', row: 9, col: 6 },
  { z: 61, sym: 'Pm', name: 'Promethium', mass: 145, cat: 'lanth', row: 9, col: 7 },
  { z: 62, sym: 'Sm', name: 'Samarium', mass: 150.36, cat: 'lanth', row: 9, col: 8 },
  { z: 63, sym: 'Eu', name: 'Europium', mass: 151.96, cat: 'lanth', row: 9, col: 9 },
  { z: 64, sym: 'Gd', name: 'Gadolinium', mass: 157.25, cat: 'lanth', row: 9, col: 10 },
  { z: 65, sym: 'Tb', name: 'Terbium', mass: 158.93, cat: 'lanth', row: 9, col: 11 },
  { z: 66, sym: 'Dy', name: 'Dysprosium', mass: 162.5, cat: 'lanth', row: 9, col: 12 },
  { z: 67, sym: 'Ho', name: 'Holmium', mass: 164.93, cat: 'lanth', row: 9, col: 13 },
  { z: 68, sym: 'Er', name: 'Erbium', mass: 167.26, cat: 'lanth', row: 9, col: 14 },
  { z: 69, sym: 'Tm', name: 'Thulium', mass: 168.93, cat: 'lanth', row: 9, col: 15 },
  { z: 70, sym: 'Yb', name: 'Ytterbium', mass: 173.05, cat: 'lanth', row: 9, col: 16 },
  { z: 71, sym: 'Lu', name: 'Lutetium', mass: 174.97, cat: 'lanth', row: 9, col: 17 },
  { z: 72, sym: 'Hf', name: 'Hafnium', mass: 178.49, cat: 'transition', row: 6, col: 4 },
  { z: 73, sym: 'Ta', name: 'Tantalum', mass: 180.95, cat: 'transition', row: 6, col: 5 },
  { z: 74, sym: 'W', name: 'Tungsten', mass: 183.84, cat: 'transition', row: 6, col: 6 },
  { z: 75, sym: 'Re', name: 'Rhenium', mass: 186.21, cat: 'transition', row: 6, col: 7 },
  { z: 76, sym: 'Os', name: 'Osmium', mass: 190.23, cat: 'transition', row: 6, col: 8 },
  { z: 77, sym: 'Ir', name: 'Iridium', mass: 192.22, cat: 'transition', row: 6, col: 9 },
  { z: 78, sym: 'Pt', name: 'Platinum', mass: 195.08, cat: 'transition', row: 6, col: 10 },
  { z: 79, sym: 'Au', name: 'Gold', mass: 196.97, cat: 'transition', row: 6, col: 11 },
  { z: 80, sym: 'Hg', name: 'Mercury', mass: 200.59, cat: 'transition', row: 6, col: 12 },
  { z: 81, sym: 'Tl', name: 'Thallium', mass: 204.38, cat: 'post', row: 6, col: 13 },
  { z: 82, sym: 'Pb', name: 'Lead', mass: 207.2, cat: 'post', row: 6, col: 14 },
  { z: 83, sym: 'Bi', name: 'Bismuth', mass: 208.98, cat: 'post', row: 6, col: 15 },
  { z: 84, sym: 'Po', name: 'Polonium', mass: 209, cat: 'post', row: 6, col: 16 },
  { z: 85, sym: 'At', name: 'Astatine', mass: 210, cat: 'halogen', row: 6, col: 17 },
  { z: 86, sym: 'Rn', name: 'Radon', mass: 222, cat: 'noble', row: 6, col: 18 },
  { z: 87, sym: 'Fr', name: 'Francium', mass: 223, cat: 'alkali', row: 7, col: 1 },
  { z: 88, sym: 'Ra', name: 'Radium', mass: 226, cat: 'alkaline', row: 7, col: 2 },
  { z: 89, sym: 'Ac', name: 'Actinium', mass: 227, cat: 'actin', row: 10, col: 3 },
  { z: 90, sym: 'Th', name: 'Thorium', mass: 232.04, cat: 'actin', row: 10, col: 4 },
  { z: 91, sym: 'Pa', name: 'Protactinium', mass: 231.04, cat: 'actin', row: 10, col: 5 },
  { z: 92, sym: 'U', name: 'Uranium', mass: 238.03, cat: 'actin', row: 10, col: 6 },
  { z: 93, sym: 'Np', name: 'Neptunium', mass: 237, cat: 'actin', row: 10, col: 7 },
  { z: 94, sym: 'Pu', name: 'Plutonium', mass: 244, cat: 'actin', row: 10, col: 8 },
  { z: 95, sym: 'Am', name: 'Americium', mass: 243, cat: 'actin', row: 10, col: 9 },
  { z: 96, sym: 'Cm', name: 'Curium', mass: 247, cat: 'actin', row: 10, col: 10 },
  { z: 97, sym: 'Bk', name: 'Berkelium', mass: 247, cat: 'actin', row: 10, col: 11 },
  { z: 98, sym: 'Cf', name: 'Californium', mass: 251, cat: 'actin', row: 10, col: 12 },
  { z: 99, sym: 'Es', name: 'Einsteinium', mass: 252, cat: 'actin', row: 10, col: 13 },
  { z: 100, sym: 'Fm', name: 'Fermium', mass: 257, cat: 'actin', row: 10, col: 14 },
  { z: 101, sym: 'Md', name: 'Mendelevium', mass: 258, cat: 'actin', row: 10, col: 15 },
  { z: 102, sym: 'No', name: 'Nobelium', mass: 259, cat: 'actin', row: 10, col: 16 },
  { z: 103, sym: 'Lr', name: 'Lawrencium', mass: 266, cat: 'actin', row: 10, col: 17 },
  { z: 104, sym: 'Rf', name: 'Rutherfordium', mass: 267, cat: 'transition', row: 7, col: 4 },
  { z: 105, sym: 'Db', name: 'Dubnium', mass: 268, cat: 'transition', row: 7, col: 5 },
  { z: 106, sym: 'Sg', name: 'Seaborgium', mass: 269, cat: 'transition', row: 7, col: 6 },
  { z: 107, sym: 'Bh', name: 'Bohrium', mass: 270, cat: 'transition', row: 7, col: 7 },
  { z: 108, sym: 'Hs', name: 'Hassium', mass: 277, cat: 'transition', row: 7, col: 8 },
  { z: 109, sym: 'Mt', name: 'Meitnerium', mass: 278, cat: 'transition', row: 7, col: 9 },
  { z: 110, sym: 'Ds', name: 'Darmstadtium', mass: 281, cat: 'transition', row: 7, col: 10 },
  { z: 111, sym: 'Rg', name: 'Roentgenium', mass: 282, cat: 'transition', row: 7, col: 11 },
  { z: 112, sym: 'Cn', name: 'Copernicium', mass: 285, cat: 'transition', row: 7, col: 12 },
  { z: 113, sym: 'Nh', name: 'Nihonium', mass: 286, cat: 'post', row: 7, col: 13 },
  { z: 114, sym: 'Fl', name: 'Flerovium', mass: 289, cat: 'post', row: 7, col: 14 },
  { z: 115, sym: 'Mc', name: 'Moscovium', mass: 290, cat: 'post', row: 7, col: 15 },
  { z: 116, sym: 'Lv', name: 'Livermorium', mass: 293, cat: 'post', row: 7, col: 16 },
  { z: 117, sym: 'Ts', name: 'Tennessine', mass: 294, cat: 'halogen', row: 7, col: 17 },
  { z: 118, sym: 'Og', name: 'Oganesson', mass: 294, cat: 'noble', row: 7, col: 18 },
];

interface MolAtom {
  el: string;
  x: number;
  y: number;
  z: number;
}

interface MolBond {
  a: number;
  b: number;
  order: number;
}

interface MolData {
  atoms: MolAtom[];
  bonds: MolBond[];
  source: 'rdkit-wasm' | 'deterministic-fallback';
  formulaHint?: string;
}

const CPK_COLORS: Record<string, number> = {
  H: 0xf8fafc,
  C: 0x334155,
  N: 0x3b82f6,
  O: 0xef4444,
  S: 0xeab308,
  P: 0xf97316,
  Cl: 0x22c55e,
  Br: 0x991b1b,
  I: 0x7e22ce,
  F: 0x84cc16,
  Na: 0xa855f7,
  K: 0x9333ea,
  Cu: 0xc2410c,
  Zn: 0x64748b,
  Fe: 0xb45309,
  Pb: 0x475569,
  Mg: 0x16a34a,
};

const COVALENT_RADII: Record<string, number> = {
  H: 0.31,
  C: 0.48,
  N: 0.46,
  O: 0.44,
  S: 0.56,
  P: 0.55,
  Cl: 0.54,
  Br: 0.58,
  I: 0.62,
  F: 0.4,
};

const PRESET_MOLECULES = [
  { label: 'Water (H₂O)', smiles: 'O' },
  { label: 'Ethanol', smiles: 'CCO' },
  { label: 'Acetic Acid', smiles: 'CC(=O)O' },
  { label: 'Benzene', smiles: 'c1ccccc1' },
  { label: 'Luminol', smiles: 'Nc1cccc2c1C(=O)NNC2=O' },
  { label: 'Glucose', smiles: 'OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O' },
  { label: 'Ammonia (NH₃)', smiles: 'N' },
  { label: 'Hexane', smiles: 'CCCCCC' },
];

/**
 * Parses a MolBlock V2000 produced by RDKit WASM into atoms and bonds.
 */
function parseMolBlock(molBlock: string): MolData | null {
  const lines = molBlock.split(/\r?\n/);
  if (lines.length < 5) return null;
  const counts = lines[3];
  if (!counts) return null;
  const atomCount = parseInt(counts.slice(0, 3).trim(), 10);
  const bondCount = parseInt(counts.slice(3, 6).trim(), 10);
  if (!Number.isFinite(atomCount) || atomCount <= 0) return null;

  const atoms: MolAtom[] = [];
  for (let i = 0; i < atomCount; i++) {
    const line = lines[4 + i];
    if (!line) break;
    const x = parseFloat(line.slice(0, 10).trim()) || 0;
    const y = parseFloat(line.slice(10, 20).trim()) || 0;
    const z = parseFloat(line.slice(20, 30).trim()) || 0;
    const el = line.slice(31, 34).trim() || 'C';
    atoms.push({ el, x, y, z });
  }

  const bonds: MolBond[] = [];
  for (let i = 0; i < bondCount; i++) {
    const line = lines[4 + atomCount + i];
    if (!line) break;
    const a = parseInt(line.slice(0, 3).trim(), 10) - 1;
    const b = parseInt(line.slice(3, 6).trim(), 10) - 1;
    const order = parseInt(line.slice(6, 9).trim(), 10) || 1;
    if (a >= 0 && b >= 0 && a < atoms.length && b < atoms.length) {
      bonds.push({ a, b, order });
    }
  }

  return { atoms, bonds, source: 'rdkit-wasm' };
}

/**
 * Deterministic fallback SMILES parser generating plausible 3D coordinates
 * when @rdkit/rdkit WASM cannot initialize (e.g. offline/restricted test envs).
 */
function buildDeterministicFallback(smiles: string): MolData {
  const s = smiles.trim() || 'O';
  if (s === 'O') {
    return {
      source: 'deterministic-fallback',
      atoms: [
        { el: 'O', x: 0, y: 0.2, z: 0 },
        { el: 'H', x: -0.76, y: -0.38, z: 0 },
        { el: 'H', x: 0.76, y: -0.38, z: 0 },
      ],
      bonds: [
        { a: 0, b: 1, order: 1 },
        { a: 0, b: 2, order: 1 },
      ],
    };
  }
  if (s === 'c1ccccc1') {
    const atoms: MolAtom[] = [];
    const bonds: MolBond[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      atoms.push({ el: 'C', x: Math.cos(a) * 1.4, y: Math.sin(a) * 1.4, z: 0 });
      bonds.push({ a: i, b: (i + 1) % 6, order: i % 2 === 0 ? 2 : 1 });
    }
    return { atoms, bonds, source: 'deterministic-fallback' };
  }

  const atoms: MolAtom[] = [];
  const bonds: MolBond[] = [];
  const tokens = s.match(/Cl|Br|[BCNOPSFIbcnops]/g) ?? ['C', 'O'];
  const count = Math.min(tokens.length, 28);
  let lastIdx = -1;
  for (let i = 0; i < count; i++) {
    const raw = tokens[i] ?? 'C';
    const el = raw.length === 2 ? raw : raw.toUpperCase();
    const angle = i * 0.72;
    const x = (i - (count - 1) / 2) * 1.15;
    const y = Math.sin(angle) * 0.65;
    const z = Math.cos(angle * 0.8) * 0.45;
    atoms.push({ el, x, y, z });
    if (lastIdx >= 0) {
      bonds.push({ a: lastIdx, b: atoms.length - 1, order: 1 });
    }
    lastIdx = atoms.length - 1;
  }
  return { atoms, bonds, source: 'deterministic-fallback' };
}

function MoleculeViewport({
  mol,
  styleMode,
}: {
  mol: MolData;
  styleMode: 'ball_stick' | 'space_filling';
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const width = el.clientWidth || 520;
    const height = el.clientHeight || 340;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070c18);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 0, 7.5);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.65));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(5, 7, 6);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x22d3ee, 0.65);
    rim.position.set(-5, -4, -3);
    scene.add(rim);

    const group = new THREE.Group();
    scene.add(group);

    // Compute centroid to center molecule
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const a of mol.atoms) {
      cx += a.x;
      cy += a.y;
      cz += a.z;
    }
    const n = Math.max(1, mol.atoms.length);
    cx /= n;
    cy /= n;
    cz /= n;

    const pos = mol.atoms.map((a) => new THREE.Vector3(a.x - cx, a.y - cy, a.z - cz));
    let maxDist = 1.5;
    for (const p of pos) {
      maxDist = Math.max(maxDist, p.length() + 1.0);
    }
    camera.position.z = Math.max(4.5, maxDist * 2.15);

    const sphereGeo = new THREE.SphereGeometry(1, 24, 24);
    const cylGeo = new THREE.CylinderGeometry(0.11, 0.11, 1, 14);
    const disposables: Array<{ dispose: () => void }> = [sphereGeo, cylGeo];

    mol.atoms.forEach((a, idx) => {
      const color = CPK_COLORS[a.el] ?? 0x38bdf8;
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.25,
        metalness: 0.15,
      });
      disposables.push(mat);
      const mesh = new THREE.Mesh(sphereGeo, mat);
      const rBase = COVALENT_RADII[a.el] ?? 0.48;
      const r = styleMode === 'space_filling' ? rBase * 1.9 : rBase;
      mesh.scale.setScalar(r);
      const p = pos[idx];
      if (p) mesh.position.copy(p);
      group.add(mesh);
    });

    if (styleMode === 'ball_stick') {
      const bondMat = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        roughness: 0.38,
        metalness: 0.3,
      });
      disposables.push(bondMat);
      const up = new THREE.Vector3(0, 1, 0);

      for (const b of mol.bonds) {
        const pa = pos[b.a];
        const pb = pos[b.b];
        if (!pa || !pb) continue;
        const dir = new THREE.Vector3().subVectors(pb, pa);
        const len = dir.length();
        if (len < 1e-3) continue;
        const mid = new THREE.Vector3().addVectors(pa, pb).multiplyScalar(0.5);
        const quat = new THREE.Quaternion().setFromUnitVectors(up, dir.clone().normalize());

        const count = Math.min(3, Math.max(1, b.order));
        const perp = new THREE.Vector3(-dir.y, dir.x, 0.01).normalize().multiplyScalar(0.14);
        for (let k = 0; k < count; k++) {
          const offset = k - (count - 1) / 2;
          const mesh = new THREE.Mesh(cylGeo, bondMat);
          mesh.scale.set(count > 1 ? 0.65 : 1, len, count > 1 ? 0.65 : 1);
          mesh.position.copy(mid).addScaledVector(perp, offset);
          mesh.quaternion.copy(quat);
          group.add(mesh);
        }
      }
    }

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      group.rotation.y += 0.008;
      group.rotation.x = Math.sin(performance.now() * 0.0004) * 0.18;
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      for (const d of disposables) d.dispose();
      renderer.dispose();
    };
  }, [mol, styleMode]);

  return <div ref={containerRef} className="h-[340px] w-full overflow-hidden rounded-xl border border-slate-700/60" />;
}

export function MolecularModal() {
  const open = useLabStore((s) => s.molecularModalOpen);
  const setOpen = useLabStore((s) => s.setMolecularModalOpen);
  const storeSmiles = useLabStore((s) => s.molecularSmiles);
  const setStoreSmiles = useLabStore((s) => s.setMolecularSmiles);

  const [tab, setTab] = useState<'viewer' | 'periodic'>('viewer');
  const [styleMode, setStyleMode] = useState<'ball_stick' | 'space_filling'>('ball_stick');
  const [smilesInput, setSmilesInput] = useState(storeSmiles || 'CCO');
  const [molData, setMolData] = useState<MolData>(() => buildDeterministicFallback('CCO'));
  const [selectedEl, setSelectedEl] = useState<ElementInfo>(PERIODIC_ELEMENTS[5]!);
  const [elFilter, setElFilter] = useState('');

  useEffect(() => {
    if (storeSmiles) setSmilesInput(storeSmiles);
  }, [storeSmiles]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const loadMolecule = async () => {
      const target = smilesInput.trim() || 'O';
      try {
        const modName = '@rdkit/rdkit';
        const rdkitImport = (await import(/* @vite-ignore */ modName)) as {
          default?: () => Promise<{
            get_mol: (s: string) => { get_molblock: () => string; delete?: () => void } | null;
          }>;
        };
        if (typeof rdkitImport.default === 'function') {
          const rdkit = await rdkitImport.default();
          const mol = rdkit.get_mol(target);
          if (mol) {
            const block = mol.get_molblock();
            mol.delete?.();
            const parsed = parseMolBlock(block);
            if (parsed && !cancelled) {
              setMolData(parsed);
              return;
            }
          }
        }
      } catch {
        // Use deterministic fallback when RDKit WASM isn't available
      }
      if (!cancelled) {
        setMolData(buildDeterministicFallback(target));
      }
    };

    void loadMolecule();
    return () => {
      cancelled = true;
    };
  }, [open, smilesInput]);

  const filteredElements = useMemo(() => {
    const q = elFilter.trim().toLowerCase();
    if (!q) return PERIODIC_ELEMENTS;
    return PERIODIC_ELEMENTS.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.sym.toLowerCase().includes(q) ||
        String(e.z) === q
    );
  }, [elFilter]);

  if (!open) return null;

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="lab-glass-strong flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-600/50">
        <header className="flex items-center justify-between border-b border-slate-700/60 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Atom className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-sm font-bold text-white">
                3D Molecular Viewer &amp; Periodic Table
              </h2>
              <p className="text-[10px] text-slate-400">
                RDKit WASM SMILES Parser • Three.js Renderer • All 118 Elements
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setTab('viewer')}
              className={cn(
                'flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer',
                tab === 'viewer'
                  ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
                  : 'text-slate-400 hover:text-white'
              )}
            >
              <Atom className="h-3.5 w-3.5" />
              3D Molecule
            </button>
            <button
              onClick={() => setTab('periodic')}
              className={cn(
                'flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer',
                tab === 'periodic'
                  ? 'bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/40'
                  : 'text-slate-400 hover:text-white'
              )}
            >
              <Grid className="h-3.5 w-3.5" />
              Periodic Table (118)
            </button>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Close molecular modal"
              onClick={() => setOpen(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <div className="overflow-y-auto p-4">
          {tab === 'viewer' ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={smilesInput}
                  onChange={(e) => setSmilesInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setStoreSmiles(smilesInput);
                  }}
                  placeholder="Enter SMILES (e.g. CCO, c1ccccc1, O)"
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-900/90 px-3 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
                <Button
                  size="sm"
                  variant={styleMode === 'ball_stick' ? 'default' : 'secondary'}
                  onClick={() => setStyleMode('ball_stick')}
                >
                  Ball &amp; Stick
                </Button>
                <Button
                  size="sm"
                  variant={styleMode === 'space_filling' ? 'default' : 'secondary'}
                  onClick={() => setStyleMode('space_filling')}
                >
                  Space-Filling
                </Button>
                <Badge variant={molData.source === 'rdkit-wasm' ? 'success' : 'secondary'}>
                  {molData.source === 'rdkit-wasm' ? 'RDKit WASM' : 'Fallback 3D'}
                </Badge>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {PRESET_MOLECULES.map((m) => (
                  <button
                    key={m.label}
                    onClick={() => {
                      setSmilesInput(m.smiles);
                      setStoreSmiles(m.smiles);
                    }}
                    className="rounded-md border border-slate-700/70 bg-slate-900/70 px-2 py-0.5 text-[10px] text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <MoleculeViewport mol={molData} styleMode={styleMode} />

              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  Atoms: <strong className="text-slate-200">{molData.atoms.length}</strong> &bull; Bonds:{' '}
                  <strong className="text-slate-200">{molData.bonds.length}</strong>
                </span>
                <span className="font-mono text-cyan-300">{smilesInput}</span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative w-64">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={elFilter}
                    onChange={(e) => setElFilter(e.target.value)}
                    placeholder="Filter element name, symbol, Z..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-900/90 py-1.5 pl-8 pr-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-slate-700/60 bg-slate-900/80 px-3 py-1.5 text-xs">
                  <span className="font-mono text-cyan-300">Z = {selectedEl.z}</span>
                  <span className="text-base font-bold text-white">{selectedEl.sym}</span>
                  <span className="text-slate-200">{selectedEl.name}</span>
                  <span className="font-mono text-slate-400">{selectedEl.mass} u</span>
                  <Badge variant="accent">{selectedEl.cat}</Badge>
                </div>
              </div>

              <div className="overflow-x-auto pb-2">
                <div
                  className="grid min-w-[780px] gap-1"
                  style={{
                    gridTemplateColumns: 'repeat(18, minmax(0, 1fr))',
                    gridTemplateRows: 'repeat(10, minmax(36px, auto))',
                  }}
                >
                  {PERIODIC_ELEMENTS.map((el) => {
                    const matched = filteredElements.some((f) => f.z === el.z);
                    return (
                      <button
                        key={el.z}
                        onClick={() => setSelectedEl(el)}
                        style={{
                          gridColumn: el.col,
                          gridRow: el.row,
                        }}
                        className={cn(
                          'flex flex-col items-center justify-center rounded border p-0.5 text-center transition-all cursor-pointer',
                          CAT_COLORS[el.cat] ?? 'bg-slate-800 border-slate-600',
                          selectedEl.z === el.z && 'ring-2 ring-cyan-300 scale-105 z-10',
                          !matched && 'opacity-20'
                        )}
                      >
                        <span className="text-[7px] leading-none opacity-80">{el.z}</span>
                        <span className="text-[11px] font-bold leading-tight">{el.sym}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
