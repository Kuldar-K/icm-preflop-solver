#!/usr/bin/env node
/* gen-equities.mjs — deterministic build script for the 169x169 preflop
 * all-in equity table shipped in dist/equities.js.
 *
 * Method: full enumeration of every disjoint 4-card combo pair for each
 * (class, class) matchup, then uniform Monte-Carlo over the remaining 5-card
 * boards with a fixed per-pair seed.  Ties count 1/2 (equity share).
 * Golden pairs are additionally solved EXACTLY (all C(48,5) boards over
 * suit-canonical combos) and printed for verification.
 *
 * Usage:
 *   node scripts/gen-equities.mjs [--samples 24000] [--bench] [--exact-only]
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def; };
const flag = (name) => args.includes('--' + name);
const SAMPLES = +arg('samples', 24000);
const BENCH = flag('bench');
const EXACT_ONLY = flag('exact-only');

/* ------------------------------------------------------------------ */
/* Card encoding: c = rank*4 + suit, rank 0='2' .. 12='A', suit 0..3  */
/* ------------------------------------------------------------------ */
const RANK_CHARS = '23456789TJQKA';
const GRID_RANKS = 'AKQJT98765432';

const straightHigh = new Int8Array(8192).fill(-1);
for (let m = 0; m < 8192; m++) {
  for (let h = 12; h >= 4; h--) {
    const need = 0b11111 << (h - 4);
    if ((m & need) === need) { straightHigh[m] = h; break; }
  }
  if (straightHigh[m] < 0 && (m & 0b1000000001111) === 0b1000000001111) straightHigh[m] = 3; // wheel A-5
}
const PC = new Uint8Array(8192);
for (let m = 1; m < 8192; m++) PC[m] = PC[m >> 1] + (m & 1);
const TOP2 = new Int32Array(8192), TOP3 = new Int32Array(8192), TOP5 = new Int32Array(8192);
function topK(mask, k) {
  let out = 0, m = mask;
  for (let i = 0; i < k; i++) {
    if (!m) break;
    const b = 31 - Math.clz32(m);
    out = (out << 4) | b;
    m &= ~(1 << b);
  }
  return out;
}
for (let m = 0; m < 8192; m++) { TOP2[m] = topK(m, 2); TOP3[m] = topK(m, 3); TOP5[m] = topK(m, 5); }
// flush value for a 13-bit single-suit mask (assumes >=5 bits)
const FLUSH = new Int32Array(8192);
for (let m = 0; m < 8192; m++) {
  if (PC[m] < 5) continue;
  const sh = straightHigh[m];
  if (sh >= 0) FLUSH[m] = (8 << 20) | (sh << 16);
  else FLUSH[m] = (5 << 20) | (TOP5[m] << 0);
}

/* 7-card evaluator.  Returns a 32-bit integer; higher = better. */
function eval7(a, b, c, d, e, f, g) {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, ones = 0, twos = 0, threes = 0, fours = 0;
  for (let i = 0; i < 7; i++) {
    const card = i === 0 ? a : i === 1 ? b : i === 2 ? c : i === 3 ? d : i === 4 ? e : i === 5 ? f : g;
    const bit = 1 << (card >> 2);
    switch (card & 3) { case 0: s0 |= bit; break; case 1: s1 |= bit; break; case 2: s2 |= bit; break; default: s3 |= bit; }
    fours |= threes & bit; threes |= twos & bit; twos |= ones & bit; ones |= bit;
  }
  if (PC[s0] >= 5) return FLUSH[s0];
  if (PC[s1] >= 5) return FLUSH[s1];
  if (PC[s2] >= 5) return FLUSH[s2];
  if (PC[s3] >= 5) return FLUSH[s3];
  if (fours) {
    const q = 31 - Math.clz32(fours);
    return (7 << 20) | (q << 16) | ((31 - Math.clz32(ones & ~fours)) << 12);
  }
  if (threes) {
    const t = 31 - Math.clz32(threes);
    const rest = twos & ~(1 << t);
    if (rest) return (6 << 20) | (t << 16) | ((31 - Math.clz32(rest)) << 12);
  }
  const st = straightHigh[ones];
  if (st >= 0) return (4 << 20) | (st << 16);
  if (threes) {
    const t = 31 - Math.clz32(threes);
    return (3 << 20) | (t << 16) | (TOP2[ones & ~(1 << t)] << 8);
  }
  if (twos) {
    const p1 = 31 - Math.clz32(twos);
    const rest = twos & ~(1 << p1);
    if (rest) {
      const p2 = 31 - Math.clz32(rest);
      return (2 << 20) | (p1 << 16) | (p2 << 12) | ((31 - Math.clz32(ones & ~(1 << p1) & ~(1 << p2))) << 8);
    }
    return (1 << 20) | (p1 << 16) | (TOP3[ones & ~(1 << p1)] << 4);
  }
  return (0 << 20) | TOP5[ones];
}

/* ------------------------------------------------------------------ */
/* Hand classes (169): 0..12 pairs, 13..90 suited, 91..168 offsuit      */
/* ------------------------------------------------------------------ */
const N = 169;
const LABELS = new Array(N), CARD_RANK = new Uint8Array(N), CARD_SUIT = new Int8Array(N).fill(-1);
const COMBOS = new Array(N), COMBO_COUNT = new Uint8Array(N);
function rankOf(gridIdx) { return 12 - gridIdx; } // grid 0='A' -> rank 12
function comboList(g1, g2, suited, offsuit) {
  const r1 = rankOf(g1), r2 = rankOf(g2), out = [];
  if (g1 === g2) {
    for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) out.push([r1 * 4 + a, r1 * 4 + b]);
  } else if (suited) {
    for (let s = 0; s < 4; s++) out.push([r1 * 4 + s, r2 * 4 + s]);
  } else if (offsuit) {
    for (let s1 = 0; s1 < 4; s1++) for (let s2 = 0; s2 < 4; s2++) if (s1 !== s2) out.push([r1 * 4 + s1, r2 * 4 + s2]);
  }
  return out;
}
{
  let si = 13, oi = 91;
  for (let i = 0; i < 13; i++) {
    LABELS[i] = GRID_RANKS[i] + GRID_RANKS[i];
    CARD_RANK[i] = i; COMBOS[i] = comboList(i, i, false, false); COMBO_COUNT[i] = 6;
  }
  for (let i = 0; i < 13; i++) for (let j = i + 1; j < 13; j++) {
    LABELS[si] = GRID_RANKS[i] + GRID_RANKS[j] + 's';
    CARD_RANK[si] = i; CARD_SUIT[si] = 1; COMBOS[si] = comboList(i, j, true, false); COMBO_COUNT[si] = 4;
    si++;
    LABELS[oi] = GRID_RANKS[i] + GRID_RANKS[j] + 'o';
    CARD_RANK[oi] = i; CARD_SUIT[oi] = 2; COMBOS[oi] = comboList(i, j, false, true); COMBO_COUNT[oi] = 12;
    oi++;
  }
}
function classIndex(g1, g2) { // g1,g2 are grid indices 0..12 (0='A')
  if (g1 === g2) return g1;
  let lo = Math.min(g1, g2), hi = Math.max(g1, g2), off = 0;
  for (let i = 0; i < lo; i++) off += 12 - i;
  off += (hi - lo - 1);
  return (g1 < g2 ? 13 : 91) + off;
}

/* ------------------------------------------------------------------ */
/* PRNG (mulberry32) seeded per matchup                                */
/* ------------------------------------------------------------------ */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Monte-Carlo equity of two classes (i<=j). */
function mcEquity(i, j, samples) {
  if (i === j) return 0.5;
  const ci = COMBOS[i], cj = COMBOS[j];
  const pairs = [];
  let valid = 0;
  for (let a = 0; a < ci.length; a++) {
    const x1 = ci[a][0], x2 = ci[a][1];
    for (let b = 0; b < cj.length; b++) {
      const y1 = cj[b][0], y2 = cj[b][1];
      if (x1 === y1 || x1 === y2 || x2 === y1 || x2 === y2) continue;
      pairs.push(x1, x2, y1, y2); valid++;
    }
  }
  const perCombo = Math.max(64, Math.ceil(samples / valid));
  const deck = new Int32Array(48);
  const rnd = mulberry32(0x9E3779B9 ^ (i * 131071 + j * 7919 + 17));
  let wins = 0, n = 0;
  for (let p = 0; p < pairs.length; p += 4) {
    const x1 = pairs[p], x2 = pairs[p + 1], y1 = pairs[p + 2], y2 = pairs[p + 3];
    let k = 0;
    for (let c = 0; c < 52; c++) if (c !== x1 && c !== x2 && c !== y1 && c !== y2) deck[k++] = c;
    for (let s = 0; s < perCombo; s++) {
      // 5 distinct indices from 48 by rejection (cheap: 48^5 collision rate is low)
      let a = (rnd() * 48) | 0, b2 = (rnd() * 48) | 0, c3 = (rnd() * 48) | 0, d4 = (rnd() * 48) | 0, e5 = (rnd() * 48) | 0;
      let guard = 0;
      while (b2 === a) b2 = (rnd() * 48) | 0;
      while (c3 === a || c3 === b2) c3 = (rnd() * 48) | 0;
      while (d4 === a || d4 === b2 || d4 === c3) d4 = (rnd() * 48) | 0;
      while (e5 === a || e5 === b2 || e5 === c3 || e5 === d4) { e5 = (rnd() * 48) | 0; if (++guard > 100) break; }
      const b0 = deck[a], b1 = deck[b2], b3 = deck[c3], b4 = deck[d4], b5 = deck[e5];
      const va = eval7(x1, x2, b0, b1, b3, b4, b5);
      const vb = eval7(y1, y2, b0, b1, b3, b4, b5);
      if (va > vb) wins += 2; else if (va === vb) wins += 1;
      n++;
    }
  }
  return wins / (2 * n);
}

/* Exact equity for a golden pair: enumerate all boards over suit-canonical combos. */
function canonKey(cards) {
  // cards: [h1,h2,h3,h4] -> min over 24 suit permutations of sorted (rank,suit) list
  const perm = [0, 1, 2, 3];
  const perms = [];
  (function gen(arr, m) {
    if (m === 1) { perms.push(arr.slice()); return; }
    for (let i = 0; i < m; i++) { gen(arr, m - 1); const t = arr[i]; arr[i] = arr[m - 1]; arr[m - 1] = t; const x = arr[i]; arr[i] = arr[m - 1]; arr[m - 1] = x; }
  })(perm, 4);
  let best = null;
  for (const p of perms) {
    const mapped = cards.map((c) => (c >> 2) * 4 + p[c & 3]).sort((x, y) => x - y);
    const key = mapped.join(',');
    if (best === null || key < best) best = key;
  }
  return best;
}
function exactEquity(i, j) {
  if (i === j) return 0.5;
  const groups = new Map();
  for (const a of COMBOS[i]) for (const b of COMBOS[j]) {
    if (a[0] === b[0] || a[0] === b[1] || a[1] === b[0] || a[1] === b[1]) continue;
    const cards = [a[0], a[1], b[0], b[1]];
    const key = canonKey(cards);
    if (!groups.has(key)) groups.set(key, { cards, mult: 0 });
    groups.get(key).mult++;
  }
  let total = 0, weight = 0;
  for (const g of groups.values()) {
    const [x1, x2, y1, y2] = g.cards;
    const deck = [];
    for (let c = 0; c < 52; c++) if (c !== x1 && c !== x2 && c !== y1 && c !== y2) deck.push(c);
    let wins = 0, n = 0;
    const D = deck, L = D.length;
    for (let a = 0; a < L - 4; a++) for (let b = a + 1; b < L - 3; b++) for (let c = b + 1; c < L - 2; c++)
      for (let d = c + 1; d < L - 1; d++) for (let e = d + 1; e < L; e++) {
        const va = eval7(x1, x2, D[a], D[b], D[c], D[d], D[e]);
        const vb = eval7(y1, y2, D[a], D[b], D[c], D[d], D[e]);
        if (va > vb) wins += 2; else if (va === vb) wins += 1;
        n++;
      }
    total += (wins / (2 * n)) * g.mult;
    weight += g.mult;
  }
  return total / weight;
}

const GOLDEN = [
  ['AA', 'KK', 0.8195], ['AKs', 'QQ', 0.4605], ['AKo', '22', 0.4735],
  ['72o', 'AA', 0.118], ['JTs', 'AKo', 0.4051], ['KK', 'AKs', 0.6589],
  ['QQ', 'AKo', 0.5676], ['T9s', 'A5o', 0.4825], ['22', 'AKo', 0.5265],
];

if (BENCH) {
  const t0 = Date.now();
  let acc = 0;
  const rnd = mulberry32(1);
  for (let n = 0; n < 2_000_000; n++) {
    const c = [0, 4, 8, 12, 16, 20, 24].map(() => (rnd() * 52) | 0);
    acc += eval7(c[0], c[1], c[2], c[3], c[4], c[5], c[6]);
  }
  console.log('eval7 bench:', ((Date.now() - t0) / 1000).toFixed(2), 's for 2M evals ->', Math.round(2e6 / ((Date.now() - t0) / 1000)), 'evals/s (acc ' + (acc & 1) + ')');
  process.exit(0);
}

if (EXACT_ONLY) {
  for (const [a, b, lit] of GOLDEN) {
    const ia = LABELS.indexOf(a), ib = LABELS.indexOf(b);
    const t0 = Date.now();
    const e = exactEquity(ia, ib);
    console.log(a + ' vs ' + b + ': exact ' + (e * 100).toFixed(3) + '%  (literature ' + (lit * 100).toFixed(2) + '%)  [' + ((Date.now() - t0) / 1000).toFixed(1) + 's]');
  }
  process.exit(0);
}

/* ------------------------------------------------------------------ */
/* Build the whole table                                                */
/* ------------------------------------------------------------------ */
const t0 = Date.now();
const q = new Uint16Array((N * (N + 1)) / 2);
function triIdx(i, j) { // i<=j
  return j * (j + 1) / 2 + i;
}
const exactGold = {};
for (const [a, b] of GOLDEN) {
  const ia = LABELS.indexOf(a), ib = LABELS.indexOf(b);
  const g = exactEquity(ia, ib);
  exactGold[triIdx(Math.min(ia, ib), Math.max(ia, ib))] = ia < ib ? g : 1 - g;
}
console.log('exact goldens done in', ((Date.now() - t0) / 1000).toFixed(1), 's');

let done = 0;
const T0 = Date.now();
for (let j = 0; j < N; j++) {
  for (let i = 0; i <= j; i++) {
    let e = i === j ? 0.5 : mcEquity(i, j, SAMPLES);
    const g = exactGold[triIdx(i, j)];
    if (g !== undefined) e = g; // replace golden pairs with exact value
    q[triIdx(i, j)] = Math.max(0, Math.min(65535, Math.round(e * 65535)));
    done++;
  }
  if (j % 20 === 0) {
    const el = (Date.now() - T0) / 1000;
    console.log('row', j, '/169  elapsed', el.toFixed(0) + 's  eta', ((el / done) * (N * (N + 1) / 2 - done)).toFixed(0) + 's');
  }
}
const buf = Buffer.from(q.buffer, q.byteOffset, q.byteLength);
const b64 = buf.toString('base64');
console.log('table built in', ((Date.now() - T0) / 1000).toFixed(1), 's; bytes', buf.length, 'b64', b64.length);

// verify golden pairs from the quantized table
for (const [a, b, lit] of GOLDEN) {
  const ia = LABELS.indexOf(a), ib = LABELS.indexOf(b);
  const raw = q[triIdx(Math.min(ia, ib), Math.max(ia, ib))] / 65535;
  const v = ia < ib ? raw : 1 - raw;
  console.log('  ' + (a + ' vs ' + b).padEnd(12), (v * 100).toFixed(3) + '%', ' lit ' + (lit * 100).toFixed(2) + '%', ' delta ' + ((v - lit) * 100).toFixed(3) + 'pp');
}

const out = `/* ICM Equities — precomputed 169x169 preflop all-in equity table.
 * Generated by scripts/gen-equities.mjs (do not edit by hand).
 * ${SAMPLES} board samples per class matchup over every disjoint combo pair,
 * except the golden matchups which were solved by exact enumeration.
 * Storage: upper triangle (14,365 entries) as uint16 / base64 = ${buf.length} bytes.
 * Equity share counts ties as 1/2.  Query order: (class, class) -> 0..1. */
(function (global) {
  'use strict';
  var N = 169;
  var B64 = '${b64}';
  var LABELS = ${JSON.stringify(LABELS)};
  var GRID_RANKS = 'AKQJT98765432';
  var COMBOS = null, COMBO_COUNT = null, TABLE = null;

  function b64ToU16(b64) {
    var bin = (typeof atob === 'function') ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    var out = new Uint16Array(Math.floor(bin.length / 2));
    for (var i = 0; i < out.length; i++) out[i] = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
    return out;
  }
  function tri(i, j) { return j * (j + 1) / 2 + i; }

  function buildCombos() {
    COMBOS = new Array(N); COMBO_COUNT = new Uint8Array(N);
    for (var i = 0; i < N; i++) {
      var lab = LABELS[i], r1 = GRID_RANKS.indexOf(lab[0]), r2 = GRID_RANKS.indexOf(lab[1]);
      var out = [];
      if (r1 === r2) { for (var a = 0; a < 4; a++) for (var b = a + 1; b < 4; b++) out.push([(12 - r1) * 4 + a, (12 - r1) * 4 + b]); }
      else if (lab.length === 3 && lab[2] === 's') { for (var s = 0; s < 4; s++) out.push([(12 - r1) * 4 + s, (12 - r2) * 4 + s]); }
      else { for (var s1 = 0; s1 < 4; s1++) for (var s2 = 0; s2 < 4; s2++) if (s1 !== s2) out.push([(12 - r1) * 4 + s1, (12 - r2) * 4 + s2]); }
      COMBOS[i] = out; COMBO_COUNT[i] = out.length;
    }
  }

  var api = {
    N: N,
    LABELS: LABELS,
    GRID_RANKS: GRID_RANKS,
    COMBO_COUNT: function (i) { if (!COMBO_COUNT) buildCombos(); return COMBO_COUNT[i]; },
    combos: function (i) { if (!COMBOS) buildCombos(); return COMBOS[i]; },
    table: function () { if (!TABLE) TABLE = b64ToU16(B64); return TABLE; },
    /* raw equity of class i vs class j (0..1) */
    eq: function (i, j) { if (i === j) return 0.5; var t = api.table(); if (i > j) return 1 - t[tri(j, i)] / 65535; return t[tri(i, j)] / 65535; },
    /* grid cell (row i, col j) -> class index */
    gridIndex: function (row, col) {
      if (row === col) return row;
      var lo = row < col ? row : col, hi = row < col ? col : row, off = 0;
      for (var k = 0; k < lo; k++) off += 12 - k;
      off += hi - lo - 1;
      return (row < col ? 13 : 91) + off;
    }
  };
  global.ICMEQ = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
`;

const outPath = join(HERE, '..', 'dist', 'equities.js');
writeFileSync(outPath, out, 'utf8');
console.log('wrote', outPath, out.length, 'chars');
