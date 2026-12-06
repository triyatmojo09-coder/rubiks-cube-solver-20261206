// Rubik's Cube solver — Kociemba two-phase search, written from scratch.
//
// The solver works in two phases. Phase 1 drives a scrambled cube into the
// subgroup H = <U, D, R2, F2, L2, B2> (corners and edges oriented, the four
// middle-slice edges back in the slice). Phase 2 finishes the cube using
// only moves from H. Both phases run iterative deepening over compact
// coordinates with pruning tables, and the search keeps the shortest
// solution found inside a node budget. Budgets count search nodes, never
// wall-clock time, so repeated executions produce byte-identical output.
//
// Run: node main.ts reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR) and
// writes /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR).
//
// SPDX-License-Identifier: MIT

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Cube model (cubie level)
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';

// One clockwise quarter turn of each face, seen looking straight at it.
// cp/co describe the 8 corners, ep/eo the 12 edges. Corner order:
// URF UFL ULB UBR DFR DLF DBL DRB. Edge order:
// UR UF UL UB DR DF DL DB FR FL BL BR.
const QUARTER_TURNS = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet index of position n (1-based) on a face.
const faceletIndex = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;

// For each cubie position, the facelet indexes of its stickers in the
// order the cubie's colour string lists them.
const CORNER_FACELETS = [
  [faceletIndex('U', 9), faceletIndex('R', 1), faceletIndex('F', 3)],
  [faceletIndex('U', 7), faceletIndex('F', 1), faceletIndex('L', 3)],
  [faceletIndex('U', 1), faceletIndex('L', 1), faceletIndex('B', 3)],
  [faceletIndex('U', 3), faceletIndex('B', 1), faceletIndex('R', 3)],
  [faceletIndex('D', 3), faceletIndex('F', 9), faceletIndex('R', 7)],
  [faceletIndex('D', 1), faceletIndex('L', 9), faceletIndex('F', 7)],
  [faceletIndex('D', 7), faceletIndex('B', 9), faceletIndex('L', 7)],
  [faceletIndex('D', 9), faceletIndex('R', 9), faceletIndex('B', 7)],
];
const EDGE_FACELETS = [
  [faceletIndex('U', 6), faceletIndex('R', 2)],
  [faceletIndex('U', 8), faceletIndex('F', 2)],
  [faceletIndex('U', 4), faceletIndex('L', 2)],
  [faceletIndex('U', 2), faceletIndex('B', 2)],
  [faceletIndex('D', 6), faceletIndex('R', 8)],
  [faceletIndex('D', 2), faceletIndex('F', 8)],
  [faceletIndex('D', 4), faceletIndex('L', 8)],
  [faceletIndex('D', 8), faceletIndex('B', 8)],
  [faceletIndex('F', 6), faceletIndex('R', 4)],
  [faceletIndex('F', 4), faceletIndex('L', 6)],
  [faceletIndex('B', 6), faceletIndex('L', 4)],
  [faceletIndex('B', 4), faceletIndex('R', 6)],
];
const CORNER_COLOURS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOURS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  reset(): void {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  // One clockwise quarter turn of face (0 = U, 1 = R, 2 = F, 3 = D, 4 = L, 5 = B).
  quarter(face: number): Cube {
    const m = QUARTER_TURNS[face];
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.cp = cp;
    this.co = co;
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  // Move m: face = m / 3, power = m % 3 (0 = quarter, 1 = half, 2 = counter).
  move(m: number): Cube {
    const face = (m / 3) | 0;
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) this.quarter(face);
    return this;
  }
  solved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  facelets(): string {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) {
        out[CORNER_FACELETS[i][(n + this.co[i]) % 3]] = CORNER_COLOURS[this.cp[i]][n];
      }
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) {
        out[EDGE_FACELETS[i][(n + this.eo[i]) % 2]] = EDGE_COLOURS[this.ep[i]][n];
      }
    }
    return out.join('');
  }
}

// Parses a 54-letter facelet string (Kociemba order, faces U R F D L B)
// into cubie form, or null when the string names no reachable cube.
function cubeFromFacelets(s: string): Cube | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenCorners = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELETS[i][ori]] !== 'U' && s[CORNER_FACELETS[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELETS[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELETS[i][(ori + 2) % 3]];
    const j = CORNER_COLOURS.findIndex(
      (cc) => cc[0] === s[CORNER_FACELETS[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenCorners.has(j)) return null;
    seenCorners.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenEdges = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELETS[i][0]];
    const b = s[EDGE_FACELETS[i][1]];
    let j = EDGE_COLOURS.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOURS.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenEdges.has(j)) return null;
    seenEdges.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (c.facelets() !== s) return null;
  return c;
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// Combinatorics
// ---------------------------------------------------------------------------

// C(n, k) for n <= 12.
const CNK: number[][] = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n <= 12; n++) {
  CNK[n][0] = 1;
  CNK[n][n] = 1;
  for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

// Corner twist as a base-3 number over co[0..6]; co[7] follows from the
// twist sum being 0 mod 3.
function twistOf(co: number[]): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
}
function twistInto(co: number[], v: number): void {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = v % 3;
    sum += co[i];
    v = (v / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
}

// Edge flip as a base-2 number over eo[0..10]; eo[11] follows from the
// flip sum being 0 mod 2.
function flipOf(eo: number[]): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
}
function flipInto(eo: number[], v: number): void {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = v % 2;
    sum += eo[i];
    v = (v / 2) | 0;
  }
  eo[11] = (2 - (sum % 2)) % 2;
}

// Index of the cubies with values in [lo..hi] inside a permutation: a
// combination part (which positions hold them, colex rank) times k! plus a
// permutation part (their order, Lehmer code). With fromEnd the positions
// are ranked from the far end, which makes the slice coordinate 0 exactly
// when the slice edges sit in the slice.
function permIndex(perm: number[], lo: number, hi: number, fromEnd: boolean): number {
  const n = perm.length;
  const k = hi - lo + 1;
  let a = 0;
  let x = 0;
  const vals: number[] = [];
  if (!fromEnd) {
    for (let j = 0; j < n; j++) {
      const v = perm[j];
      if (v >= lo && v <= hi) {
        a += CNK[j][x + 1];
        vals.push(v);
        x++;
      }
    }
  } else {
    for (let j = n - 1; j >= 0; j--) {
      const v = perm[j];
      if (v >= lo && v <= hi) {
        a += CNK[n - 1 - j][x + 1];
        vals.push(v);
        x++;
      }
    }
    vals.reverse();
  }
  let b = 0;
  for (let i = 0; i < k; i++) {
    let c = 0;
    for (let j = i + 1; j < k; j++) if (vals[j] < vals[i]) c++;
    b = b * (k - i) + c;
  }
  return a * FACT[k] + b;
}

// Inverse of permIndex. With fillRest false the remaining slots stay -1
// (a partial cube, used only to merge two half-coordinates); otherwise they
// are filled with the remaining cubies in order, a valid full cube.
function permFromIndex(perm: number[], lo: number, hi: number, index: number, fromEnd: boolean, fillRest: boolean): void {
  const n = perm.length;
  const k = hi - lo + 1;
  const f = FACT[k];
  let b = index % f;
  let a = (index / f) | 0;
  const digits = new Array(k);
  for (let i = 0; i < k; i++) {
    const div = FACT[k - 1 - i];
    digits[i] = (b / div) | 0;
    b %= div;
  }
  const pool: number[] = [];
  for (let v = lo; v <= hi; v++) pool.push(v);
  const vals: number[] = [];
  for (let i = 0; i < k; i++) vals.push(pool.splice(digits[i], 1)[0]);
  // Colex unranking of a: positions, ascending.
  const rk = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    for (let q = n - 1; q >= i; q--) {
      if (CNK[q][i + 1] <= a) {
        p = q;
        break;
      }
    }
    rk[i] = p;
    a -= CNK[p][i + 1];
  }
  const pos = new Array(k);
  if (!fromEnd) {
    for (let i = 0; i < k; i++) pos[i] = rk[i];
  } else {
    for (let i = 0; i < k; i++) pos[i] = n - 1 - rk[k - 1 - i];
  }
  for (let i = 0; i < n; i++) perm[i] = -1;
  for (let i = 0; i < k; i++) perm[pos[i]] = vals[i];
  if (fillRest) {
    const rest: number[] = [];
    for (let x = 0; x < n; x++) if (x < lo || x > hi) rest.push(x);
    let ri = 0;
    for (let i = 0; i < n; i++) if (perm[i] === -1) perm[i] = rest[ri++];
  }
}

function cornerParity(cp: number[]): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880; // edges 8..11: C(12,4) * 4!
const N_SLICE = 495; // C(12,4): which positions hold the slice edges
const N_SLICE_PERM = 24; // 4!: their order inside the slice
const N_URFTODLF = 20160; // corners 0..5: C(8,6) * 6!
const N_URTOUL = 1320; // edges 0..2: C(12,3) * 3!
const N_UBTODF = 1320; // edges 3..5
const N_PARITY = 2;

// Phase-2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const MOVE2_INDEX = new Int8Array(18).fill(-1);
for (let i = 0; i < MOVES2.length; i++) MOVE2_INDEX[MOVES2[i]] = i;
const IS_MOVE2 = new Uint8Array(18);
for (const m of MOVES2) IS_MOVE2[m] = 1;

// Moves allowed after a move of face `last` (6 = none yet): never the same
// face twice in a row, and opposite faces only in the order U D, R L, F B,
// which keeps each reachable sequence once (opposite turns commute).
function allowedMoves(last: number, phase2: boolean): number[] {
  const out: number[] = [];
  const pool = phase2 ? MOVES2 : Array.from({ length: 18 }, (_, m) => m);
  for (const m of pool) {
    const face = (m / 3) | 0;
    if (last !== 6 && (face === last || face === last - 3)) continue;
    out.push(m);
  }
  return out;
}
const NEXT1: number[][] = Array.from({ length: 7 }, (_, last) => allowedMoves(last, false));
const NEXT2: number[][] = Array.from({ length: 7 }, (_, last) => allowedMoves(last, true));

interface Tables {
  twist: Int32Array;
  flip: Int32Array;
  frtobr: Int32Array;
  urftodlf: Int32Array;
  urtoul: Int32Array;
  ubtodf: Int32Array;
  urtodf2: Int32Array; // phase-2-only move table for edges 0..5, 20160 x 10
  slice: Int32Array; // slice coordinate after each of the 18 moves, 495 x 18
  merge: Int32Array; // (URtoUL, UBtoDF) -> URtoDF, 336 x 336
  sliceTwist: Uint8Array;
  sliceFlip: Uint8Array;
  sliceUrftodlfParity: Uint8Array;
  sliceUrtodfParity: Uint8Array;
}
let TABLES: Tables | null = null;

// A move table for one coordinate: entry [i * 18 + m] is the coordinate
// after applying move m to the cube whose coordinate is i.
function buildMoveTable(
  size: number,
  setCoord: (c: Cube, i: number) => void,
  getCoord: (c: Cube) => number,
): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    setCoord(cube, i);
    for (let face = 0; face < 6; face++) {
      for (let k = 0; k < 3; k++) {
        cube.quarter(face);
        table[i * 18 + face * 3 + k] = getCoord(cube);
      }
      cube.quarter(face); // the fourth quarter turn restores the cube
    }
  }
  return table;
}

// Breadth-first distances to 0 over a coordinate, following `moves`.
function buildPrune(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 1;
  queue[0] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) {
        table[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return table;
}

function initTables(): Tables {
  if (TABLES !== null) return TABLES;
  const t = {} as Tables;
  const ident = (c: Cube): void => c.reset();
  t.twist = buildMoveTable(N_TWIST, (c, i) => { ident(c); twistInto(c.co, i); }, (c) => twistOf(c.co));
  t.flip = buildMoveTable(N_FLIP, (c, i) => { ident(c); flipInto(c.eo, i); }, (c) => flipOf(c.eo));
  t.frtobr = buildMoveTable(N_FRTOBR, (c, i) => { ident(c); permFromIndex(c.ep, 8, 11, i, true, true); }, (c) => permIndex(c.ep, 8, 11, true));
  t.urftodlf = buildMoveTable(N_URFTODLF, (c, i) => { ident(c); permFromIndex(c.cp, 0, 5, i, false, true); }, (c) => permIndex(c.cp, 0, 5, false));
  t.urtoul = buildMoveTable(N_URTOUL, (c, i) => { ident(c); permFromIndex(c.ep, 0, 2, i, false, true); }, (c) => permIndex(c.ep, 0, 2, false));
  t.ubtodef = buildMoveTable(N_UBTODF, (c, i) => { ident(c); permFromIndex(c.ep, 3, 5, i, false, true); }, (c) => permIndex(c.ep, 3, 5, false));
  // Phase-2-only table for edges 0..5: inside the subgroup those edges sit
  // in positions 0..7, so the coordinate stays below 20160.
  t.urtodf2 = new Int32Array(N_URFTODLF * 10);
  {
    const cube = new Cube();
    for (let i = 0; i < N_URFTODLF; i++) {
      for (let k = 0; k < MOVES2.length; k++) {
        ident(cube);
        permFromIndex(cube.ep, 0, 5, i, false, true);
        cube.move(MOVES2[k]);
        t.urtodf2[i * 10 + k] = permIndex(cube.ep, 0, 5, false);
      }
    }
  }
  // The slice coordinate after each move depends only on the old slice, so
  // a representative with permutation 0 is enough: frtobr = slice * 24.
  t.slice = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) {
      t.slice[s * 18 + m] = (t.frtobr[s * N_SLICE_PERM * 18 + m] / N_SLICE_PERM) | 0;
    }
  }
  // Merge (URtoUL, UBtoDF) into URtoDF. Inside the subgroup the edges 0..5
  // sit in positions 0..7, so both half-coordinates stay below 336.
  t.merge = new Int32Array(336 * 336);
  {
    const a = new Cube();
    const b = new Cube();
    for (let x = 0; x < 336; x++) {
      for (let y = 0; y < 336; y++) {
        permFromIndex(a.ep, 0, 2, x, false, false);
        permFromIndex(b.ep, 3, 5, y, false, false);
        let bad = false;
        for (let i = 0; i < 12; i++) {
          if (a.ep[i] !== -1) {
            if (b.ep[i] !== -1) {
              bad = true;
              break;
            }
            b.ep[i] = a.ep[i];
          }
        }
        t.merge[x * 336 + y] = bad ? -1 : permIndex(b.ep, 0, 5, false);
      }
    }
  }
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  t.sliceTwist = buildPrune(N_SLICE * N_TWIST, all18, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return t.twist[twist * 18 + m] * N_SLICE + t.slice[slice * 18 + m];
  });
  t.sliceFlip = buildPrune(N_SLICE * N_FLIP, all18, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return t.flip[flip * 18 + m] * N_SLICE + t.slice[slice * 18 + m];
  });
  // Inside the subgroup the frtobr coordinate is just the slice
  // permutation (0..23), so the phase-2 prune tables index it directly.
  t.sliceUrftodlfParity = buildPrune(N_SLICE_PERM * N_URFTODLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    const odd = m % 3 !== 1 ? 1 : 0;
    return (t.urftodlf[c * 18 + m] * N_SLICE_PERM + t.frtobr[slice * 18 + m]) * 2 + (parity ^ odd);
  });
  t.sliceUrtodfParity = buildPrune(N_SLICE_PERM * N_URFTODLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    const odd = m % 3 !== 1 ? 1 : 0;
    return (t.urtodf2[c * 10 + MOVE2_INDEX[m]] * N_SLICE_PERM + t.frtobr[slice * 18 + m]) * 2 + (parity ^ odd);
  });
  TABLES = t;
  return t;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

interface SearchState {
  flip0: number;
  twist0: number;
  slice0: number;
  frtobr0: number;
  parity0: number;
  urftodlf0: number;
  urtoul0: number;
  ubtodf0: number;
  path: Int8Array;
  best: number[] | null;
  bestLen: number;
  spent: number;
  stop: boolean;
  firstOnly: boolean;
}

function newSearch(cube: Cube, maxLength: number): SearchState {
  const frtobr0 = permIndex(cube.ep, 8, 11, true);
  return {
    flip0: flipOf(cube.eo),
    twist0: twistOf(cube.co),
    slice0: (frtobr0 / N_SLICE_PERM) | 0,
    frtobr0,
    parity0: cornerParity(cube.cp),
    urftodlf0: permIndex(cube.cp, 0, 5, false),
    urtoul0: permIndex(cube.ep, 0, 2, false),
    ubtodf0: permIndex(cube.ep, 3, 5, false),
    path: new Int8Array(64),
    best: null,
    bestLen: maxLength + 1,
    spent: 0,
    stop: false,
    firstOnly: false,
  };
}

function lowerBound1(t: Tables, flip: number, twist: number, slice: number): number {
  const a = t.sliceFlip[N_SLICE * flip + slice];
  const b = t.sliceTwist[N_SLICE * twist + slice];
  return a > b ? a : b;
}

function lowerBound2(t: Tables, urtodf: number, urftodlf: number, frtobr: number, parity: number): number {
  const a = t.sliceUrtodfParity[(N_SLICE_PERM * urtodf + frtobr) * 2 + parity];
  const b = t.sliceUrftodlfParity[(N_SLICE_PERM * urftodlf + frtobr) * 2 + parity];
  return a > b ? a : b;
}

// Phase 2: solve inside the subgroup. Returns true when a solution of
// length `togo` was written into st.path starting at `depth`.
function phase2(
  t: Tables, st: SearchState, budget: number, depth: number, togo: number,
  urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number,
): boolean {
  if (++st.spent > budget) {
    st.stop = true;
    return false;
  }
  if (togo === 0) return lowerBound2(t, urtodf, urftodlf, frtobr, parity) === 0;
  if (lowerBound2(t, urtodf, urftodlf, frtobr, parity) > togo) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    st.path[depth] = m;
    const odd = m % 3 !== 1 ? 1 : 0;
    if (
      phase2(
        t, st, budget, depth + 1, togo - 1,
        t.urtodf2[urtodf * 10 + MOVE2_INDEX[m]],
        t.urftodlf[urftodlf * 18 + m],
        t.frtobr[frtobr * 18 + m],
        parity ^ odd,
        (m / 3) | 0,
      )
    ) {
      return true;
    }
    if (st.stop) return false;
  }
  return false;
}

// Given a phase-1 prefix of length d1 in st.path, run phase 2 from there
// and keep the shortest full solution found.
function startPhase2(t: Tables, st: SearchState, budget: number, d1: number): void {
  let urftodlf = st.urftodlf0;
  let frtobr = st.frtobr0;
  let parity = st.parity0;
  let urtoul = st.urtoul0;
  let ubtodf = st.ubtodf0;
  for (let i = 0; i < d1; i++) {
    const m = st.path[i];
    urftodlf = t.urftodlf[urftodlf * 18 + m];
    frtobr = t.frtobr[frtobr * 18 + m];
    parity = parity ^ (m % 3 !== 1 ? 1 : 0);
    urtoul = t.urtoul[urtoul * 18 + m];
    ubtodf = t.ubtodef[ubtodf * 18 + m];
  }
  const urtodf = t.merge[urtoul * 336 + ubtodf];
  if (urtodf < 0) return;
  const last = d1 === 0 ? 6 : (st.path[d1 - 1] / 3) | 0;
  const d2min = lowerBound2(t, urtodf, urftodlf, frtobr, parity);
  for (let d2 = d2min; d1 + d2 < st.bestLen; d2++) {
    if (phase2(t, st, budget, d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
      st.best = Array.from(st.path.subarray(0, d1 + d2));
      st.bestLen = d1 + d2;
      if (st.firstOnly) st.stop = true;
      return;
    }
    if (st.stop) return;
  }
}

// Phase 1: iterative deepening to depth `togo`, enumerating every prefix
// that can still reach the subgroup.
function phase1(
  t: Tables, st: SearchState, budget: number, depth: number, togo: number,
  flip: number, twist: number, slice: number, last: number,
): void {
  if (++st.spent > budget) {
    st.stop = true;
    return;
  }
  if (togo === 0) {
    // Only start phase 2 when the last phase-1 move is not itself a
    // phase-2 move: otherwise the same full sequence would be found again
    // with that move counted as phase 2's first move.
    if (lowerBound1(t, flip, twist, slice) === 0 && (depth === 0 || !IS_MOVE2[st.path[depth - 1]])) {
      startPhase2(t, st, budget, depth);
    }
    return;
  }
  if (lowerBound1(t, flip, twist, slice) > togo) return;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    st.path[depth] = m;
    phase1(
      t, st, budget, depth + 1, togo - 1,
      t.flip[flip * 18 + m],
      t.twist[twist * 18 + m],
      t.slice[slice * 18 + m],
      (m / 3) | 0,
    );
    if (st.stop) return;
  }
}

// Enumerates phase-1 depths d1Min..d1Max for the shortest solution of
// `cube`, continuing from an existing state (best/bestLen carry over).
// `completed` says the depth range was fully enumerated.
function searchCube(
  cube: Cube,
  opts: { maxLength?: number; budget?: number; d1Min?: number; d1Max?: number; firstOnly?: boolean; state?: SearchState },
): { state: SearchState; completed: boolean } {
  const t = initTables();
  const maxLength = opts.maxLength ?? 22;
  const budget = opts.budget ?? Infinity;
  const st = opts.state ?? newSearch(cube, maxLength);
  st.firstOnly = opts.firstOnly ?? false;
  st.spent = 0;
  st.stop = false;
  const d1Min = opts.d1Min ?? 0;
  const d1Max = opts.d1Max ?? 99;
  let completed = true;
  for (let d1 = d1Min; d1 < st.bestLen && d1 <= d1Max; d1++) {
    phase1(t, st, budget, 0, d1, st.flip0, st.twist0, st.slice0, 6);
    if (st.stop) {
      completed = false;
      break;
    }
  }
  return { state: st, completed };
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

const TOTAL_NODE_BUDGET = 250_000_000;
const STAGE_A_CAP = 22_000_000;
const STAGE_C_CAP = 30_000_000;
const MAX_LENGTH = 22;

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  let globalSpent = 0;
  for (let idx = 0; idx < ids.length; idx++) {
    const id = ids[idx];
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = cubeFromFacelets(text);
    let moves: number[] = [];
    if (cube !== null) {
      // Stage A: full phase-1 enumeration to depth 12.
      let r = searchCube(cube, { maxLength: MAX_LENGTH, budget: STAGE_A_CAP, d1Min: 0, d1Max: 12 });
      globalSpent += r.state.spent;
      // Stage B: partial phase-1 depth 13 with what the global budget has left.
      const left = TOTAL_NODE_BUDGET - globalSpent;
      const cubesLeft = ids.length - idx;
      const bBudget = left > 0 ? Math.floor(left / cubesLeft) : 0;
      if (bBudget > 0) {
        r = searchCube(cube, { maxLength: MAX_LENGTH, budget: bBudget, d1Min: 13, d1Max: 13, state: r.state });
        globalSpent += r.state.spent;
      }
      // Safety net: if no solution at all yet, take the first one found.
      if (r.state.best === null) {
        r = searchCube(cube, { maxLength: MAX_LENGTH, budget: STAGE_C_CAP, d1Min: 0, d1Max: 18, firstOnly: true, state: r.state });
        globalSpent += r.state.spent;
      }
      moves = r.state.best ?? [];
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
