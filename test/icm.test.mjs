/* ICM engine: exact Malmuth-Harville, bubble factors, bounties. */
import { createRequire } from 'node:module';
import { test, ok, eq, close, inRange, summary } from './helpers.mjs';

const require = createRequire(import.meta.url);
const ICM = require('../dist/icm.js');

/* Independent reference: enumerate every finish order (permutations). */
function refICM(stacks, payouts) {
  const n = stacks.length, eqs = new Array(n).fill(0);
  const total = stacks.reduce((a, b) => a + b, 0);
  (function rec(remaining, denom, prob, place) {
    if (!remaining.length) return;
    for (let i = 0; i < remaining.length; i++) {
      const pl = remaining[i];
      const p = prob * stacks[pl] / denom;
      const next = remaining.slice(0, i).concat(remaining.slice(i + 1));
      eqs[pl] += p * (payouts[place] || 0);
      rec(next, denom - stacks[pl], p, place + 1);
    }
  })(stacks.map((_, i) => i), total, 1, 0);
  return eqs;
}

test('3-player Malmuth-Harville golden case [5000,3000,2000] / [50,30,20]', () => {
  const e = ICM.equity([5000, 3000, 2000], [0.5, 0.3, 0.2]).eq;
  close(e[0], 0.383929, 1e-5, 'player 1 equity');
  close(e[1], 0.327500, 1e-5, 'player 2 equity');
  close(e[2], 0.288571, 1e-5, 'player 3 equity');
});

test('equal stacks give equal equities', () => {
  const e = ICM.equity([1000, 1000, 1000, 1000], [0.4, 0.3, 0.2, 0.1]).eq;
  for (const v of e) close(v, 0.25, 1e-9);
});

test('equities always sum to the prize pool', () => {
  const stacks = [420, 310, 260, 190, 150, 110, 85, 62, 41];
  const pay = [28, 18, 12.5, 9.5, 7.5, 6, 5, 4, 3.5];
  const r = ICM.equity(stacks, ICM.normalizePayouts(pay, stacks.length));
  ok(r.exact && r.method === 'exact');
  const sum = Array.from(r.eq).reduce((a, b) => a + b, 0);
  close(sum, 1, 1e-9, 'sum of equities === total prize pool');
  // raw (unnormalised) payouts simply scale the result
  const raw = ICM.equity(stacks, pay).eq;
  close(Array.from(raw).reduce((a, b) => a + b, 0), pay.reduce((a, b) => a + b, 0), 1e-6, 'raw payouts sum');
});

test('6-player exact match against a permutation-enumeration reference', () => {
  const stacks = [900, 640, 420, 310, 180, 95];
  const pay = ICM.normalizePayouts([30, 20, 14, 9, 6, 4], 6);
  const got = ICM.equity(stacks, pay).eq;
  const ref = refICM(stacks, pay);
  for (let i = 0; i < 6; i++) close(got[i], ref[i], 1e-10, 'seat ' + i);
});

test('9-max final table exact vs 120k-sample Plackett-Luce simulation', () => {
  const stacks = [4200000, 3100000, 2600000, 1900000, 1500000, 1100000, 850000, 620000, 410000];
  const pay = ICM.normalizePayouts([28, 18, 12.5, 9.5, 7.5, 6, 5, 4, 3.5], 9);
  const got = ICM.equity(stacks, pay).eq;
  // independent Monte-Carlo (different PRNG, different code path)
  let seed = 987654321;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 4294967296); };
  const mc = new Array(9).fill(0);
  const N = 60000;
  for (let t = 0; t < N; t++) {
    let left = stacks.slice(), ids = stacks.map((_, i) => i), total = left.reduce((a, b) => a + b, 0);
    for (let place = 0; place < 9; place++) {
      let r = rnd() * total, acc = 0, pick = 0;
      for (let i = 0; i < left.length; i++) { acc += left[i]; if (r < acc) { pick = i; break; } }
      mc[ids[pick]] += pay[place] || 0;
      total -= left[pick]; ids.splice(pick, 1); left.splice(pick, 1);
    }
  }
  for (let i = 0; i < 9; i++) close(got[i], mc[i] / N, 0.006, 'seat ' + i + ' MC agreement');
});

test('zero-stack (busted) players receive the bottom remaining prize', () => {
  const e = ICM.equity([0, 500, 300], [0.5, 0.3, 0.2]).eq;
  close(e[0], 0.2, 1e-12, 'busted player gets 3rd place prize');
  close(e[1] + e[2], 0.8, 1e-12);
});

test('monte-carlo fallback for fields above 10 players is flagged and sums to 1', () => {
  const stacks = Array.from({ length: 14 }, (_, i) => 100 - i * 5);
  const pay = ICM.normalizePayouts(Array.from({ length: 14 }, (_, i) => Math.max(1, 14 - i)), 14);
  const r = ICM.equity(stacks, pay);
  ok(r.exact === false && r.method === 'monte-carlo');
  close(Array.from(r.eq).reduce((a, b) => a + b, 0), 1, 1e-9);
  ok(r.eq[0] > r.eq[13], 'big stack has more equity than short stack');
});

test('bubble factor: risk premium is positive on a satellite bubble', () => {
  // 5 left, 4 paid, equal prizes: everyone is on the bubble
  const stacks = [22, 15, 11, 7, 3.5];
  const pay = ICM.normalizePayouts([25, 25, 25, 25], 5);
  const bm = ICM.bubbleMatrix(stacks, pay);
  const bf = bm.rows[2][0];           // medium stack vs chip leader
  ok(bf.bf > 1.05, 'bubble factor > 1 on the bubble, got ' + bf.bf);
  close(bf.reqEquity, bf.bf / (1 + bf.bf), 1e-12);
  ok(bf.riskPremium > 0.02, 'risk premium should be material, got ' + bf.riskPremium);
});

test('bubble factor: a covering big stack pays less than the short stack', () => {
  const stacks = [60, 40, 30, 8];
  const pay = ICM.normalizePayouts([40, 26, 18, 16], 4);
  const bm = ICM.bubbleMatrix(stacks, pay);
  const bigCoversShort = bm.rows[0][3].bf;     // big stack vs short stack
  const shortVsBig = bm.rows[3][0].bf;         // short stack vs big stack
  ok(shortVsBig > bigCoversShort * 1.05, 'short stack faces the larger bubble factor: ' + shortVsBig + ' vs ' + bigCoversShort);
  ok(shortVsBig > 1.1, 'short stack has a real risk premium: ' + shortVsBig);
  ok(bigCoversShort < 1.1, 'covering big stack pays almost no premium: ' + bigCoversShort);
});

test('bubble factor equals 1.0 when equity is linear in chips', () => {
  const bm = ICM.bubbleMatrix([100, 50], [0.5, 0.5]);
  close(bm.rows[0][1].bf, 1.0, 1e-9);
});

test('chipEV is the winner-takes-all special case: equity == chip share', () => {
  const stacks = [500, 300, 200];
  const e = ICM.equity(stacks, [1, 0, 0]).eq;
  for (let i = 0; i < 3; i++) close(e[i], stacks[i] / 1000, 1e-12);
});

test('bounty equity (proportional eliminator) matches the 2-player closed form', () => {
  const be = ICM.bountyEquity([300, 100], [50, 80]);
  // player 1 busts with prob 100/400 and player 0 collects; vice versa
  close(be[0], (100 / 400) * 80, 1e-12);
  close(be[1], (300 / 400) * 50, 1e-12);
});

test('bounty equity never exceeds the bounty pool', () => {
  const be = ICM.bountyEquity([500, 300, 200, 100], [40, 40, 40, 40]);
  const sum = Array.from(be).reduce((a, b) => a + b, 0);
  ok(sum > 0 && sum <= 160 + 1e-9, 'sum ' + sum);
});

test('payout presets are defined for every documented stage', () => {
  for (const k of ['ft9', 'ft6', 'ft8', 'sng9', 'sng6', 'satellite', 'chipEV']) {
    const w = ICM.presetWeights(k);
    ok(Array.isArray(w) && w.length >= 1, 'preset ' + k);
  }
  close(ICM.presetWeights('sng9').reduce((a, b) => a + b, 0), 100, 1e-9);
  eq(ICM.presetWeights('satellite').length, 4);
});

test('normalizePayouts pads and normalises any positive numbers', () => {
  const p = ICM.normalizePayouts([30, 20, 10], 5);
  close(p[0], 0.5, 1e-12);
  close(p[1], 20 / 60, 1e-12);
  close(p[3], 0, 1e-12);
  close(Array.from(p).reduce((a, b) => a + b, 0), 1, 1e-12);
});

summary('icm');
