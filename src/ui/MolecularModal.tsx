import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Atom,
  Grid,
  RotateCcw,
  Ruler,
  Search,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import * as THREE from 'three';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Slider } from '@/components/ui/slider';
import { useLabStore } from '@/store/labStore';
import { getReagentById } from '@/engine/workerClient';
import {
  COVALENT_RADII,
  CPK_COLORS,
  PAULING_EN,
  VDW_RADII,
  build3DMolecule,
  computeMolecularDipole,
  measureBondAngleDeg,
  measureBondDistanceAngstrom,
  sampleElectrostaticPotential,
  stepDipoleInElectricField,
  type BuiltMolecule3D,
  type DipoleFieldState,
  type DipolePolarityClass,
  type MolecularDipoleResult,
} from '@/engine/chemistry/molecularDipole';
import { cn } from '@/lib/utils';
import { isTypingTarget, useKeyboardUiStore } from '@/lib/keyboardControls';

type MolViewMode = 'ball_stick' | 'space_filling' | 'licorice' | 'esp';
type EFieldMode = 'off' | 'dc' | 'reverse' | 'ac';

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

const PRESET_MOLECULES = [
  { label: 'H₂O', smiles: 'O' },
  { label: 'CO₂', smiles: 'O=C=O' },
  { label: 'NH₃', smiles: 'N' },
  { label: 'CH₄', smiles: 'C' },
  { label: 'CCl₄', smiles: 'ClC(Cl)(Cl)Cl' },
  { label: 'CHCl₃', smiles: 'ClC(Cl)Cl' },
  { label: 'BF₃', smiles: 'FB(F)F' },
  { label: 'Acetone', smiles: 'CC(=O)C' },
  { label: 'Ethanol', smiles: 'CCO' },
  { label: 'cis-DCE', smiles: 'Cl/C=C\\Cl' },
  { label: 'trans-DCE', smiles: 'Cl/C=C/Cl' },
  { label: 'Benzene', smiles: 'c1ccccc1' },
  { label: 'Luminol', smiles: 'Nc1cccc2c1C(=O)NNC2=O' },
  { label: 'Glucose', smiles: 'OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O' },
];

const POLARITY_BADGE: Record<DipolePolarityClass, { label: string; cls: string }> = {
  polar: { label: 'Polar', cls: 'border-amber-400/50 bg-amber-500/20 text-amber-200' },
  weakly_polar: { label: 'Weakly Polar', cls: 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200' },
  nonpolar_symmetric: { label: 'Nonpolar (Symmetric Cancellation)', cls: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200' },
  nonpolar: { label: 'Nonpolar', cls: 'border-slate-500/50 bg-slate-700/40 text-slate-200' },
};

function espToRgb(v: number): [number, number, number] {
  // v in [-1, 1]: -1 = electron-rich red (δ−), 0 = neutral green, +1 = electron-poor blue (δ+)
  const t = Math.max(-1, Math.min(1, v));
  if (t < 0) {
    const f = -t; // 0->1: green to red
    return [0.18 + f * 0.78, 0.78 - f * 0.62, 0.28 - f * 0.14];
  }
  const f = t; // 0->1: green to blue
  return [0.18 - f * 0.08, 0.78 - f * 0.42, 0.28 + f * 0.68];
}

function electronegativityBg(en: number): string {
  if (!en || en <= 0) return 'rgba(51,65,85,0.45)';
  const t = Math.max(0, Math.min(1, (en - 0.7) / 3.28)); // Fr 0.7 -> F 3.98
  const r = Math.round(35 + t * 205);
  const g = Math.round(135 - Math.abs(t - 0.5) * 90 + (1 - t) * 40);
  const b = Math.round(215 - t * 175);
  return `rgba(${r},${g},${b},0.65)`;
}

function makeChargeSprite(text: string, color: string): { sprite: THREE.Sprite; texture: THREE.CanvasTexture; mat: THREE.SpriteMaterial } {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 56;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(7,12,24,0.78)';
  ctx.beginPath();
  ctx.roundRect(6, 6, 116, 44, 12);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.font = 'bold 24px ui-monospace, monospace';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 29);
  const texture = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.68, 0.3, 1);
  return { sprite, texture, mat };
}

function addDipoleArrow(
  parent: THREE.Group,
  start: THREE.Vector3,
  end: THREE.Vector3,
  color: number,
  radius: number,
  showPlusTail: boolean,
  disposables: Array<{ dispose: () => void }>
) {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = dir.length();
  if (len < 0.08) return;
  const norm = dir.clone().normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion().setFromUnitVectors(up, norm);
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.35,
    roughness: 0.25,
    metalness: 0.2,
  });
  const headLen = Math.min(len * 0.38, radius * 4.2);
  const shaftLen = Math.max(0.05, len - headLen);
  const shaftGeo = new THREE.CylinderGeometry(radius, radius, shaftLen, 10);
  const headGeo = new THREE.ConeGeometry(radius * 2.2, headLen, 12);
  disposables.push(mat, shaftGeo, headGeo);

  const shaft = new THREE.Mesh(shaftGeo, mat);
  shaft.quaternion.copy(quat);
  shaft.position.copy(start).addScaledVector(norm, shaftLen * 0.5);
  parent.add(shaft);

  const head = new THREE.Mesh(headGeo, mat);
  head.quaternion.copy(quat);
  head.position.copy(start).addScaledVector(norm, shaftLen + headLen * 0.5);
  parent.add(head);

  if (showPlusTail) {
    const crossGeo = new THREE.CylinderGeometry(radius * 0.72, radius * 0.72, radius * 4.8, 8);
    disposables.push(crossGeo);
    const cross = new THREE.Mesh(crossGeo, mat);
    const perp = new THREE.Vector3(-norm.y, norm.x, 0.05).normalize();
    cross.quaternion.setFromUnitVectors(up, perp);
    cross.position.copy(start).addScaledVector(norm, Math.min(0.14, len * 0.22));
    parent.add(cross);
  }
}

interface FieldTelemetry {
  torque: number;
  angleDeg: number;
  energy: number;
}

function MoleculeViewport({
  mol,
  dipole,
  viewMode,
  showBondDipoles,
  showNetDipole,
  showCharges,
  showLonePairs,
  irVibration,
  eFieldMode,
  eFieldStrength,
  temperatureK,
  selectedAtoms,
  onAtomClick,
  resetNonce,
  onFieldTelemetry,
}: {
  mol: BuiltMolecule3D;
  dipole: MolecularDipoleResult;
  viewMode: MolViewMode;
  showBondDipoles: boolean;
  showNetDipole: boolean;
  showCharges: boolean;
  showLonePairs: boolean;
  irVibration: boolean;
  eFieldMode: EFieldMode;
  eFieldStrength: number;
  temperatureK: number;
  selectedAtoms: number[];
  onAtomClick: (atomIdx: number) => void;
  resetNonce: number;
  onFieldTelemetry: (tel: FieldTelemetry) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fieldStateRef = useRef<DipoleFieldState>({
    quaternion: { x: 0.12, y: 0.28, z: 0.08, w: 0.95 },
    angularVelocity: { x: 0, y: 0, z: 0 },
  });
  const orbitRef = useRef({ yaw: 0.35, pitch: 0.18, zoom: 1.0 });
  const propsRef = useRef({
    eFieldMode,
    eFieldStrength,
    temperatureK,
    irVibration,
    onAtomClick,
    onFieldTelemetry,
  });
  propsRef.current = {
    eFieldMode,
    eFieldStrength,
    temperatureK,
    irVibration,
    onAtomClick,
    onFieldTelemetry,
  };

  useEffect(() => {
    orbitRef.current = { yaw: 0.35, pitch: 0.18, zoom: 1.0 };
    fieldStateRef.current = {
      quaternion: { x: 0.16, y: 0.34, z: 0.14, w: 0.91 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    };
  }, [mol, resetNonce]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const width = el.clientWidth || 580;
    const height = el.clientHeight || 360;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060b16);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.72));
    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(5, 7, 6);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x22d3ee, 0.6);
    rim.position.set(-5, -3, -4);
    scene.add(rim);

    const disposables: Array<{ dispose: () => void }> = [];

    // Outer orbit group + inner electric-field rotating molecule group
    const orbitGroup = new THREE.Group();
    const molGroup = new THREE.Group();
    orbitGroup.add(molGroup);
    scene.add(orbitGroup);

    // Center coordinates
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

    const basePos = mol.atoms.map((a) => new THREE.Vector3(a.x - cx, a.y - cy, a.z - cz));
    let maxDist = 1.6;
    for (const p of basePos) maxDist = Math.max(maxDist, p.length() + 1.0);
    const baseCamZ = Math.max(4.8, maxDist * 2.35);

    // Capacitor plates & field lines when E-field active
    const plateGroup = new THREE.Group();
    const plateDist = Math.max(2.9, maxDist * 1.35);
    const plateGeo = new THREE.BoxGeometry(0.12, 3.2, 3.2);
    const posPlateMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0x991b1b,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.28,
      roughness: 0.3,
    });
    const negPlateMat = new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      emissive: 0x1e3a8a,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.28,
      roughness: 0.3,
    });
    disposables.push(plateGeo, posPlateMat, negPlateMat);
    const leftPlate = new THREE.Mesh(plateGeo, posPlateMat);
    leftPlate.position.x = -plateDist;
    const rightPlate = new THREE.Mesh(plateGeo, negPlateMat);
    rightPlate.position.x = plateDist;
    plateGroup.add(leftPlate, rightPlate);

    // Subtle field lines between plates
    const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.22 });
    disposables.push(lineMat);
    for (const ly of [-0.95, 0, 0.95]) {
      for (const lz of [-0.75, 0.75]) {
        const lg = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-plateDist + 0.1, ly, lz),
          new THREE.Vector3(plateDist - 0.1, ly, lz),
        ]);
        disposables.push(lg);
        plateGroup.add(new THREE.Line(lg, lineMat));
      }
    }
    const plusSprite = makeChargeSprite('+', '#f87171');
    const minusSprite = makeChargeSprite('−', '#60a5fa');
    plusSprite.sprite.position.set(-plateDist, 1.9, 0);
    minusSprite.sprite.position.set(plateDist, 1.9, 0);
    disposables.push(plusSprite.texture, plusSprite.mat, minusSprite.texture, minusSprite.mat);
    plateGroup.add(plusSprite.sprite, minusSprite.sprite);
    plateGroup.visible = eFieldMode !== 'off';
    orbitGroup.add(plateGroup);

    // Atom meshes (kept for raycasting & IR vibration)
    const sphereGeo = new THREE.SphereGeometry(1, 24, 24);
    const cylGeo = new THREE.CylinderGeometry(0.095, 0.095, 1, 14);
    disposables.push(sphereGeo, cylGeo);

    const atomMeshes: THREE.Mesh[] = [];
    const selectedSet = new Set(selectedAtoms);

    mol.atoms.forEach((a, idx) => {
      const hex = CPK_COLORS[a.element] ?? '#38bdf8';
      const isSelected = selectedSet.has(idx);
      const mat = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: isSelected ? 0x22d3ee : 0x000000,
        emissiveIntensity: isSelected ? 0.55 : 0,
        roughness: 0.28,
        metalness: 0.14,
      });
      disposables.push(mat);
      const mesh = new THREE.Mesh(sphereGeo, mat);
      const covR = COVALENT_RADII[a.element] ?? 0.45;
      const vdwR = VDW_RADII[a.element] ?? 1.4;
      const r =
        viewMode === 'space_filling'
          ? vdwR * 0.72
          : viewMode === 'licorice'
            ? 0.13
            : viewMode === 'esp'
              ? covR * 0.78
              : covR * 0.85;
      mesh.scale.setScalar(r);
      mesh.position.copy(basePos[idx]!);
      mesh.userData.atomIndex = idx;
      molGroup.add(mesh);
      atomMeshes.push(mesh);

      if (showCharges) {
        const q = dipole.atomicCharges[idx] ?? 0;
        if (Math.abs(q) >= 0.04) {
          const sign = q > 0 ? '+' : '−';
          const col = q > 0 ? '#60a5fa' : '#f87171';
          const spr = makeChargeSprite(`δ${sign}${Math.abs(q).toFixed(2)}`, col);
          spr.sprite.position.copy(basePos[idx]!).add(new THREE.Vector3(0, r + 0.36, 0));
          disposables.push(spr.texture, spr.mat);
          molGroup.add(spr.sprite);
        }
      }
    });

    // ESP translucent per-vertex colored electrostatic potential cloud
    if (viewMode === 'esp') {
      const espGeo = new THREE.SphereGeometry(1, 20, 16);
      disposables.push(espGeo);
      mol.atoms.forEach((a, idx) => {
        const vdwR = (VDW_RADII[a.element] ?? 1.4) * 0.82;
        const g = espGeo.clone();
        const posAttr = g.getAttribute('position') as THREE.BufferAttribute;
        const colors = new Float32Array(posAttr.count * 3);
        const center = basePos[idx]!;
        for (let vi = 0; vi < posAttr.count; vi++) {
          const wx = a.x + posAttr.getX(vi) * vdwR;
          const wy = a.y + posAttr.getY(vi) * vdwR;
          const wz = a.z + posAttr.getZ(vi) * vdwR;
          const esp = sampleElectrostaticPotential(
            { x: wx, y: wy, z: wz },
            mol.atoms,
            dipole.atomicCharges
          );
          const [r, gr, b] = espToRgb(esp);
          colors[vi * 3] = r;
          colors[vi * 3 + 1] = gr;
          colors[vi * 3 + 2] = b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const mat = new THREE.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.44,
          depthWrite: false,
        });
        disposables.push(g, mat);
        const shell = new THREE.Mesh(g, mat);
        shell.scale.setScalar(vdwR);
        shell.position.copy(center);
        molGroup.add(shell);
      });
    }

    // Bonds
    if (viewMode !== 'space_filling') {
      const bondMat = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        roughness: 0.4,
        metalness: 0.25,
      });
      disposables.push(bondMat);
      const up = new THREE.Vector3(0, 1, 0);
      for (const b of mol.bonds) {
        const pa = basePos[b.a];
        const pb = basePos[b.b];
        if (!pa || !pb) continue;
        const dir = new THREE.Vector3().subVectors(pb, pa);
        const len = dir.length();
        if (len < 1e-3) continue;
        const mid = new THREE.Vector3().addVectors(pa, pb).multiplyScalar(0.5);
        const quat = new THREE.Quaternion().setFromUnitVectors(up, dir.clone().normalize());
        const count = Math.min(3, Math.max(1, b.order));
        const perp = new THREE.Vector3(-dir.y, dir.x, 0.01).normalize().multiplyScalar(0.12);
        for (let k = 0; k < count; k++) {
          const offset = k - (count - 1) / 2;
          const mesh = new THREE.Mesh(cylGeo, bondMat);
          const thick = viewMode === 'licorice' ? 1.15 : count > 1 ? 0.6 : 0.9;
          mesh.scale.set(thick, len, thick);
          mesh.position.copy(mid).addScaledVector(perp, offset);
          mesh.quaternion.copy(quat);
          molGroup.add(mesh);
        }
      }
    }

    // VSEPR Lone Pair translucent lobes
    if (showLonePairs && mol.lonePairs.length > 0) {
      const lpGeo = new THREE.SphereGeometry(0.32, 16, 14);
      const lpMat = new THREE.MeshPhysicalMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.25,
        transparent: true,
        opacity: 0.32,
        roughness: 0.2,
        depthWrite: false,
      });
      disposables.push(lpGeo, lpMat);
      for (const lp of mol.lonePairs) {
        const origin = basePos[lp.atomIndex];
        if (!origin) continue;
        const d = new THREE.Vector3(lp.dirX, lp.dirY, lp.dirZ).normalize();
        const mesh = new THREE.Mesh(lpGeo, lpMat);
        mesh.scale.set(0.75, 1.35, 0.75);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
        mesh.position.copy(origin).addScaledVector(d, 0.78);
        molGroup.add(mesh);
      }
    }

    // Individual polar bond dipole arrows (δ+ → δ− with crossed + tail)
    if (showBondDipoles) {
      for (const bd of dipole.bondDipoles) {
        if (bd.magnitudeDebye < 0.15) continue;
        const pFrom = basePos[bd.fromIndex];
        const pTo = basePos[bd.toIndex];
        if (!pFrom || !pTo) continue;
        const dir = new THREE.Vector3().subVectors(pTo, pFrom).normalize();
        const mid = new THREE.Vector3().addVectors(pFrom, pTo).multiplyScalar(0.5);
        const arrowLen = Math.min(1.15, 0.45 + bd.magnitudeDebye * 0.22);
        const normal = new THREE.Vector3(-dir.y, dir.x, 0.2).normalize().multiplyScalar(0.28);
        const aStart = mid.clone().add(normal).addScaledVector(dir, -arrowLen * 0.5);
        const aEnd = mid.clone().add(normal).addScaledVector(dir, arrowLen * 0.5);
        addDipoleArrow(molGroup, aStart, aEnd, 0x38bdf8, 0.036, true, disposables);
      }
    }

    // Net molecular dipole vector μ (bold gold arrow)
    if (showNetDipole && dipole.netDipole.magnitudeDebye >= 0.05) {
      const nd = new THREE.Vector3(dipole.netDipole.x, dipole.netDipole.y, dipole.netDipole.z);
      const norm = nd.clone().normalize();
      const arrowLen = Math.min(2.6, 0.9 + dipole.netDipole.magnitudeDebye * 0.42);
      const start = norm.clone().multiplyScalar(-arrowLen * 0.35);
      const end = norm.clone().multiplyScalar(arrowLen * 0.65);
      addDipoleArrow(molGroup, start, end, 0xf59e0b, 0.072, true, disposables);
    }

    // Measurement lines/arcs for clicked atoms (2 atoms = distance, 3 atoms = bond angle)
    if (selectedAtoms.length >= 2) {
      const p0 = basePos[selectedAtoms[0]!];
      const p1 = basePos[selectedAtoms[1]!];
      if (p0 && p1) {
        const dg = new THREE.BufferGeometry().setFromPoints([p0, p1]);
        const dm = new THREE.LineDashedMaterial({ color: 0x22d3ee, dashSize: 0.14, gapSize: 0.08 });
        disposables.push(dg, dm);
        const ln = new THREE.Line(dg, dm);
        ln.computeLineDistances();
        molGroup.add(ln);
      }
      if (selectedAtoms.length >= 3) {
        const p2 = basePos[selectedAtoms[2]!];
        if (p1 && p2) {
          const dg2 = new THREE.BufferGeometry().setFromPoints([p1, p2]);
          const dm2 = new THREE.LineDashedMaterial({ color: 0xfacc15, dashSize: 0.14, gapSize: 0.08 });
          disposables.push(dg2, dm2);
          const ln2 = new THREE.Line(dg2, dm2);
          ln2.computeLineDistances();
          molGroup.add(ln2);
        }
      }
    }

    // Pointer orbit, click raycast, and wheel zoom
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let dragging = false;
    let movedPx = 0;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (ev: PointerEvent) => {
      dragging = true;
      movedPx = 0;
      lastX = ev.clientX;
      lastY = ev.clientY;
    };
    const onPointerMove = (ev: PointerEvent) => {
      if (!dragging) return;
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      movedPx += Math.hypot(dx, dy);
      lastX = ev.clientX;
      lastY = ev.clientY;
      orbitRef.current.yaw += dx * 0.008;
      orbitRef.current.pitch = Math.max(-1.2, Math.min(1.2, orbitRef.current.pitch + dy * 0.008));
    };
    const onPointerUp = (ev: PointerEvent) => {
      if (dragging && movedPx < 5) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(atomMeshes, false);
        if (hits[0] && typeof hits[0].object.userData.atomIndex === 'number') {
          propsRef.current.onAtomClick(hits[0].object.userData.atomIndex as number);
        }
      }
      dragging = false;
    };
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      orbitRef.current.zoom = Math.max(0.55, Math.min(2.4, orbitRef.current.zoom + ev.deltaY * 0.001));
    };

    const dom = renderer.domElement;
    dom.style.cursor = 'grab';
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const resizeObs = new ResizeObserver(() => {
      const w = el.clientWidth || 580;
      const h = el.clientHeight || 360;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObs.observe(el);

    let rafId = 0;
    let prevTime = performance.now();
    let telemetryAccum = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;

      const { eFieldMode: fm, eFieldStrength: fs, temperatureK: tk, irVibration: ir } = propsRef.current;
      plateGroup.visible = fm !== 'off';

      camera.position.set(0, 0, baseCamZ * orbitRef.current.zoom);
      camera.lookAt(0, 0, 0);
      orbitGroup.rotation.set(orbitRef.current.pitch, orbitRef.current.yaw, 0);

      if (fm !== 'off') {
        const acFactor = fm === 'ac' ? Math.sin(now * 0.0042) : fm === 'reverse' ? -1 : 1;
        const eMag = (fs / 100) * 6.5 * acFactor;
        const step = stepDipoleInElectricField(
          fieldStateRef.current,
          { x: dipole.netDipole.x, y: dipole.netDipole.y, z: dipole.netDipole.z },
          { x: eMag, y: 0, z: 0 },
          tk,
          dt
        );
        fieldStateRef.current = step.state;
        molGroup.quaternion.set(
          step.state.quaternion.x,
          step.state.quaternion.y,
          step.state.quaternion.z,
          step.state.quaternion.w
        );
        // Flip plate color cues smoothly on reverse / AC oscillation
        posPlateMat.color.setHex(acFactor >= 0 ? 0xef4444 : 0x3b82f6);
        negPlateMat.color.setHex(acFactor >= 0 ? 0x3b82f6 : 0xef4444);

        telemetryAccum += dt;
        if (telemetryAccum >= 0.14) {
          telemetryAccum = 0;
          propsRef.current.onFieldTelemetry({
            torque: step.torqueMagnitude,
            angleDeg: step.alignmentAngleDeg,
            energy: step.energy,
          });
        }
      } else {
        if (!dragging) orbitRef.current.yaw += 0.0045;
        molGroup.quaternion.identity();
      }

      // IR bond stretching/bending animation
      if (ir) {
        const vib = Math.sin(now * 0.022) * 0.048;
        for (let i = 0; i < atomMeshes.length; i++) {
          const bp = basePos[i]!;
          const m = atomMeshes[i]!;
          const scale = 1 + (i % 2 === 0 ? vib : -vib * 0.8);
          m.position.set(bp.x * scale, bp.y * (1 - vib * 0.5), bp.z * scale);
        }
      } else {
        for (let i = 0; i < atomMeshes.length; i++) {
          atomMeshes[i]!.position.copy(basePos[i]!);
        }
      }

      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      el.innerHTML = '';
    };
  }, [
    mol,
    dipole,
    viewMode,
    showBondDipoles,
    showNetDipole,
    showCharges,
    showLonePairs,
    selectedAtoms,
  ]);

  return (
    <div
      ref={containerRef}
      className="h-[340px] w-full overflow-hidden rounded-xl border border-slate-700/60 bg-slate-950"
    />
  );
}

export function MolecularModal() {
  const open = useLabStore((s) => s.molecularModalOpen);
  const setOpen = useLabStore((s) => s.setMolecularModalOpen);
  const storeSmiles = useLabStore((s) => s.molecularSmiles);
  const setStoreSmiles = useLabStore((s) => s.setMolecularSmiles);
  const vessels = useLabStore((s) => s.vessels);
  const selectedVesselId = useLabStore((s) => s.selectedVesselId);

  const [tab, setTab] = useState<'viewer' | 'periodic'>('viewer');
  const [viewMode, setViewMode] = useState<MolViewMode>('ball_stick');
  const [smilesInput, setSmilesInput] = useState(storeSmiles || 'O');
  const [showBondDipoles, setShowBondDipoles] = useState(true);
  const [showNetDipole, setShowNetDipole] = useState(true);
  const [showCharges, setShowCharges] = useState(true);
  const [showLonePairs, setShowLonePairs] = useState(true);
  const [irVibration, setIrVibration] = useState(false);
  const [eFieldMode, setEFieldMode] = useState<EFieldMode>('off');
  const [eFieldStrength, setEFieldStrength] = useState(55);
  const [temperatureK, setTemperatureK] = useState(295);
  const [selectedAtoms, setSelectedAtoms] = useState<number[]>([]);
  const [resetNonce, setResetNonce] = useState(0);
  const [fieldTel, setFieldTel] = useState<FieldTelemetry>({ torque: 0, angleDeg: 0, energy: 0 });

  const [selectedEl, setSelectedEl] = useState<ElementInfo>(PERIODIC_ELEMENTS[7]!);
  const [elFilter, setElFilter] = useState('');
  const [showEnHeatmap, setShowEnHeatmap] = useState(false);

  useEffect(() => {
    if (storeSmiles) setSmilesInput(storeSmiles);
  }, [storeSmiles]);

  useEffect(() => {
    setSelectedAtoms([]);
  }, [smilesInput]);

  const builtMol = useMemo(() => build3DMolecule(smilesInput.trim() || 'O'), [smilesInput]);
  const dipoleResult = useMemo(
    () => computeMolecularDipole(builtMol.atoms, builtMol.bonds, builtMol.lonePairs),
    [builtMol]
  );

  // Molecules currently inside the active 3D Lab beaker
  const beakerMolecules = useMemo(() => {
    const active = vessels.find((v) => v.id === selectedVesselId) ?? vessels[0];
    if (!active) return [];
    const items: Array<{ label: string; smiles: string }> = [];
    for (const rid of Object.keys(active.contents)) {
      if ((active.contents[rid] ?? 0) <= 1e-6) continue;
      const meta = getReagentById(rid);
      if (meta?.smiles) items.push({ label: meta.formula, smiles: meta.smiles });
      if (items.length >= 8) break;
    }
    return items;
  }, [vessels, selectedVesselId]);

  const handleAtomClick = (idx: number) => {
    setSelectedAtoms((prev) => {
      if (prev.includes(idx)) return prev.filter((i) => i !== idx);
      if (prev.length >= 3) return [idx];
      return [...prev, idx];
    });
  };

  const measurementText = useMemo(() => {
    if (selectedAtoms.length === 1) {
      const a = builtMol.atoms[selectedAtoms[0]!];
      if (!a) return null;
      const en = PAULING_EN[a.element] ?? 0;
      const q = dipoleResult.atomicCharges[a.index] ?? 0;
      return `Atom ${a.element}#${a.index} • χ = ${en.toFixed(2)} • δ = ${q >= 0 ? '+' : ''}${q.toFixed(3)} e`;
    }
    if (selectedAtoms.length === 2) {
      const a = builtMol.atoms[selectedAtoms[0]!];
      const b = builtMol.atoms[selectedAtoms[1]!];
      if (!a || !b) return null;
      return `Distance (${a.element}–${b.element}): ${measureBondDistanceAngstrom(a, b).toFixed(3)} Å`;
    }
    if (selectedAtoms.length === 3) {
      const a = builtMol.atoms[selectedAtoms[0]!];
      const b = builtMol.atoms[selectedAtoms[1]!];
      const c = builtMol.atoms[selectedAtoms[2]!];
      if (!a || !b || !c) return null;
      return `Angle (${a.element}–${b.element}–${c.element}): ${measureBondAngleDeg(a, b, c).toFixed(1)}°`;
    }
    return null;
  }, [selectedAtoms, builtMol, dipoleResult]);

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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        isTypingTarget(e.target) ||
        useKeyboardUiStore.getState().shortcutsOpen
      ) {
        return;
      }
      const lower = e.key.toLowerCase();
      const showToast = useKeyboardUiStore.getState().showToast;
      if (lower === 't' && !e.shiftKey) {
        e.preventDefault();
        setTab((prev) => {
          const next = prev === 'viewer' ? 'periodic' : 'viewer';
          showToast('T', next === 'periodic' ? 'Periodic Table' : '3D Molecule Viewer');
          return next;
        });
      } else if (tab === 'viewer' && !e.shiftKey) {
        if (e.key === '1') {
          e.preventDefault();
          setViewMode('ball_stick');
          showToast('1', 'View: Ball & Stick');
        } else if (e.key === '2') {
          e.preventDefault();
          setViewMode('space_filling');
          showToast('2', 'View: Space-Filling');
        } else if (e.key === '3') {
          e.preventDefault();
          setViewMode('licorice');
          showToast('3', 'View: Licorice');
        } else if (e.key === '4') {
          e.preventDefault();
          setViewMode('esp');
          showToast('4', 'View: ESP Surface');
        } else if (e.key === '0' || lower === 'r') {
          e.preventDefault();
          setResetNonce((n) => n + 1);
          showToast(e.key === '0' ? '0' : 'R', 'Reset Molecule View');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, tab]);

  if (!open) return null;

  const polarityBadge = POLARITY_BADGE[dipoleResult.classification];

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 backdrop-blur-sm">
      <div className="lab-glass-strong flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-600/50">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/60 px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <Atom className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-sm font-bold text-white">
                3D Molecular &amp; Dipole Physics Studio
              </h2>
              <p className="text-[10px] text-slate-400">
                VSEPR Geometry • Pauling Dipoles • ESP Charge Map • Live E-Field Torque Simulation
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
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
              3D Molecule &amp; Dipole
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

        <div className="overflow-y-auto p-3.5">
          {tab === 'viewer' ? (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_290px]">
              {/* Left: Viewport + Presets */}
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    value={smilesInput}
                    onChange={(e) => setSmilesInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setStoreSmiles(smilesInput);
                    }}
                    placeholder="Enter SMILES (e.g. O, O=C=O, CC(=O)C)"
                    className="min-w-[160px] flex-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                  />
                  {([
                    ['ball_stick', 'Ball & Stick'],
                    ['space_filling', 'Space-Filling'],
                    ['licorice', 'Licorice'],
                    ['esp', 'ESP Map'],
                  ] as Array<[MolViewMode, string]>).map(([m, label]) => (
                    <Button
                      key={m}
                      size="sm"
                      className="h-7 px-2 text-[10px]"
                      variant={viewMode === m ? 'default' : 'secondary'}
                      onClick={() => setViewMode(m)}
                    >
                      {label}
                    </Button>
                  ))}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[10px]"
                    onClick={() => setResetNonce((n) => n + 1)}
                    title="Reset Camera View"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </Button>
                </div>

                {/* Preset Polarity Showcase Chips */}
                <div className="flex flex-wrap gap-1">
                  {PRESET_MOLECULES.map((m) => (
                    <button
                      key={m.label}
                      onClick={() => {
                        setSmilesInput(m.smiles);
                        setStoreSmiles(m.smiles);
                      }}
                      className={cn(
                        'rounded-md border px-2 py-0.5 text-[10px] cursor-pointer',
                        smilesInput === m.smiles
                          ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100'
                          : 'border-slate-700/70 bg-slate-900/70 text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200'
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {/* Active Beaker Molecules */}
                {beakerMolecules.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 text-[9.5px] text-slate-400">
                    <span className="font-semibold text-cyan-300">In Beaker:</span>
                    {beakerMolecules.map((bm) => (
                      <button
                        key={bm.label}
                        onClick={() => {
                          setSmilesInput(bm.smiles);
                          setStoreSmiles(bm.smiles);
                        }}
                        className="rounded border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                      >
                        {bm.label}
                      </button>
                    ))}
                  </div>
                )}

                <MoleculeViewport
                  mol={builtMol}
                  dipole={dipoleResult}
                  viewMode={viewMode}
                  showBondDipoles={showBondDipoles}
                  showNetDipole={showNetDipole}
                  showCharges={showCharges}
                  showLonePairs={showLonePairs}
                  irVibration={irVibration}
                  eFieldMode={eFieldMode}
                  eFieldStrength={eFieldStrength}
                  temperatureK={temperatureK}
                  selectedAtoms={selectedAtoms}
                  onAtomClick={handleAtomClick}
                  resetNonce={resetNonce}
                  onFieldTelemetry={setFieldTel}
                />

                {/* Overlay Toggles + Measurement Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                  <div className="flex flex-wrap gap-1">
                    {([
                      ['Bond Dipoles', showBondDipoles, setShowBondDipoles],
                      ['Net Dipole (μ)', showNetDipole, setShowNetDipole],
                      ['Charges (δ)', showCharges, setShowCharges],
                      ['Lone Pairs', showLonePairs, setShowLonePairs],
                      ['IR Vibration', irVibration, setIrVibration],
                    ] as const).map(([label, val, setter]) => (
                      <button
                        key={label}
                        onClick={() => setter(!val)}
                        className={cn(
                          'rounded-md border px-2 py-0.5 font-medium cursor-pointer',
                          val
                            ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                            : 'border-slate-700 bg-slate-900/60 text-slate-400 hover:text-white'
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 text-slate-300">
                    <Ruler className="h-3.5 w-3.5 text-cyan-400" />
                    <span>{measurementText ?? 'Click 1–3 atoms to measure χ / Å / angle'}</span>
                    {selectedAtoms.length > 0 && (
                      <button
                        onClick={() => setSelectedAtoms([])}
                        className="rounded border border-slate-600 px-1.5 py-0.5 text-[9px] text-slate-300 hover:text-white cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Dipole Physics & E-Field Capacitor Panel */}
              <div className="flex flex-col gap-2.5 text-[11px]">
                <div className="rounded-xl border border-slate-700/60 bg-slate-900/75 p-2.5 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-white">{builtMol.name}</div>
                      <div className="font-mono text-[10px] text-cyan-300">{builtMol.formula}</div>
                    </div>
                    <Badge variant="secondary" className="text-[8.5px]">
                      {builtMol.source === 'curated' ? 'Exact 3D' : 'Generated'}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10px]">
                    <div className="rounded bg-slate-950/60 px-2 py-1">
                      <div className="text-[8.5px] uppercase text-slate-400">VSEPR</div>
                      <div className="font-medium text-slate-100">{builtMol.vseprGeometry}</div>
                    </div>
                    <div className="rounded bg-slate-950/60 px-2 py-1">
                      <div className="text-[8.5px] uppercase text-slate-400">Hybrid</div>
                      <div className="font-mono font-medium text-slate-100">{builtMol.hybridization}</div>
                    </div>
                  </div>
                </div>

                {/* Net Dipole Summary */}
                <div className="rounded-xl border border-amber-400/35 bg-slate-900/75 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1 font-semibold text-amber-200">
                      <Sparkles className="h-3.5 w-3.5" />
                      Molecular Dipole
                    </span>
                    <span className="font-mono text-sm font-bold text-white tabular-nums">
                      {dipoleResult.netDipole.magnitudeDebye.toFixed(2)} D
                    </span>
                  </div>
                  <div className={cn('rounded border px-2 py-0.5 text-center text-[9.5px] font-semibold', polarityBadge.cls)}>
                    {polarityBadge.label}
                  </div>
                  <div className="flex items-center justify-between text-[9.5px] text-slate-400">
                    <span>Max bond |μ_b|: <strong className="text-slate-200">{dipoleResult.maxBondDebye.toFixed(2)} D</strong></span>
                    <span>{builtMol.atoms.length} atoms • {builtMol.bonds.length} bonds</span>
                  </div>
                </div>

                {/* Electric Field Capacitor Simulation */}
                <div className="rounded-xl border border-cyan-500/35 bg-slate-900/75 p-2.5 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold text-cyan-200">
                    <Zap className="h-3.5 w-3.5 text-cyan-400" />
                    Electric Field Capacitor
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {([
                      ['off', 'Off'],
                      ['dc', 'DC (+ → −)'],
                      ['reverse', 'Rev (− → +)'],
                      ['ac', 'AC Oscillate'],
                    ] as Array<[EFieldMode, string]>).map(([m, label]) => (
                      <Button
                        key={m}
                        size="sm"
                        className="h-6 px-1.5 text-[9.5px]"
                        variant={eFieldMode === m ? 'default' : 'outline'}
                        onClick={() => setEFieldMode(m)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                  <Slider
                    label="Field Strength"
                    displayValue={`${eFieldStrength} kV/cm`}
                    min={0}
                    max={100}
                    step={5}
                    value={eFieldStrength}
                    onChange={setEFieldStrength}
                  />
                  <Slider
                    label="Temp (kT)"
                    displayValue={`${temperatureK} K`}
                    min={50}
                    max={600}
                    step={10}
                    value={temperatureK}
                    onChange={setTemperatureK}
                  />
                  {eFieldMode !== 'off' && (
                    <div className="grid grid-cols-3 gap-1 rounded bg-slate-950/70 p-1.5 font-mono text-[9.5px] tabular-nums">
                      <div>
                        <div className="text-[8px] text-slate-400">|τ|</div>
                        <div className="text-amber-300">{fieldTel.torque.toFixed(2)}</div>
                      </div>
                      <div>
                        <div className="text-[8px] text-slate-400">Angle θ</div>
                        <div className="text-cyan-300">{fieldTel.angleDeg.toFixed(0)}°</div>
                      </div>
                      <div>
                        <div className="text-[8px] text-slate-400">U=−μ·E</div>
                        <div className="text-emerald-300">{fieldTel.energy.toFixed(2)}</div>
                      </div>
                    </div>
                  )}
                </div>

                {/* ESP Color Legend */}
                <div className="rounded-xl border border-slate-700/50 bg-slate-900/65 p-2 space-y-1">
                  <div className="text-[9.5px] font-semibold text-slate-300">ESP Charge Scale</div>
                  <div
                    className="h-2.5 w-full rounded-full"
                    style={{ background: 'linear-gradient(90deg, #f43f5e 0%, #22c55e 50%, #3b82f6 100%)' }}
                  />
                  <div className="flex justify-between text-[8.5px] text-slate-400">
                    <span>δ− Electron-rich</span>
                    <span>Neutral</span>
                    <span>δ+ Electron-poor</span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="relative w-60">
                    <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      value={elFilter}
                      onChange={(e) => setElFilter(e.target.value)}
                      placeholder="Filter element name, symbol, Z..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-900/90 py-1.5 pl-8 pr-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                    />
                  </div>
                  <Button
                    size="sm"
                    variant={showEnHeatmap ? 'default' : 'outline'}
                    className="h-8 text-[10px]"
                    onClick={() => setShowEnHeatmap((v) => !v)}
                  >
                    Electronegativity (χ) Heatmap
                  </Button>
                </div>
                <div className="flex items-center gap-2.5 rounded-xl border border-slate-700/60 bg-slate-900/80 px-3 py-1.5 text-xs">
                  <span className="font-mono text-cyan-300">Z = {selectedEl.z}</span>
                  <span className="text-base font-bold text-white">{selectedEl.sym}</span>
                  <span className="text-slate-200">{selectedEl.name}</span>
                  <span className="font-mono text-amber-300">
                    χ = {(PAULING_EN[selectedEl.sym] ?? 0) > 0 ? PAULING_EN[selectedEl.sym]!.toFixed(2) : '—'}
                  </span>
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
                    const en = PAULING_EN[el.sym] ?? 0;
                    return (
                      <button
                        key={el.z}
                        onClick={() => setSelectedEl(el)}
                        style={{
                          gridColumn: el.col,
                          gridRow: el.row,
                          ...(showEnHeatmap ? { backgroundColor: electronegativityBg(en), borderColor: 'rgba(148,163,184,0.35)' } : {}),
                        }}
                        className={cn(
                          'flex flex-col items-center justify-center rounded border p-0.5 text-center transition-all cursor-pointer',
                          !showEnHeatmap && (CAT_COLORS[el.cat] ?? 'bg-slate-800 border-slate-600'),
                          showEnHeatmap && 'text-white',
                          selectedEl.z === el.z && 'ring-2 ring-cyan-300 scale-105 z-10',
                          !matched && 'opacity-20'
                        )}
                      >
                        <span className="text-[7px] leading-none opacity-85">{el.z}</span>
                        <span className="text-[11px] font-bold leading-tight">{el.sym}</span>
                        {showEnHeatmap && en > 0 && (
                          <span className="text-[6.5px] font-mono leading-none opacity-90">{en.toFixed(1)}</span>
                        )}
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
