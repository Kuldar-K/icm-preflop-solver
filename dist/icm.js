/* ICM — exact Malmuth-Harville tournament equity, bubble factors and
 * progressive-knockout bounty equity.  Zero dependencies, works in the page,
 * a Web Worker and Node.
 *
 * Malmuth-Harville == Plackett-Luce: the probability that player i finishes
 * next (wins) among an alive set S is s_i / sum(S).  The exact DP below is
 * O(n * 2^n) with 2^n <= 1024 for 10 players, i.e. well under 0.1 ms for a
 * 9-handed final table.  Above 10 players a deterministic Monte-Carlo
 * fallback (seeded) is used and flagged in the result.
 */
(function (global) {
  'use strict';

  var EXACT_MAX = 10;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Payout presets use relative weights; they are normalised to fractions of
   * the prize pool (sum = 1) when applied. */
  var PRESETS = {
    ft9: { label: '9-max MTT Final Table', weights: [28, 18, 12.5, 9.5, 7.5, 6, 5, 4, 3.5], paid: 9 },
    ft6: { label: '6-max Final Table', weights: [30, 21, 15, 12, 11, 11], paid: 6 },
    sng9: { label: '9-man SNG 50/30/20', weights: [50, 30, 20], paid: 3 },
    sng6: { label: '6-man SNG 65/35', weights: [65, 35], paid: 2 },
    satellite: { label: 'Satellite Bubble · 5 left · 4 paid', weights: [25, 25, 25, 25], paid: 4 },
    chipEV: { label: 'ChipEV · 100% winner-takes-all', weights: [100], paid: 1 },
    ft8: { label: '8-max MTT Final Table', weights: [29, 19, 13, 9.5, 7.5, 6, 5, 4], paid: 8 },
    mtt15: { label: 'Deep ITM · 15 paid', weights: [20, 13, 9.5, 7.5, 6, 5, 4.2, 3.6, 3.2, 2.8, 2.5, 2.2, 2, 1.8, 1.6], paid: 15 }
  };

  function presetWeights(key) {
    var p = PRESETS[key];
    if (!p) return null;
    return p.weights.slice();
  }

  /* Normalise a payout list (any positive numbers) to fractions summing to 1.
   * Missing places are zeros.  Returns Float64Array of length n. */
  function normalizePayouts(payouts, n) {
    var out = new Float64Array(n);
    var sum = 0, i;
    for (i = 0; i < payouts.length && i < n; i++) { var v = +payouts[i] || 0; out[i] = v; if (v > 0) sum += v; }
    if (sum <= 0) return out;
    for (i = 0; i < n; i++) out[i] /= sum;
    return out;
  }

  /* Exact Malmuth-Harville equities (fractions of the prize pool).
   * Players with 0 chips have already busted: they receive the bottom
   * remaining prizes (in seat order) and the survivors play for the rest. */
  function equityExact(stacks, fracs) {
    var n = stacks.length, i, j, mask;
    var out = new Float64Array(n);
    var aliveIdx = [], deadIdx = [];
    for (i = 0; i < n; i++) (stacks[i] > 0 ? aliveIdx : deadIdx).push(i);
    var m = aliveIdx.length;
    if (m === 0) { for (i = 0; i < n; i++) out[i] = fracs[i] || 0; return out; }
    for (i = 0; i < deadIdx.length; i++) out[deadIdx[i]] = fracs[m + i] || 0;
    if (m === 1) { out[aliveIdx[0]] = fracs[0] || 0; return out; }
    var s = new Float64Array(m), f = new Float64Array(m);
    for (i = 0; i < m; i++) { s[i] = stacks[aliveIdx[i]]; f[i] = fracs[i] || 0; }
    var N = 1 << m;
    var sumS = new Float64Array(N), cnt = new Uint8Array(N), F = new Float64Array(N);
    for (mask = 1; mask < N; mask++) {
      var lb = mask & -mask, k = 31 - Math.clz32(lb);
      sumS[mask] = sumS[mask ^ lb] + s[k];
      cnt[mask] = cnt[mask ^ lb] + 1;
    }
    F[N - 1] = 1;
    for (mask = N - 2; mask >= 1; mask--) {
      var v = 0;
      if (sumS[mask] <= 0) { F[mask] = 0; continue; }
      for (j = 0; j < m; j++) {
        if (mask & (1 << j)) continue;
        var up = mask | (1 << j);
        v += F[up] * (s[j] / sumS[up]);
      }
      F[mask] = v;
    }
    for (mask = 1; mask < N; mask++) {
      var ff = F[mask]; if (ff === 0) continue;
      var place = m - cnt[mask];           // 0-based finish place among the survivors
      var prize = f[place] || 0;
      if (!prize) continue;
      var ss = sumS[mask];
      for (i = 0; i < m; i++) if (mask & (1 << i)) out[aliveIdx[i]] += ff * (s[i] / ss) * prize;
    }
    return out;
  }

  /* Deterministic Monte-Carlo fallback for fields > 10 players. */
  function equityMC(stacks, fracs, samples) {
    var n = stacks.length, out = new Float64Array(n);
    var rnd = mulberry32(0x51ED270B ^ n * 2654435761);
    var idx = new Int32Array(n), s = new Float64Array(n);
    var S = samples || 20000;
    for (var t = 0; t < S; t++) {
      for (var i = 0; i < n; i++) { idx[i] = i; s[i] = stacks[i]; }
      var total = 0;
      for (i = 0; i < n; i++) total += s[i];
      for (var place = 0; place < n; place++) {
        var r = rnd() * total, acc = 0, pick = n - 1;
        for (i = 0; i < n; i++) { acc += s[i]; if (r < acc) { pick = i; break; } }
        out[idx[pick]] += fracs[place] || 0;
        total -= s[pick];
        // swap-remove
        idx[pick] = idx[n - 1 - place]; s[pick] = s[n - 1 - place];
      }
    }
    for (i = 0; i < n; i++) out[i] /= S;
    return out;
  }

  /* Public: ICM equity as a fraction of the prize pool for each player.
   * opts: { payouts: fraction array } (required), { exact: force exact } */
  function equity(stacks, payouts, opts) {
    opts = opts || {};
    var n = stacks.length;
    var fracs = payouts || [];
    if (fracs.length < n) { var f2 = new Float64Array(n); for (var i = 0; i < fracs.length; i++) f2[i] = fracs[i]; fracs = f2; }
    var clean = new Float64Array(n), anyZero = false, total = 0;
    for (i = 0; i < n; i++) { clean[i] = Math.max(0, +stacks[i] || 0); total += clean[i]; if (clean[i] <= 0) anyZero = true; }
    if (!(total > 0)) return { eq: new Float64Array(n), exact: true, method: 'exact' };
    if (n > EXACT_MAX && !opts.exact) {
      var al = [], dead = [];
      for (i = 0; i < n; i++) (clean[i] > 0 ? al : dead).push(i);
      var m = al.length;
      var outc = new Float64Array(n);
      for (i = 0; i < dead.length; i++) outc[dead[i]] = fracs[m + i] || 0;
      if (m > 0) {
        var ss = new Float64Array(m), ff = new Float64Array(m);
        for (i = 0; i < m; i++) { ss[i] = clean[al[i]]; ff[i] = fracs[i] || 0; }
        var sub = equityMC(ss, ff, opts.samples || 20000);
        for (i = 0; i < m; i++) outc[al[i]] = sub[i];
      }
      return { eq: outc, exact: false, method: 'monte-carlo' };
    }
    // Zero-stack players cannot win anything; the DP handles them naturally
    // (s_i = 0 -> zero win probability) as long as at least one stack is > 0.
    return { eq: equityExact(clean, fracs), exact: true, method: 'exact' };
  }

  /* Progressive-knockout bounty equity: expected share of the remaining bounty
   * pool won by each player.  Model ("proportional eliminator"): when a player
   * busts next out of an alive set, the eliminator is drawn chip-proportionally
   * among the survivors.  Bounties for players with 0 chips are ignored. */
  function bountyEquity(stacks, bounties) {
    var n = stacks.length, i, j, mask;
    var out = new Float64Array(n);
    if (!bounties || n > EXACT_MAX) return out;
    var N = 1 << n, sumS = new Float64Array(N), cnt = new Uint8Array(N), F = new Float64Array(N);
    for (mask = 1; mask < N; mask++) {
      var lb = mask & -mask, k = 31 - Math.clz32(lb);
      sumS[mask] = sumS[mask ^ lb] + Math.max(0, stacks[k]);
      cnt[mask] = cnt[mask ^ lb] + 1;
    }
    F[N - 1] = 1;
    for (mask = N - 2; mask >= 1; mask--) {
      var v = 0;
      for (j = 0; j < n; j++) if (!(mask & (1 << j))) { var up = mask | (1 << j); v += F[up] * (Math.max(0, stacks[j]) / sumS[up]); }
      F[mask] = v;
    }
    for (mask = 1; mask < N; mask++) {
      var f = F[mask]; if (f === 0) continue;
      var s = sumS[mask]; if (s <= 0) continue;
      for (j = 0; j < n; j++) {
        if (!(mask & (1 << j))) continue;
        var B = bounties[j] || 0; if (!B) continue;
        var pBust = Math.max(0, stacks[j]) / s;
        if (pBust <= 0) continue;
        var rest = s - Math.max(0, stacks[j]);
        if (rest <= 0) continue;
        for (i = 0; i < n; i++) {
          if (i === j || !(mask & (1 << i))) continue;
          out[i] += f * pBust * (Math.max(0, stacks[i]) / rest) * B;
        }
      }
    }
    return out;
  }

  /* Bubble-factor matrix.
   * bf[i][j] = d$EV(lose) / d$EV(win) for player i gambling against player j
   * (effective stack = min(s_i, s_j)).  Also returns the required calling
   * equity at a 50% ChipEV pot-odds baseline, BF / (1 + BF), and the risk
   * premium in equity points over 50%. */
  function bubbleMatrix(stacks, payouts) {
    var n = stacks.length;
    var base = equity(stacks, payouts).eq;
    var rows = [];
    for (var i = 0; i < n; i++) {
      var row = [];
      for (var j = 0; j < n; j++) {
        if (i === j) { row.push(null); continue; }
        var eff = Math.min(stacks[i], stacks[j]);
        if (!(eff > 0)) { row.push(null); continue; }
        var win = stacks.slice(); win[i] += eff; win[j] -= eff;
        var lose = stacks.slice(); lose[i] -= eff; lose[j] += eff;
        var ew = equity(win, payouts).eq[i], el = equity(lose, payouts).eq[i];
        var dWin = ew - base[i], dLose = base[i] - el;
        var bf = dWin > 1e-12 ? dLose / dWin : (dLose > 0 ? 99 : 1);
        var req = bf / (1 + bf);
        row.push({ bf: bf, dWin: dWin, dLose: dLose, reqEquity: req, riskPremium: req - 0.5 });
      }
      rows.push(row);
    }
    return { base: base, rows: rows };
  }

  /* Bubble factor for one directional matchup, reusable for the solver. */
  function bubbleFactor(stacks, payouts, i, j) {
    var eff = Math.min(stacks[i], stacks[j]);
    if (!(eff > 0)) return 1;
    var base = equity(stacks, payouts).eq[i];
    var win = stacks.slice(); win[i] += eff; win[j] -= eff;
    var lose = stacks.slice(); lose[i] -= eff; lose[j] += eff;
    var dWin = equity(win, payouts).eq[i] - base;
    var dLose = base - equity(lose, payouts).eq[i];
    return dWin > 1e-12 ? dLose / dWin : 99;
  }

  global.ICM = global.ICM || {};
  global.ICM.engine = {
    EXACT_MAX: EXACT_MAX,
    PRESETS: PRESETS,
    presetWeights: presetWeights,
    normalizePayouts: normalizePayouts,
    equity: equity,
    equityExact: equityExact,
    bountyEquity: bountyEquity,
    bubbleMatrix: bubbleMatrix,
    bubbleFactor: bubbleFactor,
    mulberry32: mulberry32
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.ICM.engine;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
