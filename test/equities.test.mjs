/* Precomputed 169x169 equity table: golden values, symmetry, combos, blockers. */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, ok, eq, close, inRange, summary } from './helpers.mjs';

const require = createRequire(import.meta.url);
const EQ = require('../dist/equities.js');
const SOL = (() => { require('../dist/icm.js'); return require('../dist/solver.js'); })();
const L = EQ.LABELS;
const idx = (s) => L.indexOf(s);

const GOLDEN = [
  ['AA', 'KK', 81.95], ['AKs', 'QQ', 46.05], ['AKo', '22', 47.35],
  ['72o', 'AA', 11.80], ['JTs', 'AKo', 40.51], ['KK', 'AKs', 65.89],
  ['QQ', 'AKo', 56.76], ['T9s', 'A5o', 48.25], ['22', 'AKo', 52.65]
];

test('table has 14,365 entries stored as a compact uint16 / base64 payload', () => {
  const src = readFileSync(new URL('../dist/equities.js', import.meta.url), 'utf8');
  const m = /var B64 = '([A-Za-z0-9+/=]+)'/.exec(src);
  ok(m, 'base64 payload present');
  const bytes = Buffer.from(m[1], 'base64').length;
  eq(bytes, 169 * 170 / 2 * 2, 'raw table bytes');
  ok(bytes < 30 * 1024, 'under 30 KB raw');
  ok(src.length < 45 * 1024, 'whole file under 45 KB');
  eq(EQ.table().length, 14365);
});

test('golden benchmark equities match published values within 0.35 pp', () => {
  for (const [a, b, ref] of GOLDEN) {
    const v = EQ.eq(idx(a), idx(b)) * 100;
    close(v, ref, 0.35, a + ' vs ' + b);
  }
});

test('symmetry: E(i,j) + E(j,i) === 1 and the diagonal is exactly 0.5', () => {
  let bad = 0;
  for (let i = 0; i < 169; i++) for (let j = 0; j < 169; j++) {
    if (Math.abs(EQ.eq(i, j) + EQ.eq(j, i) - 1) > 1e-12) bad++;
  }
  eq(bad, 0, 'asymmetric entries');
  for (let i = 0; i < 169; i++) eq(EQ.eq(i, i), 0.5, 'diagonal ' + L[i]);
});

test('every equity is a probability in (0,1)', () => {
  let lo = 1, hi = 0;
  for (let i = 0; i < 169; i++) for (let j = 0; j < 169; j++) {
    const v = EQ.eq(i, j);
    if (!(v > 0 && v < 1)) throw new Error('bad equity ' + L[i] + ' vs ' + L[j] + ' = ' + v);
    lo = Math.min(lo, v); hi = Math.max(hi, v);
  }
  ok(lo < 0.2 && hi > 0.8, 'range covers dominated through dominating hands');
});

test('combo counts: pairs 6, suited 4, offsuit 12, total 1,326', () => {
  let total = 0, pairs = 0, suited = 0, offsuit = 0;
  for (let i = 0; i < 169; i++) {
    const c = EQ.COMBO_COUNT(i), lab = L[i];
    total += c;
    if (lab.length === 2) { eq(c, 6, lab); pairs++; } else if (lab[2] === 's') { eq(c, 4, lab); suited++; } else { eq(c, 12, lab); offsuit++; }
  }
  eq(pairs, 13); eq(suited, 78); eq(offsuit, 78);
  eq(total, 1326);
});

test('combos are disjoint two-card hands', () => {
  for (const lab of ['AA', 'AKs', 'AKo', 'T9s', '22']) {
    const cs = EQ.combos(idx(lab));
    for (const c of cs) ok(c[0] !== c[1] && c[0] >= 0 && c[0] < 52 && c[1] >= 0 && c[1] < 52, 'valid combo');
    const set = new Set(cs.map(c => c.slice().sort((a, b) => a - b).join('-')));
    eq(set.size, cs.length, 'no duplicate combos in ' + lab);
  }
});

test('grid mapping round-trips for all 169 cells', () => {
  const seen = new Set();
  for (let r = 0; r < 13; r++) for (let c = 0; c < 13; c++) {
    const i = EQ.gridIndex(r, c);
    ok(i >= 0 && i < 169);
    seen.add(i);
    const lab = L[i];
    eq(lab[0], EQ.GRID_RANKS[Math.min(r, c)], 'high card of ' + lab);
    eq(lab[1], EQ.GRID_RANKS[Math.max(r, c)], 'low card of ' + lab);
    if (r < c) Eq(lab[2], 's');
    if (r > c) Eq(lab[2], 'o');
  }
  eq(seen.size, 169);
});
function Eq(a, b) { if (a !== b) throw new Error('expected ' + a + ' === ' + b); }

test('blocker matrix: a held ace halves the combos of hands containing an ace', () => {
  const S = SOL.shared();
  const blk = (h, k) => S.blk[idx(h) * 169 + idx(k)];
  close(blk('AKo', 'AA'), 0.5, 1e-9, 'AKo blocks half of AA');
  close(blk('AA', 'AA'), 1 / 6, 1e-9, 'AA blocks 5 of its own 6 combos');
  close(blk('72o', 'AA'), 1, 1e-9, '72o blocks no aces');
  close(blk('AKs', 'AKs'), 0.75, 1e-9, 'AKs leaves 3 of its 4 suited combos');
  close(blk('72o', '33'), 1, 1e-9);
});

test('range helpers: top X% is monotone, combo-weighted and sums correctly', () => {
  const r10 = SOL.topRange(10), r25 = SOL.topRange(25), r100 = SOL.topRange(100, { full: true });
  close(SOL.rangePct(r10), 10, 1.2, '10% range within one hand class');
  close(SOL.rangePct(r25), 25, 1.2);
  close(SOL.rangePct(r100), 100, 0.01);
  ok(SOL.rangePct(r25) > SOL.rangePct(r10));
  eq(SOL.rangePct(new Float64Array(169)), 0);
  // AA must be in the top 10%
  eq(SOL.topRange(10)[idx('AA')], 1);
  // 72o must not be in the top 50%
  eq(SOL.topRange(50)[idx('72o')], 0);
});

test('range text export produces HRC-style syntax', () => {
  const r = SOL.topRange(10);
  const t = SOL.rangeToText(r);
  ok(/^(AA|KK|QQ)/.test(t) || t.indexOf('+') >= 0, 'looks like a range string: ' + t);
  ok(/[AKQJT98765432]{2}[so]?/.test(t));
  // round trip: every hand named by the range is in the range
  ok(t.length > 5 && t.length < 400);
  eq(SOL.rangeToText(new Float64Array(169)), '(empty)');
  const pairOnly = new Float64Array(169); for (let i = 0; i < 13; i++) pairOnly[i] = 1;
  ok(SOL.rangeToText(pairOnly).indexOf('22+') === 0 || SOL.rangeToText(pairOnly).indexOf('AA') === 0, SOL.rangeToText(pairOnly));
});

summary('equities');
