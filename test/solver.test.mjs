/* Nash push/fold solver: sanity against published ranges, node locking, ICM vs ChipEV. */
import { createRequire } from 'node:module';
import { test, ok, eq, close, inRange, summary } from './helpers.mjs';

const require = createRequire(import.meta.url);
require('../dist/icm.js');
const EQ = require('../dist/equities.js');
const SOL = require('../dist/solver.js');
const L = EQ.LABELS, idx = (s) => L.indexOf(s);

function hu(bb, model) {
  return SOL.solvePushFold({
    players: [{ stack: bb, label: 'SB/BTN' }, { stack: bb, label: 'BB' }],
    sb: 0.5, bb: 1, ante: 0, anteType: 'none', payouts: [1], model: model || 'chip'
  }, { chipCompare: false, maxIter: 200 });
}

test('heads-up 10bb ChipEV matches the published Nash ranges', () => {
  const r = hu(10);
  inRange(r.seats[0].rangePct, 55, 64, 'SB shove range');
  inRange(r.seats[1].rangePct, 34, 42, 'BB call range');
  eq(r.seats[0].action, 'shove');
  eq(r.seats[1].action, 'call');
  ok(r.seats[0].freq[idx('AA')] > 0.99 && r.seats[0].freq[idx('72o')] < 0.01);
  ok(r.convergence.exploitability < 5e-4, 'exploitability ' + r.convergence.exploitability);
  ok(r.convergence.iterations < 120);
});

test('heads-up push/fold ranges shrink monotonically with stack depth', () => {
  const a = hu(10).seats[0].rangePct, b = hu(15).seats[0].rangePct, c = hu(20).seats[0].rangePct;
  ok(a > b && b > c, [a, b, c].join(' > '));
  const ca = hu(10).seats[1].rangePct, cb = hu(15).seats[1].rangePct, cc = hu(20).seats[1].rangePct;
  ok(ca > cb && cb > cc, 'call range shrinks too: ' + [ca, cb, cc].join(' > '));
});

test('reported exploitability is a real best-response gap (tiny at convergence)', () => {
  const r = hu(12);
  ok(r.convergence.exploitability >= 0 && r.convergence.exploitability < 5e-4, 'expl ' + r.convergence.exploitability);
  ok(r.convergence.iterations <= 200, 'iterations ' + r.convergence.iterations);
});

test('node locking an opponent to 0% makes Hero shove every hand', () => {
  const zero = new Float64Array(169);
  const r = SOL.solvePushFold({
    players: [{ stack: 10 }, { stack: 10 }], sb: 0.5, bb: 1, ante: 0, anteType: 'none', payouts: [1], model: 'chip'
  }, { chipCompare: false, locked: { 1: zero }, maxIter: 80 });
  close(r.seats[0].rangePct, 100, 0.01, 'Hero shoves 100%');
  eq(r.seats[1].locked, true);
  eq(r.seats[1].rangePct, 0);
  ok(r.seats[0].freq[idx('72o')] > 0.99, 'even 72o is a shove when the BB never calls');
});

test('node locking Hero to a tight range keeps that exact range', () => {
  const lock = SOL.topRange(15);
  const r = SOL.solvePushFold({
    players: [{ stack: 12 }, { stack: 12 }, { stack: 12 }], sb: 0.5, bb: 1, ante: 1, anteType: 'bb', payouts: [50, 30, 20], model: 'icm'
  }, { chipCompare: false, locked: { 0: lock } });
  for (let i = 0; i < 169; i++) if (lock[i] === 1) ok(r.seats[0].freq[i] > 0.99, L[i] + ' stays in the locked range');
  close(r.seats[0].rangePct, 15, 1.2);
  ok(r.seats[1].rangePct > 0);
});

test('ICM tightens calling ranges on a final table bubble vs ChipEV', () => {
  const base = {
    players: [{ stack: 9.5, label: 'CO' }, { stack: 15.6, label: 'BTN' }, { stack: 5.25, label: 'SB' }, { stack: 23.75, label: 'BB' }],
    sb: 0.5, bb: 1, ante: 1, anteType: 'bb', dead: 2
  };
  const icm = SOL.solvePushFold(Object.assign({}, base, { payouts: [30, 21, 15, 12, 11, 11], model: 'icm' }), { chipCompare: true });
  const chip = SOL.solvePushFold(Object.assign({}, base, { payouts: [30, 21, 15, 12, 11, 11], model: 'chip' }), { chipCompare: false });
  ok(icm.seats[1].rangePct < chip.seats[1].rangePct, 'ICM BTN call ' + icm.seats[1].rangePct + '% < ChipEV ' + chip.seats[1].rangePct + '%');
  ok(icm.seats[2].rangePct < chip.seats[2].rangePct, 'ICM SB call ' + icm.seats[2].rangePct + '% < ChipEV ' + chip.seats[2].rangePct + '%');
  ok(icm.chip && icm.chip.seats.length === 4, 'chipEV comparison returned');
  // a satellite bubble (equal prizes, 5 left / 4 paid) makes the short stack fold hands ChipEV calls
  const sat = Object.assign({}, base, { payouts: [25, 25, 25, 25], model: 'icm' });
  const satIcm = SOL.solvePushFold(sat, { chipCompare: true });
  ok(satIcm.seats[2].rangePct < satIcm.chip.seats[2].rangePct + 0.01, 'satellite SB call range is tight');
  ok(satIcm.seats[3].rangePct < satIcm.chip.seats[3].rangePct, 'satellite BB call ' + satIcm.seats[3].rangePct + ' < ChipEV ' + satIcm.chip.seats[3].rangePct);
});

test('ICM tax: the pusher shoves tighter under ICM than ChipEV in a final table spot', () => {
  const spot = {
    players: [{ stack: 9.5, label: 'CO' }, { stack: 15.6, label: 'BTN' }, { stack: 5.25, label: 'SB' }, { stack: 23.75, label: 'BB' }],
    sb: 0.5, bb: 1, ante: 1, anteType: 'bb', dead: 2, payouts: [30, 21, 15, 12, 11, 11], model: 'icm'
  };
  const r = SOL.solvePushFold(spot, { chipCompare: true });
  ok(r.chip && r.chip.seats[0].rangePct > r.seats[0].rangePct + 3, 'ChipEV shoves ' + r.chip.seats[0].rangePct + '% vs ICM ' + r.seats[0].rangePct + '%');
  ok(r.seats[0].diffEV[idx('AA')] > 0, 'AA is a shove');
  ok(r.seats[0].diffEV[idx('72o')] < 0, '72o is a fold');
  ok(r.bubble.rows[0][3].bf > 1.2, 'bubble factor into the covering BB is material');
});

test('facing an open raise (resteal): shoves more when the opener folds more', () => {
  const base = {
    players: [{ stack: 20, label: 'Opener' }, { stack: 14, label: 'Hero' }],
    sb: 0.5, bb: 1, ante: 1, anteType: 'bb', openTo: 2.2, payouts: [50, 30, 20], model: 'icm'
  };
  const tightCall = SOL.solveResteal(Object.assign({}, base, { openerRangePct: 40, openerCallPct: 5 }), { chipCompare: true });
  const looseCall = SOL.solveResteal(Object.assign({}, base, { openerRangePct: 40, openerCallPct: 20 }), { chipCompare: true });
  ok(tightCall.seats[0].rangePct > looseCall.seats[0].rangePct, tightCall.seats[0].rangePct + ' > ' + looseCall.seats[0].rangePct);
  ok(tightCall.seats[0].diffEV[idx('AA')] > 0);
  ok(looseCall.seats[0].diffEV[idx('72o')] < 0);
  ok(tightCall.openerCallProb > 0 && tightCall.openerCallProb < 1);
  ok(tightCall.chip && tightCall.chip.diffEV, 'chipEV comparison present');
});

test('PKO bounties widen the calling range of the covering stack', () => {
  const spot = {
    players: [{ stack: 12, label: 'Shover' }, { stack: 20, label: 'Caller' }],
    sb: 0.5, bb: 1, ante: 1, anteType: 'bb', payouts: [50, 30, 20], model: 'icm'
  };
  const plain = SOL.solvePushFold(spot, { chipCompare: false });
  const pko = SOL.solvePushFold(Object.assign({}, spot, { bounties: [0.35, 0] }), { chipCompare: false });
  ok(pko.seats[1].rangePct > plain.seats[1].rangePct, 'bounty makes the caller wider: ' + pko.seats[1].rangePct + ' vs ' + plain.seats[1].rangePct);
});

test('multi-player solve stays fast and honest (9-max final table)', () => {
  const stacks = [26, 21, 17.5, 14, 11.5, 9, 7, 5.2, 3.8];
  const t0 = Date.now();
  const r = SOL.solvePushFold({
    players: stacks.map(s => ({ stack: s })), sb: 0.5, bb: 1, ante: 1, anteType: 'bb',
    payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3], model: 'icm'
  }, { chipCompare: false });
  const ms = Date.now() - t0;
  eq(r.seats.length, 9);
  ok(r.convergence.exploitability < 1e-3, 'exploitability ' + r.convergence.exploitability);
  ok(r.seats[0].rangePct > 3 && r.seats[0].rangePct < 40, 'UTG shove range sane: ' + r.seats[0].rangePct);
  ok(r.seats[8].rangePct > r.seats[1].rangePct, 'BB calls wider than UTG+1');
  ok(ms < 5000, 'solve time ' + ms + ' ms');
  for (const s of r.seats) ok(s.ev[idx('AA')] >= s.ev[idx('72o')], s.label + ': AA EV >= 72o EV');
});

test('every seat reports EV, diffEV, frequency and range for all 169 hands', () => {
  const r = SOL.solvePushFold({
    players: [{ stack: 12 }, { stack: 12 }, { stack: 12 }], sb: 0.5, bb: 1, ante: 1, anteType: 'bb', payouts: [50, 30, 20], model: 'icm'
  }, { chipCompare: false });
  for (const s of r.seats) {
    eq(s.ev.length, 169); eq(s.diffEV.length, 169); eq(s.freq.length, 169);
    for (let i = 0; i < 169; i++) {
      ok(isFinite(s.ev[i]) && isFinite(s.diffEV[i]) && s.freq[i] >= -1e-9 && s.freq[i] <= 1 + 1e-9);
      close(s.diffEV[i], s.ev[i] - s.foldEV, 1e-12, 'diffEV = ev - foldEV');
    }
  }
  ok(r.icmShare.reduce((a, b) => a + b, 0) > 0.99, 'ICM shares sum to ~1');
});

test('input validation: fewer than two players is rejected', () => {
  const r = SOL.solvePushFold({ players: [{ stack: 10 }], sb: 0.5, bb: 1, payouts: [1], model: 'chip' }, {});
  eq(r.ok, false);
});

summary('solver');
