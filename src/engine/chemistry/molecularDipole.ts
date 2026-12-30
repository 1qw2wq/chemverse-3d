/**
 * ChemVerse 3D — Pure Scientific Molecular Geometry, Dipole, VSEPR, ESP & Electric-Field Engine.
 * Pure TypeScript (zero React / Three.js imports).
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface MoleculeAtom3D {
  index: number;
  element: string;
  x: number;
  y: number;
  z: number;
  formalCharge?: number;
}

export interface MoleculeBond3D {
  a: number;
  b: number;
  order: 1 | 2 | 3;
}

export interface MoleculeLonePair3D {
  atomIndex: number;
  dirX: number;
  dirY: number;
  dirZ: number;
}

export interface CuratedMolecule3D {
  smiles: string;
  aliases: string[];
  name: string;
  formula: string;
  vseprGeometry: string;
  hybridization: string;
  atoms: MoleculeAtom3D[];
  bonds: MoleculeBond3D[];
  lonePairs: MoleculeLonePair3D[];
}

export interface BuiltMolecule3D {
  atoms: MoleculeAtom3D[];
  bonds: MoleculeBond3D[];
  lonePairs: MoleculeLonePair3D[];
  name: string;
  formula: string;
  vseprGeometry: string;
  hybridization: string;
  source: 'curated' | 'generated';
}

export interface BondDipole3D {
  bondIndex: number;
  fromIndex: number;
  toIndex: number;
  deltaChi: number;
  ionicCharacter: number;
  magnitudeDebye: number;
  x: number;
  y: number;
  z: number;
  midX: number;
  midY: number;
  midZ: number;
  dirX: number;
  dirY: number;
  dirZ: number;
}

export type DipolePolarityClass =
  | 'polar'
  | 'weakly_polar'
  | 'nonpolar_symmetric'
  | 'nonpolar';

export interface MolecularDipoleResult {
  bondDipoles: BondDipole3D[];
  atomicCharges: number[];
  netDipole: { x: number; y: number; z: number; magnitudeDebye: number };
  maxBondDebye: number;
  classification: DipolePolarityClass;
}

export interface DipoleFieldState {
  quaternion: Quat;
  angularVelocity: Vec3;
}

export interface DipoleFieldStepResult {
  state: DipoleFieldState;
  worldDipole: Vec3;
  torque: Vec3;
  torqueMagnitude: number;
  energy: number;
  alignmentAngleDeg: number;
}

/**
 * Complete Pauling electronegativity table (H through Og).
 * Noble gases without stable electronegativity carry 0.
 */
export const PAULING_EN: Record<string, number> = {
  H: 2.20, He: 0.00,
  Li: 0.98, Be: 1.57, B: 2.04, C: 2.55, N: 3.04, O: 3.44, F: 3.98, Ne: 0.00,
  Na: 0.93, Mg: 1.31, Al: 1.61, Si: 1.90, P: 2.19, S: 2.58, Cl: 3.16, Ar: 0.00,
  K: 0.82, Ca: 1.00, Sc: 1.36, Ti: 1.54, V: 1.63, Cr: 1.66, Mn: 1.55, Fe: 1.83,
  Co: 1.88, Ni: 1.91, Cu: 1.90, Zn: 1.65, Ga: 1.81, Ge: 2.01, As: 2.18, Se: 2.55,
  Br: 2.96, Kr: 3.00,
  Rb: 0.82, Sr: 0.95, Y: 1.22, Zr: 1.33, Nb: 1.60, Mo: 2.16, Tc: 1.90, Ru: 2.20,
  Rh: 2.28, Pd: 2.20, Ag: 1.93, Cd: 1.69, In: 1.78, Sn: 1.96, Sb: 2.05, Te: 2.10,
  I: 2.66, Xe: 2.60,
  Cs: 0.79, Ba: 0.89,
  La: 1.10, Ce: 1.12, Pr: 1.13, Nd: 1.14, Pm: 1.13, Sm: 1.17, Eu: 1.20, Gd: 1.20,
  Tb: 1.20, Dy: 1.22, Ho: 1.23, Er: 1.24, Tm: 1.25, Yb: 1.10, Lu: 1.27,
  Hf: 1.30, Ta: 1.50, W: 2.36, Re: 1.90, Os: 2.20, Ir: 2.20, Pt: 2.28, Au: 2.54,
  Hg: 2.00, Tl: 1.62, Pb: 2.33, Bi: 2.02, Po: 2.00, At: 2.20, Rn: 2.20,
  Fr: 0.70, Ra: 0.90,
  Ac: 1.10, Th: 1.30, Pa: 1.50, U: 1.38, Np: 1.36, Pu: 1.28, Am: 1.13, Cm: 1.28,
  Bk: 1.30, Cf: 1.30, Es: 1.30, Fm: 1.30, Md: 1.30, No: 1.30, Lr: 1.30,
  Rf: 0.00, Db: 0.00, Sg: 0.00, Bh: 0.00, Hs: 0.00, Mt: 0.00, Ds: 0.00, Rg: 0.00,
  Cn: 0.00, Nh: 0.00, Fl: 0.00, Mc: 0.00, Lv: 0.00, Ts: 0.00, Og: 0.00,
};

/** Covalent radii in Ångströms */
export const COVALENT_RADII: Record<string, number> = {
  H: 0.31, He: 0.28, Li: 1.28, Be: 0.96, B: 0.84, C: 0.76, N: 0.71, O: 0.66, F: 0.57,
  Na: 1.66, Mg: 1.41, Al: 1.21, Si: 1.11, P: 1.07, S: 1.05, Cl: 1.02,
  K: 2.03, Ca: 1.76, Fe: 1.32, Cu: 1.32, Zn: 1.22, Br: 1.20, Ag: 1.45, I: 1.39,
  Ba: 2.15, Pb: 1.46, Sn: 1.39, Ni: 1.24, Co: 1.26, Mn: 1.39, Cr: 1.39, Pt: 1.36,
};

/** van der Waals radii in Ångströms */
export const VDW_RADII: Record<string, number> = {
  H: 1.20, He: 1.40, Li: 1.82, Be: 1.53, B: 1.92, C: 1.70, N: 1.55, O: 1.52, F: 1.47,
  Na: 2.27, Mg: 1.73, Al: 1.84, Si: 2.10, P: 1.80, S: 1.80, Cl: 1.75,
  K: 2.75, Ca: 2.31, Fe: 2.00, Cu: 1.40, Zn: 1.39, Br: 1.85, Ag: 1.72, I: 1.98,
  Ba: 2.68, Pb: 2.02, Sn: 2.17, Ni: 1.63, Co: 2.00, Pt: 1.75,
};

/** Standard CPK visual colors */
export const CPK_COLORS: Record<string, string> = {
  H: '#e8edf2', C: '#3d4550', N: '#3560b8', O: '#c9342b', F: '#55ab48',
  Cl: '#389e47', Br: '#8c3222', I: '#6e2882', S: '#c7aa24', P: '#d47420',
  B: '#c9887a', Si: '#a8906e', Na: '#6b4ca8', K: '#7c4ab0', Li: '#8c69b5',
  Ca: '#479458', Mg: '#458f48', Fe: '#995533', Cu: '#b56c3b', Zn: '#788494',
  Ag: '#b8c0c8', Al: '#96a0ab',
};

function clampVal(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function norm3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-9) return { x: 0, y: 1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function addAtom(list: MoleculeAtom3D[], element: string, x: number, y: number, z: number): number {
  const index = list.length;
  list.push({ index, element, x, y, z });
  return index;
}

function addLonePair(list: MoleculeLonePair3D[], atomIndex: number, dx: number, dy: number, dz: number): void {
  const n = norm3({ x: dx, y: dy, z: dz });
  list.push({ atomIndex, dirX: n.x, dirY: n.y, dirZ: n.z });
}

function centerMolecule(atoms: MoleculeAtom3D[]): MoleculeAtom3D[] {
  if (atoms.length === 0) return atoms;
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const a of atoms) {
    sx += a.x;
    sy += a.y;
    sz += a.z;
  }
  const cx = sx / atoms.length;
  const cy = sy / atoms.length;
  const cz = sz / atoms.length;
  return atoms.map((a) => ({
    ...a,
    x: Number((a.x - cx).toFixed(4)),
    y: Number((a.y - cy).toFixed(4)),
    z: Number((a.z - cz).toFixed(4)),
  }));
}

function tetrahedralDirs(): Vec3[] {
  const s = 1 / Math.sqrt(3);
  return [
    { x: s, y: s, z: s },
    { x: s, y: -s, z: -s },
    { x: -s, y: s, z: -s },
    { x: -s, y: -s, z: s },
  ];
}

function makeCurated(
  smiles: string,
  aliases: string[],
  name: string,
  formula: string,
  vseprGeometry: string,
  hybridization: string,
  atoms: MoleculeAtom3D[],
  bonds: MoleculeBond3D[],
  lonePairs: MoleculeLonePair3D[]
): CuratedMolecule3D {
  return {
    smiles,
    aliases,
    name,
    formula,
    vseprGeometry,
    hybridization,
    atoms: centerMolecule(atoms),
    bonds,
    lonePairs,
  };
}

function buildWater(): CuratedMolecule3D {
  const d = 0.9584;
  const half = (104.5 * Math.PI) / 360;
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'O', 0, 0, 0);
  addAtom(atoms, 'H', d * Math.sin(half), -d * Math.cos(half), 0);
  addAtom(atoms, 'H', -d * Math.sin(half), -d * Math.cos(half), 0);
  addLonePair(lps, 0, 0, 0.58, 0.81);
  addLonePair(lps, 0, 0, 0.58, -0.81);
  return makeCurated('O', ['H2O', 'water'], 'Water', 'H₂O', 'Bent (104.5°)', 'sp³', atoms, [
    { a: 0, b: 1, order: 1 },
    { a: 0, b: 2, order: 1 },
  ], lps);
}

function buildAmmonia(): CuratedMolecule3D {
  const d = 1.012;
  // H-N-H = 107.0° -> angle of each N-H bond from -y axis = 68.1°
  const tilt = (68.1 * Math.PI) / 180;
  const r = d * Math.sin(tilt);
  const y = -d * Math.cos(tilt);
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'N', 0, 0, 0);
  for (let i = 0; i < 3; i++) {
    const phi = (i * 2 * Math.PI) / 3;
    addAtom(atoms, 'H', r * Math.cos(phi), y, r * Math.sin(phi));
  }
  addLonePair(lps, 0, 0, 1, 0);
  return makeCurated('N', ['NH3', 'ammonia'], 'Ammonia', 'NH₃', 'Trigonal Pyramidal (107.0°)', 'sp³', atoms, [
    { a: 0, b: 1, order: 1 },
    { a: 0, b: 2, order: 1 },
    { a: 0, b: 3, order: 1 },
  ], lps);
}

function buildDiatomicHydrogenHalide(
  smiles: string,
  aliases: string[],
  name: string,
  formula: string,
  hal: 'F' | 'Cl' | 'Br' | 'I',
  bondLen: number
): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'H', -bondLen / 2, 0, 0);
  addAtom(atoms, hal, bondLen / 2, 0, 0);
  for (let i = 0; i < 3; i++) {
    const phi = (i * 2 * Math.PI) / 3;
    addLonePair(lps, 1, 0.35, 0.94 * Math.cos(phi), 0.94 * Math.sin(phi));
  }
  return makeCurated(smiles, aliases, name, formula, 'Linear (180°)', 'sp³', atoms, [{ a: 0, b: 1, order: 1 }], lps);
}

function buildTetrahedralSym(
  smiles: string,
  aliases: string[],
  name: string,
  formula: string,
  center: string,
  substituents: [string, string, string, string],
  bondLengths: [number, number, number, number]
): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  const dirs = tetrahedralDirs();
  addAtom(atoms, center, 0, 0, 0);
  const bonds: MoleculeBond3D[] = [];
  for (let i = 0; i < 4; i++) {
    const d = dirs[i]!;
    const el = substituents[i]!;
    const bl = bondLengths[i]!;
    const idx = addAtom(atoms, el, d.x * bl, d.y * bl, d.z * bl);
    bonds.push({ a: 0, b: idx, order: 1 });
    if (el === 'Cl' || el === 'F' || el === 'Br') {
      // Three lone pairs roughly away from bond axis
      const ref: Vec3 = Math.abs(d.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
      const u = norm3({
        x: d.y * ref.z - d.z * ref.y,
        y: d.z * ref.x - d.x * ref.z,
        z: d.x * ref.y - d.y * ref.x,
      });
      const v = norm3({
        x: d.y * u.z - d.z * u.y,
        y: d.z * u.x - d.x * u.z,
        z: d.x * u.y - d.y * u.x,
      });
      for (let j = 0; j < 3; j++) {
        const ang = (j * 2 * Math.PI) / 3;
        addLonePair(
          lps,
          idx,
          d.x * 0.35 + (u.x * Math.cos(ang) + v.x * Math.sin(ang)) * 0.94,
          d.y * 0.35 + (u.y * Math.cos(ang) + v.y * Math.sin(ang)) * 0.94,
          d.z * 0.35 + (u.z * Math.cos(ang) + v.z * Math.sin(ang)) * 0.94
        );
      }
    }
  }
  return makeCurated(smiles, aliases, name, formula, 'Tetrahedral (109.5°)', 'sp³', atoms, bonds, lps);
}

function buildCO2(): CuratedMolecule3D {
  const d = 1.16;
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'C', 0, 0, 0);
  addAtom(atoms, 'O', -d, 0, 0);
  addAtom(atoms, 'O', d, 0, 0);
  addLonePair(lps, 1, -0.5, 0.866, 0);
  addLonePair(lps, 1, -0.5, -0.866, 0);
  addLonePair(lps, 2, 0.5, 0.866, 0);
  addLonePair(lps, 2, 0.5, -0.866, 0);
  return makeCurated('O=C=O', ['C(=O)=O', 'CO2'], 'Carbon Dioxide', 'CO₂', 'Linear (180°)', 'sp', atoms, [
    { a: 0, b: 1, order: 2 },
    { a: 0, b: 2, order: 2 },
  ], lps);
}

function buildBF3(): CuratedMolecule3D {
  const d = 1.31;
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'B', 0, 0, 0);
  const bonds: MoleculeBond3D[] = [];
  for (let i = 0; i < 3; i++) {
    const phi = (i * 2 * Math.PI) / 3;
    const dx = Math.cos(phi);
    const dy = Math.sin(phi);
    const idx = addAtom(atoms, 'F', d * dx, d * dy, 0);
    bonds.push({ a: 0, b: idx, order: 1 });
    addLonePair(lps, idx, dx * 0.5 - dy * 0.866, dy * 0.5 + dx * 0.866, 0);
    addLonePair(lps, idx, dx * 0.5 + dy * 0.866, dy * 0.5 - dx * 0.866, 0);
    addLonePair(lps, idx, dx * 0.5, dy * 0.5, 0.866);
  }
  return makeCurated('FB(F)F', ['B(F)(F)F', 'BF3'], 'Boron Trifluoride', 'BF₃', 'Trigonal Planar (120°)', 'sp²', atoms, bonds, lps);
}

function buildSF6(): CuratedMolecule3D {
  const d = 1.56;
  const atoms: MoleculeAtom3D[] = [];
  addAtom(atoms, 'S', 0, 0, 0);
  const axes: Vec3[] = [
    { x: 1, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: -1, z: 0 },
    { x: 0, y: 0, z: 1 },
    { x: 0, y: 0, z: -1 },
  ];
  const bonds: MoleculeBond3D[] = axes.map((ax) => ({
    a: 0,
    b: addAtom(atoms, 'F', ax.x * d, ax.y * d, ax.z * d),
    order: 1,
  }));
  return makeCurated('FS(F)(F)(F)(F)F', ['SF6'], 'Sulfur Hexafluoride', 'SF₆', 'Octahedral (90°)', 'sp³d²', atoms, bonds, []);
}

function buildSO2(): CuratedMolecule3D {
  const d = 1.43;
  const half = (119 * Math.PI) / 360;
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'S', 0, 0, 0);
  addAtom(atoms, 'O', d * Math.sin(half), -d * Math.cos(half), 0);
  addAtom(atoms, 'O', -d * Math.sin(half), -d * Math.cos(half), 0);
  addLonePair(lps, 0, 0, 1, 0);
  addLonePair(lps, 1, 0.9, -0.4, 0.2);
  addLonePair(lps, 2, -0.9, -0.4, 0.2);
  return makeCurated('O=S=O', ['SO2'], 'Sulfur Dioxide', 'SO₂', 'Bent (119°)', 'sp²', atoms, [
    { a: 0, b: 1, order: 2 },
    { a: 0, b: 2, order: 2 },
  ], lps);
}

function buildH2S(): CuratedMolecule3D {
  const d = 1.34;
  const half = (92.1 * Math.PI) / 360;
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'S', 0, 0, 0);
  addAtom(atoms, 'H', d * Math.sin(half), -d * Math.cos(half), 0);
  addAtom(atoms, 'H', -d * Math.sin(half), -d * Math.cos(half), 0);
  addLonePair(lps, 0, 0, 0.58, 0.81);
  addLonePair(lps, 0, 0, 0.58, -0.81);
  return makeCurated('S', ['H2S'], 'Hydrogen Sulfide', 'H₂S', 'Bent (92.1°)', 'sp³', atoms, [
    { a: 0, b: 1, order: 1 },
    { a: 0, b: 2, order: 1 },
  ], lps);
}

function buildFormaldehyde(): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'C', 0, 0, 0);
  addAtom(atoms, 'O', 0, 1.21, 0);
  addAtom(atoms, 'H', 0.95, -0.55, 0);
  addAtom(atoms, 'H', -0.95, -0.55, 0);
  addLonePair(lps, 1, 0.866, 0.5, 0);
  addLonePair(lps, 1, -0.866, 0.5, 0);
  return makeCurated('C=O', ['CH2O', 'H2CO', 'formaldehyde'], 'Formaldehyde', 'CH₂O', 'Trigonal Planar (120°)', 'sp²', atoms, [
    { a: 0, b: 1, order: 2 },
    { a: 0, b: 2, order: 1 },
    { a: 0, b: 3, order: 1 },
  ], lps);
}

function buildEthanol(): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'C', -1.24, -0.22, 0);
  addAtom(atoms, 'C', 0.02, 0.56, 0);
  addAtom(atoms, 'O', 1.15, -0.28, 0);
  // H on O
  addAtom(atoms, 'H', 1.93, 0.27, 0);
  // H on C1 (methyl)
  addAtom(atoms, 'H', -2.1, 0.44, 0);
  addAtom(atoms, 'H', -1.29, -0.84, 0.89);
  addAtom(atoms, 'H', -1.29, -0.84, -0.89);
  // H on C2 (methylene)
  addAtom(atoms, 'H', 0.06, 1.18, 0.89);
  addAtom(atoms, 'H', 0.06, 1.18, -0.89);
  addLonePair(lps, 2, 0.2, -0.55, 0.81);
  addLonePair(lps, 2, 0.2, -0.55, -0.81);
  return makeCurated('CCO', ['C2H5OH', 'ethanol'], 'Ethanol', 'C₂H₅OH', 'Tetrahedral / Bent', 'sp³', atoms, [
    { a: 0, b: 1, order: 1 },
    { a: 1, b: 2, order: 1 },
    { a: 2, b: 3, order: 1 },
    { a: 0, b: 4, order: 1 },
    { a: 0, b: 5, order: 1 },
    { a: 0, b: 6, order: 1 },
    { a: 1, b: 7, order: 1 },
    { a: 1, b: 8, order: 1 },
  ], lps);
}

function buildAcetone(): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'C', 0, 0.12, 0);
  addAtom(atoms, 'O', 0, 1.34, 0);
  addAtom(atoms, 'C', -1.29, -0.62, 0);
  addAtom(atoms, 'C', 1.29, -0.62, 0);
  // Methyl hydrogens
  addAtom(atoms, 'H', -2.14, 0.06, 0);
  addAtom(atoms, 'H', -1.32, -1.25, 0.89);
  addAtom(atoms, 'H', -1.32, -1.25, -0.89);
  addAtom(atoms, 'H', 2.14, 0.06, 0);
  addAtom(atoms, 'H', 1.32, -1.25, 0.89);
  addAtom(atoms, 'H', 1.32, -1.25, -0.89);
  addLonePair(lps, 1, 0.866, 0.5, 0);
  addLonePair(lps, 1, -0.866, 0.5, 0);
  return makeCurated('CC(=O)C', ['CH3COCH3', 'acetone'], 'Acetone', 'C₃H₆O', 'Trigonal Planar / Tetrahedral', 'sp² / sp³', atoms, [
    { a: 0, b: 1, order: 2 },
    { a: 0, b: 2, order: 1 },
    { a: 0, b: 3, order: 1 },
    { a: 2, b: 4, order: 1 },
    { a: 2, b: 5, order: 1 },
    { a: 2, b: 6, order: 1 },
    { a: 3, b: 7, order: 1 },
    { a: 3, b: 8, order: 1 },
    { a: 3, b: 9, order: 1 },
  ], lps);
}

function buildAceticAcid(): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'C', -1.25, -0.08, 0);
  addAtom(atoms, 'C', 0.14, 0.1, 0);
  addAtom(atoms, 'O', 0.62, 1.22, 0);
  addAtom(atoms, 'O', 0.89, -1.03, 0);
  addAtom(atoms, 'H', 1.82, -0.78, 0);
  addAtom(atoms, 'H', -1.8, 0.85, 0);
  addAtom(atoms, 'H', -1.5, -0.66, 0.89);
  addAtom(atoms, 'H', -1.5, -0.66, -0.89);
  addLonePair(lps, 2, 0.9, 0.4, 0);
  addLonePair(lps, 2, -0.4, 0.9, 0);
  addLonePair(lps, 3, 0.0, -0.55, 0.83);
  addLonePair(lps, 3, 0.0, -0.55, -0.83);
  return makeCurated('CC(=O)O', ['CH3COOH', 'acetic_acid'], 'Acetic Acid', 'CH₃COOH', 'Trigonal Planar / Bent', 'sp² / sp³', atoms, [
    { a: 0, b: 1, order: 1 },
    { a: 1, b: 2, order: 2 },
    { a: 1, b: 3, order: 1 },
    { a: 3, b: 4, order: 1 },
    { a: 0, b: 5, order: 1 },
    { a: 0, b: 6, order: 1 },
    { a: 0, b: 7, order: 1 },
  ], lps);
}

function buildAcetonitrile(): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'N', 1.82, 0, 0);
  addAtom(atoms, 'C', 0.67, 0, 0);
  addAtom(atoms, 'C', -0.79, 0, 0);
  for (let i = 0; i < 3; i++) {
    const phi = (i * 2 * Math.PI) / 3;
    addAtom(atoms, 'H', -1.16, 1.02 * Math.cos(phi), 1.02 * Math.sin(phi));
  }
  addLonePair(lps, 0, 1, 0, 0);
  return makeCurated('CC#N', ['CH3CN', 'acetonitrile'], 'Acetonitrile', 'CH₃CN', 'Linear / Tetrahedral', 'sp / sp³', atoms, [
    { a: 0, b: 1, order: 3 },
    { a: 1, b: 2, order: 1 },
    { a: 2, b: 3, order: 1 },
    { a: 2, b: 4, order: 1 },
    { a: 2, b: 5, order: 1 },
  ], lps);
}

function buildDCE(cis: boolean): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  addAtom(atoms, 'C', -0.67, 0, 0);
  addAtom(atoms, 'C', 0.67, 0, 0);
  const cCl = 1.73;
  const cH = 1.08;
  const cos60 = 0.5;
  const sin60 = Math.sqrt(3) / 2;
  addAtom(atoms, 'Cl', -0.67 - cCl * cos60, cCl * sin60, 0);
  addAtom(atoms, 'H', -0.67 - cH * cos60, -cH * sin60, 0);
  if (cis) {
    addAtom(atoms, 'Cl', 0.67 + cCl * cos60, cCl * sin60, 0);
    addAtom(atoms, 'H', 0.67 + cH * cos60, -cH * sin60, 0);
  } else {
    addAtom(atoms, 'Cl', 0.67 + cCl * cos60, -cCl * sin60, 0);
    addAtom(atoms, 'H', 0.67 + cH * cos60, cH * sin60, 0);
  }
  addLonePair(lps, 2, -0.5, 0.866, 0);
  addLonePair(lps, 4, 0.5, cis ? 0.866 : -0.866, 0);
  return makeCurated(
    cis ? 'Cl/C=C\\Cl' : 'Cl/C=C/Cl',
    cis ? ['cis-dce', 'cis-1,2-dce', 'Cl/C=C\\\\Cl'] : ['trans-dce', 'trans-1,2-dce'],
    cis ? 'cis-1,2-Dichloroethene' : 'trans-1,2-Dichloroethene',
    'C₂H₂Cl₂',
    'Trigonal Planar (120°)',
    'sp²',
    atoms,
    [
      { a: 0, b: 1, order: 2 },
      { a: 0, b: 2, order: 1 },
      { a: 0, b: 3, order: 1 },
      { a: 1, b: 4, order: 1 },
      { a: 1, b: 5, order: 1 },
    ],
    lps
  );
}

function buildBenzene(): CuratedMolecule3D {
  const rC = 1.39;
  const rH = 2.47;
  const atoms: MoleculeAtom3D[] = [];
  const bonds: MoleculeBond3D[] = [];
  for (let i = 0; i < 6; i++) {
    const phi = (i * Math.PI) / 3;
    addAtom(atoms, 'C', rC * Math.cos(phi), rC * Math.sin(phi), 0);
  }
  for (let i = 0; i < 6; i++) {
    const phi = (i * Math.PI) / 3;
    const hIdx = addAtom(atoms, 'H', rH * Math.cos(phi), rH * Math.sin(phi), 0);
    bonds.push({ a: i, b: (i + 1) % 6, order: i % 2 === 0 ? 2 : 1 });
    bonds.push({ a: i, b: hIdx, order: 1 });
  }
  return makeCurated('c1ccccc1', ['C1=CC=CC=C1', 'C6H6', 'benzene'], 'Benzene', 'C₆H₆', 'Planar Aromatic (120°)', 'sp²', atoms, bonds, []);
}

function buildHexane(): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const bonds: MoleculeBond3D[] = [];
  const stepX = 1.26;
  const stepY = 0.87;
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * stepX;
    const y = i % 2 === 0 ? -stepY * 0.5 : stepY * 0.5;
    addAtom(atoms, 'C', x, y, 0);
    if (i > 0) bonds.push({ a: i - 1, b: i, order: 1 });
  }
  // Add explicit hydrogens
  for (let i = 0; i < 6; i++) {
    const c = atoms[i]!;
    const signY = i % 2 === 0 ? -1 : 1;
    const h1 = addAtom(atoms, 'H', c.x, c.y + signY * 0.63, 0.89);
    const h2 = addAtom(atoms, 'H', c.x, c.y + signY * 0.63, -0.89);
    bonds.push({ a: i, b: h1, order: 1 }, { a: i, b: h2, order: 1 });
    if (i === 0) {
      bonds.push({ a: i, b: addAtom(atoms, 'H', c.x - 1.02, c.y + 0.35, 0), order: 1 });
    } else if (i === 5) {
      bonds.push({ a: i, b: addAtom(atoms, 'H', c.x + 1.02, c.y - 0.35, 0), order: 1 });
    }
  }
  return makeCurated('CCCCCC', ['C6H14', 'hexane'], 'n-Hexane', 'C₆H₁₄', 'Tetrahedral Chain (109.5°)', 'sp³', atoms, bonds, []);
}

function buildLuminol(): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const bonds: MoleculeBond3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  const r = 1.39;
  // Benzene ring (indices 0..5)
  for (let i = 0; i < 6; i++) {
    const phi = (i * Math.PI) / 3;
    addAtom(atoms, 'C', -1.2 + r * Math.cos(phi), r * Math.sin(phi), 0);
    bonds.push({ a: i, b: (i + 1) % 6, order: i % 2 === 0 ? 2 : 1 });
  }
  // Fused phthalazine-dione ring attached to C0 (top-right) and C5 (bottom-right)
  const cTop = addAtom(atoms, 'C', 0.9, 1.4, 0);
  const nTop = addAtom(atoms, 'N', 2.1, 0.72, 0);
  const nBot = addAtom(atoms, 'N', 2.1, -0.72, 0);
  const cBot = addAtom(atoms, 'C', 0.9, -1.4, 0);
  const oTop = addAtom(atoms, 'O', 0.9, 2.62, 0);
  const oBot = addAtom(atoms, 'O', 0.9, -2.62, 0);
  const nAmi = addAtom(atoms, 'N', -1.2 + r * Math.cos((2 * Math.PI) / 3) - 0.7, r * Math.sin((2 * Math.PI) / 3) + 1.2, 0);
  bonds.push(
    { a: 1, b: cTop, order: 1 },
    { a: cTop, b: nTop, order: 1 },
    { a: nTop, b: nBot, order: 1 },
    { a: nBot, b: cBot, order: 1 },
    { a: cBot, b: 0, order: 1 },
    { a: cTop, b: oTop, order: 2 },
    { a: cBot, b: oBot, order: 2 },
    { a: 2, b: nAmi, order: 1 }
  );
  // Explicit H atoms
  const hNTop = addAtom(atoms, 'H', 2.98, 1.22, 0);
  const hNBot = addAtom(atoms, 'H', 2.98, -1.22, 0);
  const hAmi1 = addAtom(atoms, 'H', atoms[nAmi]!.x - 0.85, atoms[nAmi]!.y + 0.35, 0.35);
  const hAmi2 = addAtom(atoms, 'H', atoms[nAmi]!.x - 0.25, atoms[nAmi]!.y + 0.9, -0.35);
  bonds.push(
    { a: nTop, b: hNTop, order: 1 },
    { a: nBot, b: hNBot, order: 1 },
    { a: nAmi, b: hAmi1, order: 1 },
    { a: nAmi, b: hAmi2, order: 1 }
  );
  for (const ci of [3, 4, 5]) {
    const c = atoms[ci]!;
    const out = norm3({ x: c.x + 1.2, y: c.y, z: 0 });
    bonds.push({ a: ci, b: addAtom(atoms, 'H', c.x + out.x * 1.08, c.y + out.y * 1.08, 0), order: 1 });
  }
  addLonePair(lps, oTop, 0.5, 0.86, 0);
  addLonePair(lps, oBot, 0.5, -0.86, 0);
  addLonePair(lps, nAmi, 0, 0, 1);
  return makeCurated(
    'Nc1cccc2c1C(=O)NNC2=O',
    ['C1=CC2=C(C(=C1)N)C(=O)NNC2=O', 'luminol'],
    'Luminol',
    'C₈H₇N₃O₂',
    'Planar Aromatic',
    'sp²',
    atoms,
    bonds,
    lps
  );
}

function buildGlucose(): CuratedMolecule3D {
  const atoms: MoleculeAtom3D[] = [];
  const bonds: MoleculeBond3D[] = [];
  const lps: MoleculeLonePair3D[] = [];
  // Chair-like pyranose ring (O5 at 0, C1..C5 at 1..5)
  addAtom(atoms, 'O', 0.0, 0.65, -0.95);
  addAtom(atoms, 'C', 1.22, 0.15, -0.65);
  addAtom(atoms, 'C', 1.18, -0.35, 0.78);
  addAtom(atoms, 'C', -0.05, 0.18, 1.48);
  addAtom(atoms, 'C', -1.25, -0.32, 0.72);
  addAtom(atoms, 'C', -1.16, 0.25, -0.68);
  for (let i = 0; i < 6; i++) {
    bonds.push({ a: i, b: (i + 1) % 6, order: 1 });
  }
  // OH groups on C1..C4 and CH2OH on C5
  const ohTargets: Array<[number, number, number, number]> = [
    [1, 2.15, -0.58, -1.28],
    [2, 2.34, -0.02, 1.54],
    [3, -0.08, -0.32, 2.82],
    [4, -2.4, 0.15, 1.4],
  ];
  for (const [ci, ox, oy, oz] of ohTargets) {
    const oIdx = addAtom(atoms, 'O', ox, oy, oz);
    bonds.push({ a: ci, b: oIdx, order: 1 });
    const dir = norm3({ x: ox, y: oy + 0.5, z: oz });
    const hIdx = addAtom(atoms, 'H', ox + dir.x * 0.96, oy + dir.y * 0.96, oz + dir.z * 0.96);
    bonds.push({ a: oIdx, b: hIdx, order: 1 });
    addLonePair(lps, oIdx, dir.z, -0.6, -dir.x);
  }
  const c6 = addAtom(atoms, 'C', -2.35, -0.15, -1.55);
  const o6 = addAtom(atoms, 'O', -2.28, 0.35, -2.86);
  const ho6 = addAtom(atoms, 'H', -3.02, 0.0, -3.35);
  bonds.push({ a: 5, b: c6, order: 1 }, { a: c6, b: o6, order: 1 }, { a: o6, b: ho6, order: 1 });
  bonds.push(
    { a: c6, b: addAtom(atoms, 'H', -2.4, -1.24, -1.55), order: 1 },
    { a: c6, b: addAtom(atoms, 'H', -3.26, 0.25, -1.1), order: 1 }
  );
  // Ring C-H hydrogens
  for (const ci of [1, 2, 3, 4, 5]) {
    const c = atoms[ci]!;
    bonds.push({ a: ci, b: addAtom(atoms, 'H', c.x, c.y + (ci % 2 === 0 ? -1.06 : 1.06), c.z), order: 1 });
  }
  addLonePair(lps, 0, 0, 0.9, -0.4);
  return makeCurated(
    'OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O',
    ['C(C1C(C(C(C(O1)O)O)O)O)O', 'glucose', 'C6H12O6'],
    'D-Glucose',
    'C₆H₁₂O₆',
    'Chair Pyranose (109.5°)',
    'sp³',
    atoms,
    bonds,
    lps
  );
}

export const CURATED_MOLECULES: CuratedMolecule3D[] = [
  buildWater(),
  buildAmmonia(),
  buildDiatomicHydrogenHalide('F', ['HF', '[H]F'], 'Hydrogen Fluoride', 'HF', 'F', 0.917),
  buildDiatomicHydrogenHalide('Cl', ['HCl', '[H]Cl'], 'Hydrogen Chloride', 'HCl', 'Cl', 1.275),
  buildTetrahedralSym('ClC(Cl)Cl', ['C(Cl)(Cl)Cl', 'CHCl3', 'chloroform'], 'Chloroform', 'CHCl₃', 'C', ['H', 'Cl', 'Cl', 'Cl'], [1.09, 1.77, 1.77, 1.77]),
  buildTetrahedralSym('ClCCl', ['C(Cl)Cl', 'CH2Cl2', 'dcm'], 'Dichloromethane', 'CH₂Cl₂', 'C', ['H', 'H', 'Cl', 'Cl'], [1.09, 1.09, 1.77, 1.77]),
  buildEthanol(),
  buildAcetone(),
  buildAceticAcid(),
  buildSO2(),
  buildH2S(),
  buildFormaldehyde(),
  buildAcetonitrile(),
  buildDCE(true),
  buildLuminol(),
  buildGlucose(),
  buildCO2(),
  buildTetrahedralSym('C', ['CH4', 'methane'], 'Methane', 'CH₄', 'C', ['H', 'H', 'H', 'H'], [1.09, 1.09, 1.09, 1.09]),
  buildTetrahedralSym('ClC(Cl)(Cl)Cl', ['C(Cl)(Cl)(Cl)Cl', 'CCl4', 'carbon_tetrachloride'], 'Carbon Tetrachloride', 'CCl₄', 'C', ['Cl', 'Cl', 'Cl', 'Cl'], [1.77, 1.77, 1.77, 1.77]),
  buildBF3(),
  buildSF6(),
  buildBenzene(),
  buildHexane(),
  buildDCE(false),
];

function normalizeKey(s: string): string {
  return s.trim().replace(/\s+/g, '').replace(/\\\\/g, '\\');
}

const CURATED_LOOKUP = new Map<string, CuratedMolecule3D>();
for (const mol of CURATED_MOLECULES) {
  CURATED_LOOKUP.set(normalizeKey(mol.smiles), mol);
  CURATED_LOOKUP.set(normalizeKey(mol.smiles).toLowerCase(), mol);
  for (const al of mol.aliases) {
    CURATED_LOOKUP.set(normalizeKey(al), mol);
    CURATED_LOOKUP.set(normalizeKey(al).toLowerCase(), mol);
  }
}

const TARGET_VALENCE: Record<string, number> = {
  C: 4, N: 3, O: 2, S: 2, P: 3, B: 3, Si: 4, F: 1, Cl: 1, Br: 1, I: 1,
};

const TWO_LETTER_ELEMENTS = new Set([
  'Cl', 'Br', 'Si', 'Na', 'Li', 'Mg', 'Al', 'Ca', 'Fe', 'Cu', 'Zn', 'Ag', 'Ba', 'Pb', 'Sn', 'Ni', 'Co', 'Mn', 'Cr', 'Pt', 'He', 'Ne', 'Ar', 'Kr', 'Xe',
]);

function formatHillFormula(atoms: MoleculeAtom3D[]): string {
  const counts = new Map<string, number>();
  for (const a of atoms) {
    counts.set(a.element, (counts.get(a.element) ?? 0) + 1);
  }
  const keys = Array.from(counts.keys()).sort((a, b) => {
    if (a === 'C') return -1;
    if (b === 'C') return 1;
    if (a === 'H') return -1;
    if (b === 'H') return 1;
    return a.localeCompare(b);
  });
  return keys.map((k) => {
    const n = counts.get(k) ?? 0;
    return n > 1 ? `${k}${n}` : k;
  }).join('');
}

/**
 * Generates a clean hydrogen-completed 3D molecule for any SMILES string.
 * Uses curated exact experimental geometries first, then a resilient 3D valence builder.
 */
export function build3DMolecule(smilesInput: string): BuiltMolecule3D {
  const raw = (smilesInput ?? '').trim();
  if (!raw) {
    const w = buildWater();
    return {
      atoms: w.atoms.map((a) => ({ ...a })),
      bonds: w.bonds.map((b) => ({ ...b })),
      lonePairs: w.lonePairs.map((lp) => ({ ...lp })),
      name: w.name,
      formula: w.formula,
      vseprGeometry: w.vseprGeometry,
      hybridization: w.hybridization,
      source: 'curated',
    };
  }

  const exact = CURATED_LOOKUP.get(normalizeKey(raw)) ?? CURATED_LOOKUP.get(normalizeKey(raw).toLowerCase());
  if (exact) {
    return {
      atoms: exact.atoms.map((a) => ({ ...a })),
      bonds: exact.bonds.map((b) => ({ ...b })),
      lonePairs: exact.lonePairs.map((lp) => ({ ...lp })),
      name: exact.name,
      formula: exact.formula,
      vseprGeometry: exact.vseprGeometry,
      hybridization: exact.hybridization,
      source: 'curated',
    };
  }

  // Fallback hydrogen-completing 3D SMILES valence parser
  const atoms: MoleculeAtom3D[] = [];
  const bonds: MoleculeBond3D[] = [];
  const lonePairs: MoleculeLonePair3D[] = [];
  const branchStack: number[] = [];
  const ringMap = new Map<string, number>();

  let prevIdx = -1;
  let pendingOrder: 1 | 2 | 3 = 1;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i]!;
    if (ch === ' ' || ch === '.' || ch === '[' || ch === ']' || ch === '@' || ch === '+' || ch === '/' || ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '(') {
      branchStack.push(prevIdx);
      i += 1;
      continue;
    }
    if (ch === ')') {
      const pop = branchStack.pop();
      if (pop !== undefined) prevIdx = pop;
      pendingOrder = 1;
      i += 1;
      continue;
    }
    if (ch === '=') {
      pendingOrder = 2;
      i += 1;
      continue;
    }
    if (ch === '#') {
      pendingOrder = 3;
      i += 1;
      continue;
    }
    if (ch === '-') {
      pendingOrder = 1;
      i += 1;
      continue;
    }
    if (ch >= '1' && ch <= '9') {
      const openIdx = ringMap.get(ch);
      if (openIdx === undefined) {
        ringMap.set(ch, prevIdx);
      } else if (prevIdx >= 0 && openIdx >= 0 && prevIdx !== openIdx) {
        bonds.push({ a: openIdx, b: prevIdx, order: pendingOrder });
        ringMap.delete(ch);
        pendingOrder = 1;
      }
      i += 1;
      continue;
    }

    let element: string | null = null;
    const pair = raw.slice(i, i + 2);
    if (pair.length === 2 && TWO_LETTER_ELEMENTS.has(pair)) {
      element = pair;
      i += 2;
    } else if (/^[A-Za-z]$/.test(ch)) {
      const upper = ch.toUpperCase();
      if (upper in PAULING_EN) {
        element = upper;
      }
      i += 1;
    } else {
      i += 1;
      continue;
    }

    if (!element) continue;

    // Place atom in 3D using deterministic tetrahedral / zig-zag geometry
    let x = 0;
    let y = 0;
    let z = 0;
    if (prevIdx >= 0) {
      const parent = atoms[prevIdx]!;
      const bl = (COVALENT_RADII[parent.element] ?? 0.76) + (COVALENT_RADII[element] ?? 0.76);
      const siblingCount = bonds.filter((b) => b.a === prevIdx || b.b === prevIdx).length;
      const angleBase = (atoms.length * 109.5 * Math.PI) / 180;
      const pitch = siblingCount === 0 ? (atoms.length % 2 === 0 ? 0.55 : -0.55) : (siblingCount % 2 === 0 ? 1.15 : -1.15);
      x = parent.x + bl * Math.cos(pitch);
      y = parent.y + bl * Math.sin(pitch) * Math.cos(angleBase * 0.45);
      z = parent.z + bl * Math.sin(pitch) * Math.sin(angleBase * 0.45);
    }

    const idx = addAtom(atoms, element, x, y, z);
    if (prevIdx >= 0) {
      bonds.push({ a: prevIdx, b: idx, order: pendingOrder });
    }
    prevIdx = idx;
    pendingOrder = 1;
  }

  if (atoms.length === 0) {
    const w = buildWater();
    return {
      atoms: w.atoms.map((a) => ({ ...a })),
      bonds: w.bonds.map((b) => ({ ...b })),
      lonePairs: w.lonePairs.map((lp) => ({ ...lp })),
      name: `Fallback (${raw})`,
      formula: w.formula,
      vseprGeometry: w.vseprGeometry,
      hybridization: w.hybridization,
      source: 'generated',
    };
  }

  // Complete explicit Hydrogens & lone pairs
  const heavyCount = atoms.length;
  for (let ai = 0; ai < heavyCount; ai++) {
    const atom = atoms[ai]!;
    const targetVal = TARGET_VALENCE[atom.element] ?? 0;
    const neighborDirs: Vec3[] = [];
    let currentOrder = 0;

    for (const b of bonds) {
      if (b.a === ai || b.b === ai) {
        currentOrder += b.order;
        const other = atoms[b.a === ai ? b.b : b.a]!;
        neighborDirs.push(norm3({ x: other.x - atom.x, y: other.y - atom.y, z: other.z - atom.z }));
      }
    }

    const missingH = Math.max(0, targetVal - currentOrder);
    const bl = (COVALENT_RADII[atom.element] ?? 0.76) + (COVALENT_RADII['H'] ?? 0.31);
    for (let hi = 0; hi < missingH; hi++) {
      // Point away from average neighbor vector with staggered spread
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (const nd of neighborDirs) {
        ax -= nd.x;
        ay -= nd.y;
        az -= nd.z;
      }
      const ang = (hi * 2 * Math.PI) / Math.max(1, missingH) + ai * 0.7;
      const dir = norm3({
        x: ax + 0.8 * Math.cos(ang),
        y: ay + 0.8 * Math.sin(ang),
        z: az + (hi % 2 === 0 ? 0.6 : -0.6),
      });
      const hIdx = addAtom(atoms, 'H', atom.x + dir.x * bl, atom.y + dir.y * bl, atom.z + dir.z * bl);
      bonds.push({ a: ai, b: hIdx, order: 1 });
      neighborDirs.push(dir);
    }

    // Add approximate VSEPR lone pairs on electronegative atoms
    const lpCount =
      atom.element === 'O' || atom.element === 'S'
        ? 2
        : atom.element === 'N' || atom.element === 'P'
          ? 1
          : atom.element === 'F' || atom.element === 'Cl' || atom.element === 'Br' || atom.element === 'I'
            ? 3
            : 0;
    for (let li = 0; li < lpCount; li++) {
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (const nd of neighborDirs) {
        ax -= nd.x;
        ay -= nd.y;
        az -= nd.z;
      }
      const ang = (li * 2 * Math.PI) / Math.max(1, lpCount);
      addLonePair(
        lonePairs,
        ai,
        ax + 0.55 * Math.cos(ang),
        ay + 0.55 * Math.sin(ang),
        az + (li % 2 === 0 ? 0.45 : -0.45)
      );
    }
  }

  return {
    atoms: centerMolecule(atoms),
    bonds,
    lonePairs,
    name: raw,
    formula: formatHillFormula(atoms),
    vseprGeometry: heavyCount === 1 ? 'Tetrahedral / Monatomic' : '3D Valence Model',
    hybridization: 'sp³ / mixed',
    source: 'generated',
  };
}

/**
 * Computes Pauling bond dipoles (δ+ → δ−), conserved partial charges (Σq = 0),
 * net molecular dipole vector in Debye, and polarity classification.
 */
export function computeMolecularDipole(
  atoms: MoleculeAtom3D[],
  bonds: MoleculeBond3D[],
  _lonePairs: MoleculeLonePair3D[] = []
): MolecularDipoleResult {
  const bondDipoles: BondDipole3D[] = [];
  const atomicCharges = new Array<number>(atoms.length).fill(0);

  let netX = 0;
  let netY = 0;
  let netZ = 0;
  let maxBondDebye = 0;

  for (let i = 0; i < bonds.length; i++) {
    const bond = bonds[i]!;
    const atomA = atoms[bond.a];
    const atomB = atoms[bond.b];
    if (!atomA || !atomB) continue;

    const enA = PAULING_EN[atomA.element] ?? 2.0;
    const enB = PAULING_EN[atomB.element] ?? 2.0;
    const deltaChi = Math.abs(enA - enB);
    const ionicCharacter = 1 - Math.exp(-0.25 * deltaChi * deltaChi);

    const dx = atomB.x - atomA.x;
    const dy = atomB.y - atomA.y;
    const dz = atomB.z - atomA.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-6) continue;

    // Direction always points from δ+ (lower EN) → δ− (higher EN)
    const fromIndex = enA <= enB ? bond.a : bond.b;
    const toIndex = enA <= enB ? bond.b : bond.a;
    const sign = enA <= enB ? 1 : -1;
    const dirX = (dx / dist) * sign;
    const dirY = (dy / dist) * sign;
    const dirZ = (dz / dist) * sign;

    // Textbook Pauling bond dipole μ = 4.8032 * d(Å) * ionicCharacter (Debye)
    const magnitudeDebye = 4.8032 * dist * ionicCharacter;
    const vx = dirX * magnitudeDebye;
    const vy = dirY * magnitudeDebye;
    const vz = dirZ * magnitudeDebye;

    netX += vx;
    netY += vy;
    netZ += vz;
    if (magnitudeDebye > maxBondDebye) maxBondDebye = magnitudeDebye;

    // Exact charge conservation: +q on δ+, −q on δ−
    const qTransfer = ionicCharacter * (0.5 + (bond.order - 1) * 0.1);
    atomicCharges[fromIndex] = (atomicCharges[fromIndex] ?? 0) + qTransfer;
    atomicCharges[toIndex] = (atomicCharges[toIndex] ?? 0) - qTransfer;

    bondDipoles.push({
      bondIndex: i,
      fromIndex,
      toIndex,
      deltaChi: Number(deltaChi.toFixed(3)),
      ionicCharacter: Number(ionicCharacter.toFixed(4)),
      magnitudeDebye: Number(magnitudeDebye.toFixed(4)),
      x: vx,
      y: vy,
      z: vz,
      midX: (atomA.x + atomB.x) * 0.5,
      midY: (atomA.y + atomB.y) * 0.5,
      midZ: (atomA.z + atomB.z) * 0.5,
      dirX,
      dirY,
      dirZ,
    });
  }

  const magnitudeDebye = Math.hypot(netX, netY, netZ);
  let classification: DipolePolarityClass = 'nonpolar';
  if (magnitudeDebye >= 0.45) {
    classification = 'polar';
  } else if (magnitudeDebye >= 0.12) {
    classification = 'weakly_polar';
  } else if (maxBondDebye >= 0.25) {
    classification = 'nonpolar_symmetric';
  }

  return {
    bondDipoles,
    atomicCharges,
    netDipole: {
      x: Number(netX.toFixed(4)),
      y: Number(netY.toFixed(4)),
      z: Number(netZ.toFixed(4)),
      magnitudeDebye: Number(magnitudeDebye.toFixed(4)),
    },
    maxBondDebye: Number(maxBondDebye.toFixed(4)),
    classification,
  };
}

/**
 * Samples normalized electrostatic potential V(r) ∈ [-1, 1].
 * Negative (red) = electron-rich δ−; Positive (blue) = electron-poor δ+.
 */
export function sampleElectrostaticPotential(
  point: Vec3,
  atoms: MoleculeAtom3D[],
  charges: number[]
): number {
  let v = 0;
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i]!;
    const q = charges[i] ?? 0;
    const dist = Math.max(0.35, Math.hypot(point.x - a.x, point.y - a.y, point.z - a.z));
    v += q / dist;
  }
  return clampVal(Math.tanh(v * 2.2), -1, 1);
}

function rotateVecByQuat(v: Vec3, q: Quat): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (!Number.isFinite(len) || len < 1e-9) {
    return { x: 0, y: 0, z: 0, w: 1 };
  }
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

/**
 * Steps a rigid molecular dipole rotating under torque τ = μ × E with damping and thermal kick.
 * Polar molecules lock into alignment (θ → 0°); symmetric nonpolar molecules feel zero torque.
 */
export function stepDipoleInElectricField(
  state: DipoleFieldState,
  netDipole: Vec3,
  eFieldVec: Vec3,
  temperatureK: number,
  dtRaw: number
): DipoleFieldStepResult {
  const dt = clampVal(dtRaw, 0, 0.1);
  const safeT = clampVal(temperatureK, 0, 1200);
  const q0 = normalizeQuat(state.quaternion);
  const worldDipole = rotateVecByQuat(netDipole, q0);

  // τ = μ × E
  const torque: Vec3 = {
    x: worldDipole.y * eFieldVec.z - worldDipole.z * eFieldVec.y,
    y: worldDipole.z * eFieldVec.x - worldDipole.x * eFieldVec.z,
    z: worldDipole.x * eFieldVec.y - worldDipole.y * eFieldVec.x,
  };
  const torqueMagnitude = Math.hypot(torque.x, torque.y, torque.z);

  // U = −μ · E
  const energy = -(
    worldDipole.x * eFieldVec.x +
    worldDipole.y * eFieldVec.y +
    worldDipole.z * eFieldVec.z
  );

  const muMag = Math.hypot(worldDipole.x, worldDipole.y, worldDipole.z);
  const eMag = Math.hypot(eFieldVec.x, eFieldVec.y, eFieldVec.z);

  // Rotational inertia & damping tuned for responsive 60 Hz interactive alignment
  const invInertia = 1.65;
  const damping = Math.exp(-3.4 * dt);

  // Small deterministic thermal Brownian kick (zero when temperatureK === 0)
  let thermalX = 0;
  let thermalY = 0;
  let thermalZ = 0;
  if (safeT > 0 && dt > 0) {
    const kickScale = Math.sqrt(safeT / 300) * 0.65 * Math.sqrt(dt);
    thermalX = (Math.random() - 0.5) * kickScale;
    thermalY = (Math.random() - 0.5) * kickScale;
    thermalZ = (Math.random() - 0.5) * kickScale;
  }

  const wx = (state.angularVelocity.x + torque.x * invInertia * dt) * damping + thermalX;
  const wy = (state.angularVelocity.y + torque.y * invInertia * dt) * damping + thermalY;
  const wz = (state.angularVelocity.z + torque.z * invInertia * dt) * damping + thermalZ;

  // Integrate unit quaternion: dq/dt = 0.5 * ω ⊗ q
  const halfDt = 0.5 * dt;
  const qNext = normalizeQuat({
    x: q0.x + halfDt * (wx * q0.w + wy * q0.z - wz * q0.y),
    y: q0.y + halfDt * (wy * q0.w + wz * q0.x - wx * q0.z),
    z: q0.z + halfDt * (wz * q0.w + wx * q0.y - wy * q0.x),
    w: q0.w + halfDt * (-wx * q0.x - wy * q0.y - wz * q0.z),
  });

  // Update alignment post-step for accurate live readout
  const postWorldDipole = rotateVecByQuat(netDipole, qNext);
  const postAngleDeg =
    muMag > 1e-4 && eMag > 1e-6
      ? (Math.acos(
          clampVal(
            (postWorldDipole.x * eFieldVec.x +
              postWorldDipole.y * eFieldVec.y +
              postWorldDipole.z * eFieldVec.z) /
              (muMag * eMag),
            -1,
            1
          )
        ) *
          180) /
        Math.PI
      : 0;

  return {
    state: {
      quaternion: qNext,
      angularVelocity: { x: wx, y: wy, z: wz },
    },
    worldDipole: postWorldDipole,
    torque,
    torqueMagnitude: Number(torqueMagnitude.toFixed(4)),
    energy: Number(energy.toFixed(4)),
    alignmentAngleDeg: Number(postAngleDeg.toFixed(2)),
  };
}

/** Measures Euclidean distance between two atoms in Ångströms. */
export function measureBondDistanceAngstrom(a: MoleculeAtom3D, b: MoleculeAtom3D): number {
  return Number(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z).toFixed(4));
}

/** Measures angle ∠A-Vertex-C in degrees (0..180°). */
export function measureBondAngleDeg(
  a: MoleculeAtom3D,
  vertex: MoleculeAtom3D,
  c: MoleculeAtom3D
): number {
  const v1x = a.x - vertex.x;
  const v1y = a.y - vertex.y;
  const v1z = a.z - vertex.z;
  const v2x = c.x - vertex.x;
  const v2y = c.y - vertex.y;
  const v2z = c.z - vertex.z;
  const m1 = Math.hypot(v1x, v1y, v1z);
  const m2 = Math.hypot(v2x, v2y, v2z);
  if (m1 < 1e-9 || m2 < 1e-9) return 0;
  const cos = clampVal((v1x * v2x + v1y * v2y + v1z * v2z) / (m1 * m2), -1, 1);
  return Number(((Math.acos(cos) * 180) / Math.PI).toFixed(2));
}
