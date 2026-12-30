/* ICM Solver — multi-player push/fold Nash, facing-open-raise resteal EV,
 * node locking and ChipEV comparison.  Runs in a Web Worker (and Node).
 *
 * Game model (documented in README):
 *   - Player 0 (the pusher / first to act) shoves all-in or folds.
 *   - Each player behind, in action order, calls all-in or folds.
 *   - At most one caller reaches showdown in the exact model; the probability
 *     and cost of an overcall is added through an explicit multiway
 *     approximation (see multiwayNote).
 *   - Preflop equities come from the 169x169 table with card-removal
 *     weighting (B[h][k] = expected fraction of class-k combos not blocked by
 *     a hand from class h).
 */
(function (global) {
  'use strict';
  var ICM = global.ICM.engine;
  var EQ = global.ICMEQ;
  var N = 169;

  /* ------------------------------------------------------------------ */
  /* Shared matrices (built once, lazily)                                */
  /* ------------------------------------------------------------------ */
  var SHARED = null;
  function shared() {
    if (SHARED) return SHARED;
    var eq = new Float64Array(N * N), blk = new Float64Array(N * N), w = new Float64Array(N);
    var i, j;
    for (i = 0; i < N; i++) { w[i] = EQ.COMBO_COUNT(i) / 1326; }
    for (i = 0; i < N; i++) {
      var ci = EQ.COMBO_COUNT(i);
      for (j = 0; j < N; j++) {
        eq[i * N + j] = EQ.eq(i, j);
      }
    }
    // blocker matrix: average fraction of class-j combos left, given class i
    for (i = 0; i < N; i++) {
      var combosI = EQ.combos(i), ci2 = combosI.length;
      for (j = 0; j < N; j++) {
        if (i === j) { blk[i * N + j] = 1; continue; } // self blocker handled via avg below
        var combosJ = EQ.combos(j), cj = combosJ.length, tot = 0;
        for (var a = 0; a < ci2; a++) {
          var c0 = combosI[a][0], c1 = combosI[a][1], left = 0;
          for (var b = 0; b < cj; b++) {
            var d0 = combosJ[b][0], d1 = combosJ[b][1];
            if (d0 !== c0 && d0 !== c1 && d1 !== c0 && d1 !== c1) left++;
          }
          tot += left / cj;
        }
        blk[i * N + j] = tot / ci2;
      }
    }
    // self-blocker: average fraction of class-i combos left given a class-i hand
    for (i = 0; i < N; i++) {
      var cs = EQ.combos(i), n = cs.length, s = 0;
      for (var a2 = 0; a2 < n; a2++) {
        var left2 = 0;
        for (var b2 = 0; b2 < n; b2++) {
          if (cs[b2][0] !== cs[a2][0] && cs[b2][0] !== cs[a2][1] && cs[b2][1] !== cs[a2][0] && cs[b2][1] !== cs[a2][1]) left2++;
        }
        s += left2 / n;
      }
      blk[i * N + i] = s / n;
    }
    // strength vs random hand (used for "top X%" ranges)
    var strength = new Float64Array(N), order = [];
    for (i = 0; i < N; i++) {
      var acc = 0, tot2 = 0;
      for (j = 0; j < N; j++) { var ww = w[j] * blk[i * N + j]; acc += ww * eq[i * N + j]; tot2 += ww; }
      strength[i] = acc / tot2;
      order.push(i);
    }
    order.sort(function (a, b) { return strength[b] - strength[a] || a - b; });
    var cum = new Float64Array(N);
    for (i = 0; i < N; i++) cum[i] = (i ? cum[i - 1] : 0) + w[order[i]];
    // den[h] = sum_k w[k] * blk[h][k] : probability a random hand does not conflict with h
    var den = new Float64Array(N);
    for (i = 0; i < N; i++) {
      var sden = 0;
      for (j = 0; j < N; j++) sden += w[j] * blk[i * N + j];
      den[i] = sden > 0 ? sden : 1;
    }
    // wB[h][k] = w[k] * blk[h][k] : joint probability weight of class k given hand h
    var wB = new Float64Array(N * N);
    for (i = 0; i < N; i++) for (j = 0; j < N; j++) wB[i * N + j] = w[j] * blk[i * N + j];
    SHARED = { eq: eq, blk: blk, wB: wB, w: w, strength: strength, order: order, cum: cum, den: den };
    return SHARED;
  }

  /* Top X% range (by equity vs a random hand).  Returns Float64Array(169). */
  function topRange(pct, opts) {
    var S = shared(), out = new Float64Array(N);
    pct = Math.max(0, Math.min(100, +pct || 0));
    if (pct <= 0) return out;
    var target = pct / 100;
    for (var i = 0; i < N; i++) {
      var idx = S.order[i];
      if (S.cum[i] <= target + 1e-9) out[idx] = 1;
      else if (i > 0 && S.cum[i - 1] < target - 1e-9) out[idx] = 1; // include the boundary class whole
      else break;
    }
    if (opts && opts.full && pct >= 100) out.fill(1);
    return out;
  }

  function rangePct(range) {
    var S = shared(), s = 0;
    for (var i = 0; i < N; i++) s += (range[i] || 0) * S.w[i];
    return s * 100;
  }

  function rangeCombos(range) {
    var S = shared(), s = 0;
    for (var i = 0; i < N; i++) s += (range[i] || 0) * EQ.COMBO_COUNT(i);
    return s;
  }

  /* Compact range string (HRC / Equilab / Pio syntax). */
  function rangeToText(range, opts) {
    opts = opts || {};
    var freqToBin = opts.allInclusive ? 1e-9 : 0.5;
    var on = new Uint8Array(N), anyFrac = false, i;
    for (i = 0; i < N; i++) { var f = range[i] || 0; if (f > 1e-6 && f < 1 - 1e-6) anyFrac = true; on[i] = f >= freqToBin ? 1 : 0; }
    var parts = [];
    // pairs
    var runStart = -1;
    for (i = 0; i <= 13; i++) {
      var p = i < 13 ? on[i] : 0;
      if (p && runStart < 0) runStart = i;
      if (!p && runStart >= 0) {
        var lo = runStart, hi = i - 1;
        if (lo === 0) parts.push(EQ.LABELS[hi] + '+');
        else parts.push(EQ.LABELS[lo] + '-' + EQ.LABELS[hi]);
        runStart = -1;
      }
    }
    // suited / offsuit, grouped by high card
    for (var kind = 0; kind < 2; kind++) {
      var base = kind === 0 ? 13 : 91, suf = kind === 0 ? 's' : 'o';
      for (var hi2 = 0; hi2 < 13; hi2++) {
        var start = -1;
        for (var lo2 = hi2 + 1; lo2 <= 13; lo2++) {
          var idx = lo2 <= 12 ? classOf(hi2, lo2, kind === 0) : -1;
          var v = idx >= 0 ? on[idx] : 0;
          if (v && start < 0) start = lo2;
          if (!v && start >= 0) {
            var a = start, b = lo2 - 1;
            var hc = EQ.GRID_RANKS[hi2], l1 = EQ.GRID_RANKS[a], l2 = EQ.GRID_RANKS[b];
            if (start === hi2 + 1) parts.push(hc + l2 + suf + '+');
            else if (a === b) parts.push(hc + l1 + suf);
            else parts.push(hc + l1 + suf + '-' + hc + l2 + suf);
            start = -1;
          }
        }
      }
    }
    if (!parts.length) return '(empty)';
    return parts.join(', ');
  }
  function classOf(hi, lo, suited) {
    var off = 0;
    for (var k = 0; k < hi; k++) off += 12 - k;
    off += lo - hi - 1;
    return (suited ? 13 : 91) + off;
  }

  /* ------------------------------------------------------------------ */
  /* Spot preparation                                                    */
  /* ------------------------------------------------------------------ */
  var LABELS = {
    2: ['SB/BTN', 'BB'],
    3: ['BTN', 'SB', 'BB'],
    4: ['CO', 'BTN', 'SB', 'BB'],
    5: ['HJ', 'CO', 'BTN', 'SB', 'BB'],
    6: ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
    7: ['UTG', 'MP', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
    8: ['UTG', 'UTG+1', 'MP', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
    9: ['UTG', 'UTG+1', 'MP', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB']
  };
  function labelsFor(n) { return (LABELS[n] || LABELS[9]).slice(0, n); }

  function prepare(spot) {
    var n = spot.players.length;
    var s = new Float64Array(n), post = new Float64Array(n), labels = [];
    var i;
    for (i = 0; i < n; i++) { s[i] = Math.max(0, +spot.players[i].stack || 0); labels.push(spot.players[i].label || labelsFor(n)[i]); }
    var sb = +spot.sb || 0, bb = +spot.bb || 0;
    var sbIdx = n === 2 ? 0 : n - 2, bbIdx = n - 1;
    post[sbIdx] += Math.min(sb, s[sbIdx]);
    post[bbIdx] += Math.min(bb, Math.max(0, s[bbIdx] - post[bbIdx]));
    var ante = +spot.ante || 0, anteType = spot.anteType || (ante > 0 ? 'bb' : 'none');
    if (ante > 0 && anteType !== 'none') {
      if (anteType === 'bb') post[bbIdx] += Math.min(ante, Math.max(0, s[bbIdx] - post[bbIdx]));
      else for (i = 0; i < n; i++) post[i] += Math.min(ante, Math.max(0, s[i] - post[i]));
    }
    var r = new Float64Array(n), total = 0;
    for (i = 0; i < n; i++) { r[i] = Math.max(0, s[i] - post[i]); total += s[i]; }
    var fracs = ICM.normalizePayouts(spot.payouts || [1], n);
    var model = spot.model === 'chip' ? 'chip' : 'icm';
    if (model === 'chip') { fracs = new Float64Array(n); fracs[0] = 1; }
    var bounties = null;
    if (spot.bounties && spot.bounties.length) {
      bounties = new Float64Array(n);
      for (i = 0; i < n; i++) bounties[i] = Math.max(0, +spot.bounties[i] || 0);
    }
    return {
      n: n, s: s, post: post, r: r, labels: labels, sbIdx: sbIdx, bbIdx: bbIdx,
      sb: sb, bb: bb, ante: ante, anteType: anteType, total: total, fracs: fracs,
      bounties: bounties, model: model
    };
  }

  /* ICM equity vector of a final stack vector (prize + bounty). */
  function icmV(stacks, fracs, bounties, creditTo) {
    var e = ICM.equity(stacks, fracs).eq;
    if (bounties) {
      var n = stacks.length, surv = bounties.slice();
      for (var i = 0; i < n; i++) {
        if (stacks[i] <= 0 && surv[i] > 0) {
          if (creditTo != null && creditTo !== i && stacks[creditTo] > 0) e[creditTo] += surv[i];
          surv[i] = 0;
        }
      }
      var be = ICM.bountyEquity(stacks, surv);
      for (i = 0; i < n; i++) e[i] += be[i];
    }
    return e;
  }

  /* ------------------------------------------------------------------ */
  /* Push / fold                                                         */
  /* ------------------------------------------------------------------ */
  function solvePushFold(spot, opts) {
    opts = opts || {};
    var t0 = Date.now();
    var P = prepare(spot), n = P.n, k = n - 1;
    var S = shared();
    var eqM = S.eq, blkM = S.blk, w = S.w, wB = S.wB;
    var i, h, j;
    if (n < 2) return { ok: false, error: 'need at least 2 players' };

    var fracs = P.fracs, bounties = P.bounties, s = P.s, post = P.post, r = P.r;
    var deadChips = Math.max(0, +spot.dead || 0);

    /* ---- outcome stack vectors ---- */
    // pot when the pusher folds (everyone folds to the BB)
    var foldStacks = new Float64Array(n);
    for (i = 0; i < n; i++) foldStacks[i] = s[i] - post[i];
    var potAll = 0; for (i = 0; i < n; i++) potAll += post[i];
    foldStacks[P.bbIdx] += potAll + deadChips;
    var V_foldPusher = icmV(foldStacks, fracs, bounties, null);

    // pusher shoves, everyone folds
    var allFold = new Float64Array(n);
    for (i = 0; i < n; i++) allFold[i] = s[i] - post[i];
    allFold[0] += potAll + deadChips;
    var V_allFold = icmV(allFold, fracs, bounties, null);

    // caller i calls: win / lose vectors
    var Vwin = [], Vlose = [], effArr = [];
    for (i = 1; i < n; i++) {
      var eff = Math.min(s[0], s[i]);
      var dead = 0;
      for (j = 1; j < n; j++) if (j !== i) dead += post[j];
      var stW = new Float64Array(n), stL = new Float64Array(n);
      // pusher wins
      for (j = 0; j < n; j++) stL[j] = s[j] - post[j];
      stL[0] = s[0] + eff + dead + deadChips; stL[i] = s[i] - eff;
      // caller wins
      for (j = 0; j < n; j++) stW[j] = s[j] - post[j];
      stW[i] = s[i] + eff + dead + deadChips; stW[0] = s[0] - eff;
      Vwin[i] = icmV(stW, fracs, bounties, i);
      Vlose[i] = icmV(stL, fracs, bounties, 0);
      effArr[i] = eff;
    }

    /* ---- 3-way (overcall) outcome vectors for every caller pair ----
     * Side pots ARE modelled: main pot = 3 * min(contribution) + dead, and any
     * excess forms a heads-up side pot between the two largest contributors.
     * slots[mainSlot][sideSlot] = ICM vector, mainSlot 0=pusher 1=caller a 2=caller b,
     * sideSlot 0 = top contributor, 1 = second contributor. */
    var V3 = {};
    function threeWayVec(a, b) {
      var key = a * 16 + b;
      if (V3[key]) return V3[key];
      var c = [s[0], Math.min(s[a], s[0]), Math.min(s[b], s[0])];
      var who = [0, a, b];
      var m = Math.min(c[0], c[1], c[2]);
      var deadP = 0;
      for (j = 1; j < n; j++) if (j !== a && j !== b) deadP += post[j];
      var mainPot = 3 * m + deadP + deadChips;
      var ord = [0, 1, 2].sort(function (x, y) { return (c[y] - c[x]) || (x - y); });
      var t1 = ord[0], t2 = ord[1];
      var sidePot = (c[t1] - m) + (c[t2] - m);
      var base = new Float64Array(n);
      for (j = 0; j < n; j++) base[j] = s[j] - post[j];
      function vec(mainSlot, sideSlot) {
        var st = new Float64Array(n);
        for (j = 0; j < n; j++) st[j] = base[j];
        st[0] = s[0] - c[0]; st[a] = s[a] - c[1]; st[b] = s[b] - c[2];
        st[who[mainSlot]] += mainPot;
        if (sidePot > 0) st[who[sideSlot === 0 ? t1 : t2]] += sidePot;
        return icmV(st, fracs, bounties, who[mainSlot]);
      }
      var slots = [];
      for (var ms = 0; ms < 3; ms++) {
        var v1 = vec(ms, 1);
        slots.push([vec(ms, 0), v1]);
      }
      V3[key] = { slots: slots, top: [t1, t2], who: who, hasSide: sidePot > 0 };
      return V3[key];
    }

    /* ---- strategies ---- */
    var locked = opts.locked || {};
    var pi = new Float64Array(N).fill(1);
    var sig = [];
    for (i = 1; i < n; i++) sig[i] = new Float64Array(N);
    if (locked[0]) pi = Float64Array.from(locked[0]);
    for (i = 1; i < n; i++) if (locked[i]) sig[i] = Float64Array.from(locked[i]);
    var avgPi = new Float64Array(pi), avgSig = [];
    for (i = 1; i < n; i++) avgSig[i] = new Float64Array(sig[i]);

    var maxIter = opts.maxIter || 120;
    var lam = opts.lambda || 0.28;
    var tol = opts.tol == null ? 4e-5 : opts.tol;

    var eqC = new Float64Array(N);      // caller hand equity vs pusher range (blocker adj.)
    var eqP = [];                        // pusher hand equity vs caller i range
    for (i = 1; i < n; i++) eqP[i] = new Float64Array(N);
    var q = new Float64Array(n), eAvg = new Float64Array(n);
    var diffP = new Float64Array(N), foldP = 0;
    var diffC = [], foldC = new Float64Array(n);
    var evShove = new Float64Array(N), evCall = [], evFoldC = new Float64Array(n);

    function eqVsRange(weights, out) {
      // blocker-adjusted equity of each hand class against a weighted range
      for (var hh = 0; hh < N; hh++) {
        var base = hh * N, num = 0, den = 0;
        for (var kk = 0; kk < N; kk++) {
          var wt = weights[kk];
          if (wt === 0) continue;
          var wb = wt * blkM[base + kk];
          if (wb === 0) continue;
          num += wb * eqM[base + kk];
          den += wb;
        }
        out[hh] = den > 0 ? num / den : 0.5;
      }
    }
    function rangeShare(weights) {
      var sp = 0, sw = 0;
      for (var kk = 0; kk < N; kk++) { var wt = weights[kk]; if (wt > 0) { sp += wt; sw += wt * w[kk]; } }
      return sw > 0 ? sw : 0;
    }
    function avgEquityVsRange(weights, vsWeights) {
      // average equity of the hands in `weights` (weighted by combo share) against `vsWeights`
      var tot = 0, num = 0;
      for (var a = 0; a < N; a++) {
        var wa = weights[a] * w[a];
        if (wa <= 0) continue;
        var base = a * N, nn = 0, dd = 0;
        for (var b = 0; b < N; b++) {
          var wb = vsWeights[b];
          if (wb === 0) continue;
          var x = wb * blkM[base + b];
          nn += x * eqM[base + b]; dd += x;
        }
        if (dd > 0) { num += wa * (nn / dd); tot += wa; }
      }
      return tot > 0 ? num / tot : 0.5;
    }

    /* Three-way equity shares from pairwise equities (strength-ratio model). */
    function shares3(eAB, eAC, eBC) {
      function cl(x) { x = +x; if (!(x > 0)) x = 0.02; if (x > 1) x = 0.98; if (x < 0.02) x = 0.02; return x; }
      var rAB = (1 - cl(eAB)) / cl(eAB), rAC = (1 - cl(eAC)) / cl(eAC), rBC = (1 - cl(eBC)) / cl(eBC);
      var sA = 1 / (1 + rAB + rAC), sB = 1 / (1 + 1 / rAB + rBC), sC = 1 / (1 + 1 / rAC + 1 / rBC);
      var t = sA + sB + sC;
      return [sA / t, sB / t, sC / t];
    }
    /* Blocker-adjusted equity of every class against a sparse list of classes. */
    function eqVsSparse(nz, weights, out) {
      for (var hh = 0; hh < N; hh++) {
        var base = hh * N, num = 0, den = 0;
        for (var z = 0; z < nz.length; z++) {
          var kk = nz[z], wb = weights[kk] * blkM[base + kk];
          if (wb === 0) continue;
          num += wb * eqM[base + kk]; den += wb;
        }
        out[hh] = den > 0 ? num / den : 0.5;
      }
    }

    var exploit = Infinity, iters = 0, maxDelta = 1;
    var multiOn = opts.overcalls !== false;
    var denH = S.den;
    var qc = [];
    for (i = 1; i < n; i++) qc[i] = new Float64Array(N);
    var pOnlyH = new Float64Array(n);
    var brAcc = new Float64Array(n), curAcc = new Float64Array(n);
    var newPi = new Float64Array(N), newS = new Float64Array(N);

    for (var iter = 0; iter < maxIter; iter++) {
      iters = iter + 1;
      /* ---------- caller side: equity vs pusher range ---------- */
      for (h = 0; h < N; h++) {
        var baseC = h * N, numC = 0, denC = 0;
        for (var kC = 0; kC < N; kC++) {
          var pv = pi[kC]; if (pv === 0) continue;
          var wbC = pv * wB[baseC + kC];
          numC += wbC * eqM[baseC + kC]; denC += wbC;
        }
        eqC[h] = denC > 0 ? numC / denC : 0.5;
      }

      // per caller: call probability (unconditional, and blocker-aware per pusher hand),
      // average calling-range equity, and the pusher's equity against that range
      for (i = 1; i < n; i++) {
        var wi = sig[i], qq = 0;
        for (h = 0; h < N; h++) qq += wi[h] * w[h];
        q[i] = qq;
        var eAcc = 0, eDen = 0;
        for (h = 0; h < N; h++) { var wh = wi[h] * w[h]; if (wh > 0) { eAcc += wh * eqC[h]; eDen += wh; } }
        eAvg[i] = eDen > 1e-12 ? eAcc / eDen : 0.5;
        var qci = qc[i], eqPi = eqP[i];
        if (qq <= 0) { qci.fill(0); eqPi.fill(0.5); continue; }
        for (h = 0; h < N; h++) {
          var baseq = h * N, acc2 = 0, num2 = 0;
          for (var kk2 = 0; kk2 < N; kk2++) {
            var sv = wi[kk2]; if (sv === 0) continue;
            var wb2 = sv * wB[baseq + kk2];
            acc2 += wb2; num2 += wb2 * eqM[baseq + kk2];
          }
          qci[h] = acc2 / denH[h];
          eqPi[h] = acc2 > 0 ? num2 / acc2 : 0.5;
        }
      }

      /* ---------- pusher EV (sequential: the first caller in order takes the pot) ---------- */
      var pNone = 1;
      for (i = 1; i < n; i++) pNone *= (1 - q[i]);
      var pFirst = new Float64Array(n), sumFirst = 0;
      for (i = 1; i < n; i++) {
        var prf = q[i];
        for (j = 1; j < i; j++) prf *= (1 - q[j]);
        pFirst[i] = prf; sumFirst += prf;
      }
      foldP = V_foldPusher[0];
      for (h = 0; h < N; h++) {
        var pNoneH = 1, ev = 0, acc = 1;
        for (i = 1; i < n; i++) {
          var qiH = qc[i][h];
          var pIsFirst = acc * qiH;
          if (pIsFirst > 1e-12) {
            var eqv = eqP[i][h];
            ev += pIsFirst * (eqv * Vlose[i][0] + (1 - eqv) * Vwin[i][0]);
          }
          acc *= (1 - qiH);
        }
        pNoneH = acc;
        ev += pNoneH * V_allFold[0];
        pOnlyH[1] = pNoneH;
        evShove[h] = ev;
        diffP[h] = ev - foldP;
      }

      /* ---------- caller EVs ---------- */
      var eqHOcache = {};
      for (i = 1; i < n; i++) {
        var oc = -1;
        if (multiOn && i < n - 1) {
          for (j = i + 1; j < n; j++) if (oc < 0 || q[j] > q[oc]) oc = j;
        }
        var w3c = (oc > 0) ? threeWayVec(Math.min(i, oc), Math.max(i, oc)) : null;
        var eqHO = null;
        if (w3c) {
          if (!eqHOcache[oc]) { var tmp = new Float64Array(N); eqVsRange(sig[oc], tmp); eqHOcache[oc] = tmp; }
          eqHO = eqHOcache[oc];
        }
        var ePO = oc > 0 ? eAvg[oc] : 0.5;
        var qSideC = 0.5, eABc = 0.5;
        if (w3c) {
          if (!w3c.hasSide) qSideC = 1;
          else if (w3c.who[w3c.top[0]] === 0) qSideC = 1 - eAvg[w3c.who[w3c.top[1]]];
          else {
            var loC = Math.min(i, oc), hiC = Math.max(i, oc);
            if (!V3['e' + loC + '_' + hiC]) {
              V3['e' + loC + '_' + hiC] = avgEquityVsRange(sig[loC], sig[hiC]);
            }
            eABc = V3['e' + loC + '_' + hiC];
            qSideC = eABc;
          }
        }
        var dc = diffC[i] || (diffC[i] = new Float64Array(N));
        var ec = evCall[i] || (evCall[i] = new Float64Array(N));
        var foldRef = 0, siC = sig[i];
        var brCacc = 0, curCacc = 0;
        for (h = 0; h < N; h++) {
          // overcall probability for this hand
          var ocNone = 1;
          for (j = i + 1; j < n; j++) ocNone *= (1 - qc[j][h]);
          var pOc = 1 - ocNone;
          // fold EV: folding ends hero's involvement (standard single-caller model)
          var fev = V_allFold[i];
          if (h === 0) foldRef = fev;
          var e1 = eqC[h];
          var hu = e1 * Vwin[i][i] + (1 - e1) * Vlose[i][i];
          var val = hu;
          if (w3c && pOc > 1e-12) {
            // side-pot win probability for this exact hand
            var qS = 1;
            if (w3c.hasSide) {
              var sp1 = w3c.who[w3c.top[0]], sp2 = w3c.who[w3c.top[1]];
              if (sp1 === 0 && sp2 === i) qS = 1 - e1;
              else if (sp2 === 0 && sp1 === i) qS = 1 - e1;
              else if (sp1 === 0) qS = 1 - eAvg[sp2];
              else if (sp2 === 0) qS = 1 - eAvg[sp1];
              else if (sp1 === i) qS = eqHO[h];
              else if (sp2 === i) qS = 1 - eqHO[h];
              else qS = eABc;
            }
            // slot order: 0 = pusher, 1 = lower-index caller, 2 = higher-index caller
            var ePA2, ePB2, eBC2;
            if (i < oc) { ePA2 = 1 - e1; ePB2 = 1 - ePO; eBC2 = eqHO[h]; }
            else { ePA2 = 1 - ePO; ePB2 = 1 - e1; eBC2 = 1 - eqHO[h]; }
            var sh3c = shares3(ePA2, ePB2, eBC2);
            var v3 = 0;
            for (var ms2 = 0; ms2 < 3; ms2++) v3 += sh3c[ms2] * (qS * w3c.slots[ms2][0][i] + (1 - qS) * w3c.slots[ms2][1][i]);
            val = (1 - pOc) * hu + pOc * v3;
          }
          ec[h] = val;
          dc[h] = val - fev;
          var mx = val > fev ? val : fev;
          brCacc += w[h] * mx;
          curCacc += w[h] * (siC[h] * val + (1 - siC[h]) * fev);
        }
        brAcc[i] = brCacc; curAcc[i] = curCacc;
        evFoldC[i] = foldRef;
      }

      /* ---------- best responses + damped update ---------- */
      maxDelta = 0;
      var expMax = 0;
      // pusher
      if (!locked[0]) {
        var brP = 0, curP = 0;
        for (h = 0; h < N; h++) {
          var best = diffP[h] > 0 ? 1 : 0;
          newPi[h] = best;
          brP += w[h] * Math.max(evShove[h], foldP);
          curP += w[h] * (pi[h] * evShove[h] + (1 - pi[h]) * foldP);
          var d = Math.abs(best - pi[h]); if (d > maxDelta) maxDelta = d;
        }
        expMax = Math.max(expMax, brP - curP);
        for (h = 0; h < N; h++) pi[h] = pi[h] + lam * (newPi[h] - pi[h]);
      }
      for (i = 1; i < n; i++) {
        if (locked[i]) continue;
        var si = sig[i];
        for (h = 0; h < N; h++) {
          var b = diffC[i][h] > 0 ? 1 : 0;
          newS[h] = b;
          var dd = Math.abs(b - si[h]); if (dd > maxDelta) maxDelta = dd;
        }
        expMax = Math.max(expMax, brAcc[i] - curAcc[i]);
        for (h = 0; h < N; h++) si[h] = si[h] + lam * (newS[h] - si[h]);
      }
      exploit = expMax;
      if (maxDelta < 2.5e-4 || exploit < tol) break;
      if (iter > 20 && exploit < tol * 4) break;
    }

    /* ---------- assemble result ---------- */
    var seats = [];
    var seat0 = {
      index: 0, label: P.labels[0], role: 'pusher', action: 'shove',
      stack: s[0], effBB: r[0] / P.bb, posted: post[0],
      foldEV: foldP, ev: evShove, diffEV: diffP,
      freq: pi, rangePct: rangePct(pi), combos: rangeCombos(pi),
      locked: !!locked[0]
    };
    seats.push(seat0);
    for (i = 1; i < n; i++) {
      seats.push({
        index: i, label: P.labels[i], role: 'caller', action: 'call',
        stack: s[i], effBB: r[i] / P.bb, posted: post[i],
        foldEV: evFoldC[i], ev: evCall[i], diffEV: diffC[i],
        freq: sig[i], rangePct: rangePct(sig[i]), combos: rangeCombos(sig[i]),
        callProb: q[i], locked: !!locked[i], effective: effArr[i]
      });
    }
    // chipEV comparison: same spot with a winner-takes-all payout
    var chip = null;
    if (opts.chipCompare !== false) {
      var chipSpot = {};
      for (var key in spot) chipSpot[key] = spot[key];
      chipSpot.model = 'chip';
      chipSpot.bounties = null;
      try {
        var cs = solvePushFold(chipSpot, { maxIter: Math.min(maxIter, 90), locked: opts.locked, chipCompare: false, overcalls: opts.overcalls, lambda: opts.lambda });
        chip = {
          seats: cs.seats.map(function (x) {
            return {
              index: x.index, foldEV: x.foldEV, diffEV: x.diffEV, freq: x.freq,
              rangePct: x.rangePct, ev: x.ev
            };
          }),
          totalChips: P.total,
          convergence: cs.convergence
        };
      } catch (e) { chip = null; }
    }

    var bm = ICM.bubbleMatrix(s, fracs);
    var icmBase = ICM.equity(s, fracs).eq;
    var chipBase = new Float64Array(n);
    for (i = 0; i < n; i++) chipBase[i] = s[i] / P.total;

    return {
      ok: true, mode: 'pushfold', n: n, labels: P.labels,
      stacks: Array.prototype.slice.call(s), posts: Array.prototype.slice.call(post),
      sb: P.sb, bb: P.bb, ante: P.ante, anteType: P.anteType,
      totalChips: P.total, payouts: Array.prototype.slice.call(fracs),
      bounties: bounties ? Array.prototype.slice.call(bounties) : null,
      model: P.model,
      seats: seats,
      bubble: { base: Array.prototype.slice.call(bm.base), rows: bm.rows },
      icmShare: Array.prototype.slice.call(icmBase),
      chipShare: Array.prototype.slice.call(chipBase),
      chip: chip,
      prob: { none: pNone, firstCaller: sumFirst },
      convergence: { iterations: iters, exploitability: exploit, maxDelta: maxDelta, ms: Date.now() - t0 },
      multiway: multiOn ? 'overcall probability + 3-way share approximation' : 'single-caller (overcalls ignored)'
    };
  }

  /* ------------------------------------------------------------------ */
  /* Mode B: facing an open raise (3-bet shove / resteal)                */
  /* ------------------------------------------------------------------ */
  function solveResteal(spot, opts) {
    opts = opts || {};
    var t0 = Date.now();
    var P = prepare(spot), n = P.n;
    var S = shared(), eqM = S.eq, blkM = S.blk, w = S.w;
    var i, h, j;
    if (n < 2) return { ok: false, error: 'need at least 2 players' };
    var fracs = P.fracs, bounties = P.bounties, s = P.s, post = P.post;

    var openTo = +spot.openTo || (2 * P.bb);
    var hero = 1;                       // players: [0] = opener, [1] = hero, [2..] = others (fold)
    var rangeOpen = spot.openerRange || topRange(+spot.openerRangePct || 40);
    var rangeCall = spot.openerCall || topRange(+spot.openerCallPct || 8);
    // call range must be a subset of the opening range
    var callW = new Float64Array(N), openW = new Float64Array(N);
    var openMass = 0, callMass = 0;
    for (i = 0; i < N; i++) {
      openW[i] = rangeOpen[i] || 0;
      callW[i] = (rangeCall[i] || 0) * openW[i];
      openMass += w[i] * openW[i];
      callMass += w[i] * callW[i];
    }
    var pCall = openMass > 0 ? callMass / openMass : 0;

    // dead money = posts of everyone except opener and hero
    var dead = 0;
    for (j = 2; j < n; j++) dead += post[j];
    dead += Math.max(0, +spot.dead || 0);
    var openerPost = post[0], heroPost = post[1];

    // hero folds: opener wins the pot (their raise comes back plus hero's post + dead)
    var foldStacks = new Float64Array(n);
    for (i = 0; i < n; i++) foldStacks[i] = s[i] - post[i];
    foldStacks[0] += post[0] + heroPost + dead;
    var V_fold = icmV(foldStacks, fracs, bounties, null);

    // hero shoves, opener folds
    var ofStacks = new Float64Array(n);
    for (i = 0; i < n; i++) ofStacks[i] = s[i] - post[i];
    ofStacks[1] += openTo + post[1] + dead;   // hero wins opener's raise + own post + dead
    ofStacks[0] -= (openTo - post[0]);
    var V_openFolds = icmV(ofStacks, fracs, bounties, null);

    // opener calls: effective stack
    var eff = Math.min(s[1], s[0]);
    var callStacksWin = new Float64Array(n), callStacksLose = new Float64Array(n);
    for (i = 0; i < n; i++) { callStacksWin[i] = s[i] - post[i]; callStacksLose[i] = s[i] - post[i]; }
    // hero wins: pot = 2*eff + dead
    callStacksWin[1] = s[1] + eff + dead; callStacksWin[0] = s[0] - eff;
    callStacksLose[0] = s[0] + eff + dead; callStacksLose[1] = s[1] - eff;
    var V_win = icmV(callStacksWin, fracs, bounties, 1);
    var V_lose = icmV(callStacksLose, fracs, bounties, 0);

    // hero's equity vs the opener's calling range (blocker adjusted)
    var eqCall = new Float64Array(N);
    for (h = 0; h < N; h++) {
      var base = h * N, num = 0, den = 0;
      for (var kk = 0; kk < N; kk++) {
        var wt = callW[kk]; if (wt === 0) continue;
        var wb = wt * blkM[base + kk];
        num += wb * eqM[base + kk]; den += wb;
      }
      eqCall[h] = den > 0 ? num / den : 0.5;
    }

    var foldEV = V_fold[1];
    var ev = new Float64Array(N), diff = new Float64Array(N);
    for (h = 0; h < N; h++) {
      ev[h] = (1 - pCall) * V_openFolds[1] + pCall * (eqCall[h] * V_win[1] + (1 - eqCall[h]) * V_lose[1]);
      diff[h] = ev[h] - foldEV;
    }
    // required fold equity for a break-even shove with a 35% equity hand
    var beFoldEq = null;
    {
      var eqRef = 0.35;
      var evCallRef = eqRef * V_win[1] + (1 - eqRef) * V_lose[1];
      var gainOpenFold = V_openFolds[1] - foldEV;
      var gainCall = evCallRef - foldEV;
      if (gainOpenFold > 0 && gainCall < 0) beFoldEq = gainCall / (gainCall - gainOpenFold);
      else if (gainOpenFold > 0 && gainCall >= 0) beFoldEq = 0;
    }

    var seat = {
      index: 0, label: 'Hero', role: 'resteal', action: 'shove',
      stack: s[1], effBB: P.r[1] / P.bb, posted: post[1],
      foldEV: foldEV, ev: ev, diffEV: diff, freq: null, rangePct: 0, combos: 0,
      openCallProb: pCall, openTo: openTo, openerStack: s[0], openerEffBB: P.r[0] / P.bb
    };
    var freq = new Float64Array(N);
    for (h = 0; h < N; h++) freq[h] = diff[h] > 0 ? 1 : 0;
    seat.freq = freq; seat.rangePct = rangePct(freq); seat.combos = rangeCombos(freq);

    var bm = ICM.bubbleMatrix(s, fracs);
    var icmBase = ICM.equity(s, fracs).eq;
    var chipBase = new Float64Array(n);
    for (i = 0; i < n; i++) chipBase[i] = s[i] / P.total;

    var chip = null;
    if (opts.chipCompare !== false) {
      var chipSpot = {}; for (var key in spot) chipSpot[key] = spot[key];
      chipSpot.model = 'chip'; chipSpot.bounties = null;
      try {
        var cs = solveResteal(chipSpot, { chipCompare: false });
        chip = { diffEV: cs.seats[0].diffEV, ev: cs.seats[0].ev, foldEV: cs.seats[0].foldEV };
      } catch (e) { chip = null; }
    }

    return {
      ok: true, mode: 'resteal', n: n, labels: P.labels,
      stacks: Array.prototype.slice.call(s), posts: Array.prototype.slice.call(post),
      sb: P.sb, bb: P.bb, ante: P.ante, anteType: P.anteType, totalChips: P.total,
      payouts: Array.prototype.slice.call(fracs), bounties: bounties ? Array.prototype.slice.call(bounties) : null,
      model: P.model, seats: [seat],
      openTo: openTo, openerCallProb: pCall, openerRangePct: rangePct(openW), openerCallPct: rangePct(callW),
      bubble: { base: Array.prototype.slice.call(bm.base), rows: bm.rows },
      icmShare: Array.prototype.slice.call(icmBase), chipShare: Array.prototype.slice.call(chipBase),
      chip: chip, beFoldEq: beFoldEq,
      convergence: { iterations: 1, exploitability: 0, maxDelta: 0, ms: Date.now() - t0 },
      multiway: 'players behind the hero are assumed to fold'
    };
  }

  global.ICMSolver = {
    solvePushFold: solvePushFold,
    solveResteal: solveResteal,
    topRange: topRange,
    rangePct: rangePct,
    rangeCombos: rangeCombos,
    rangeToText: rangeToText,
    labelsFor: labelsFor,
    prepare: prepare,
    shared: shared,
    classOf: classOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.ICMSolver;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
