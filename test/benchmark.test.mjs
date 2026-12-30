/* Performance benchmarks (reported, with generous hard ceilings so a bad
 * regression fails the suite). */
import { createRequire } from 'node:module';
import { test, ok, summary } from './helpers.mjs';

const require = createRequire(import.meta.url);
require('../dist/icm.js');
require('../dist/equities.js');
require('../dist/parsers.js');
const ICM = require('../dist/icm.js');
const EQ = globalThis.ICMEQ;
const SOL = require('../dist/solver.js');
const REV = require('../dist/mtt-review.js');
const SAMPLE = require('../dist/sample.js');

const bench = (label, n, fn) => {
  fn(); // warm
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log('       ' + label.padEnd(46) + (ms / n).toFixed(3) + ' ms/call  (' + n + ' calls)');
  return ms / n;
};

test('exact 9-max Malmuth-Harville equity evaluation', () => {
  const stacks = [4200000, 3100000, 2600000, 1900000, 1500000, 1100000, 850000, 620000, 410000];
  const pay = ICM.normalizePayouts([28, 18, 12.5, 9.5, 7.5, 6, 5, 4, 3.5], 9);
  const per = bench('9-max ICM equity (exact DP)', 2000, () => ICM.equity(stacks, pay));
  ok(per < 2, '9-max ICM under 2 ms, got ' + per);
});

test('equity table decode + lookup', () => {
  const per = bench('table decode (base64 -> uint16)', 200, () => EQ.table().length);
  ok(per < 5);
  const per2 = bench('169x169 lookup sweep (28,561 equities)', 50, () => { let s = 0; for (let i = 0; i < 169; i++) for (let j = 0; j < 169; j++) s += EQ.eq(i, j); return s; });
  ok(per2 < 20);
});

test('heads-up and 9-max Nash push/fold solve timing', () => {
  const hu = bench('HU 10bb chipEV Nash solve', 30, () => SOL.solvePushFold({
    players: [{ stack: 10 }, { stack: 10 }], sb: 0.5, bb: 1, ante: 0, anteType: 'none', payouts: [1], model: 'chip'
  }, { chipCompare: false }));
  ok(hu < 60, 'HU solve under 60 ms, got ' + hu);
  const nine = bench('9-max final table ICM Nash solve', 10, () => SOL.solvePushFold({
    players: [26, 21, 17.5, 14, 11.5, 9, 7, 5.2, 3.8].map(s => ({ stack: s })), sb: 0.5, bb: 1, ante: 1, anteType: 'bb',
    payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3], model: 'icm'
  }, { chipCompare: false }));
  ok(nine < 400, '9-max solve under 400 ms warm, got ' + nine);
});

test('50-spot MTT batch grade timing', () => {
  const parsed = globalThis.ICMHH.Parsers.parseText(SAMPLE.buildSession().text);
  const opts = { thresholdBB: 25, payouts: [30, 20, 14, 10, 8, 6, 5, 5, 4, 3].slice(0, 9), poolUSD: 100000 };
  const ex = [];
  for (const h of parsed.hands) { const e = REV.analyzeHand(h, opts); if (e) ex.push(e); }
  ok(ex.length >= 40, 'at least 40 spots available: ' + ex.length);
  const per = bench('batch grade ' + ex.length + ' spots', 3, () => REV.reviewHands(parsed.hands, opts));
  ok(per < 6000, 'batch under 6 s for ' + ex.length + ' spots, got ' + per + ' ms');
});

test('sample session generation is cheap', () => {
  const per = bench('build 120-hand sample session', 10, () => SAMPLE.buildSession());
  ok(per < 100);
});

summary('benchmark');
