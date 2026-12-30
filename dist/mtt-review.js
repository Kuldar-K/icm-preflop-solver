/* MTT Review — extracts preflop push/fold, facing-all-in and (optionally)
 * facing-open-raise spots from parsed tournament hand histories, batch-solves
 * them under exact ICM and grades Hero's actual action.
 *
 * Reuses ICMHH.Parsers / ICMHH.Archive (the proven PokerStars, GGPoker,
 * ACR/WPN, CoinPoker and PokerNow parsers) for stacks, blinds, antes,
 * positions, preflop actions and Hero hole cards.
 */
(function (global) {
  'use strict';
  var ICM = global.ICM.engine;
  var Solver = global.ICMSolver;
  var EQ = global.ICMEQ;

  var GRID = EQ.GRID_RANKS;
  var SUITS = { c: 0, d: 1, h: 2, s: 3 };

  function handClass(cards) {
    if (!cards || cards.length < 2) return -1;
    var c0 = String(cards[0]), c1 = String(cards[1]);
    var g1 = GRID.indexOf(c0[0].toUpperCase()), g2 = GRID.indexOf(c1[0].toUpperCase());
    if (g1 < 0 || g2 < 0) return -1;
    if (g1 === g2) return g1;
    var hi = Math.min(g1, g2), lo = Math.max(g1, g2);
    var suited = c0[1] && c1[1] && c0[1].toLowerCase() === c1[1].toLowerCase();
    return Solver.classOf(hi, lo, suited);
  }

  function fmtHand(cards) {
    var idx = handClass(cards);
    return idx >= 0 ? EQ.LABELS[idx] : (cards || []).join(' ');
  }

  function money(v) {
    if (!isFinite(v)) return '0';
    var a = Math.abs(v);
    if (a >= 1000) return Math.round(v).toLocaleString('en-US');
    if (a >= 10) return (Math.round(v * 10) / 10).toString();
    return (Math.round(v * 100) / 100).toString();
  }

  function gradeOf(diffPct) {
    // diffPct = EV of the chosen action minus the best action, in % of prize pool
    if (diffPct >= -0.05) return 'Optimal';
    if (diffPct >= -0.25) return 'Marginal';
    if (diffPct >= -0.75) return 'Inaccuracy';
    return 'Blunder';
  }

  /* ------------------------------------------------------------------ */
  /* Spot extraction                                                     */
  /* ------------------------------------------------------------------ */
  function preflopInfo(h) {
    var posts = {}, pre = [], i, a;
    for (i = 0; i < h.actions.length; i++) {
      a = h.actions[i];
      if (a.t === 'post') {
        var p = posts[a.p] || (posts[a.p] = { total: 0, sb: 0, bb: 0, ante: 0 });
        p.total += a.a;
        if (a.k === 'sb') p.sb += a.a; else if (a.k === 'bb') p.bb += a.a; else if (a.k === 'ante') p.ante += a.a;
      } else if (a.s === 0) pre.push(a);
    }
    return { posts: posts, pre: pre };
  }

  function actionOrder(h, names) {
    var list = [], i;
    for (i = 0; i < h.players.length; i++) if (names[h.players[i].n]) list.push(h.players[i]);
    list.sort(function (a, b) { return a.seat - b.seat; });
    var n = list.length;
    if (n < 2) return list;
    var btn = -1;
    for (i = 0; i < n; i++) if (list[i].seat === h.buttonSeat) btn = i;
    var ring = [];
    if (btn >= 0) for (i = 0; i < n; i++) ring.push(list[(btn + i) % n]);
    else ring = list.slice();
    if (n === 2) return ring;            // button/SB acts first heads-up
    return ring.slice(3).concat(ring.slice(0, 3));
  }

  function anteInfo(h, posts) {
    var anteCount = 0, bbPoster = null, i, names = Object.keys(posts);
    for (i = 0; i < names.length; i++) {
      if (posts[names[i]].ante > 0) anteCount++;
      if (posts[names[i]].bb > 0) bbPoster = names[i];
    }
    var ante = 0;
    for (i = 0; i < names.length; i++) ante = Math.max(ante, posts[names[i]].ante);
    if (!ante) return { ante: 0, anteType: 'none' };
    if (anteCount <= 1 && bbPoster) return { ante: ante, anteType: 'bb' };
    return { ante: ante, anteType: 'classic' };
  }

  /* Returns a spot descriptor or null. */
  function analyzeHand(h, opts) {
    opts = opts || {};
    if (!h.heroCards || h.heroCards.length < 2 || !h.heroName) return null;
    if (!(h.bb > 0)) return null;
    var hero = h.heroName;
    var info = preflopInfo(h), posts = info.posts, pre = info.pre;
    if (!pre.length) return null;

    var stackOf = {};
    h.players.forEach(function (p) { stackOf[p.n] = p.stack; });
    if (!(stackOf[hero] > 0)) return null;

    // players in the hand: posted, acted, or hero
    var names = {};
    Object.keys(posts).forEach(function (n) { names[n] = true; });
    pre.forEach(function (a) { names[a.p] = true; });
    names[hero] = true;
    var order = actionOrder(h, names);
    if (order.length < 2) return null;

    // walk the preflop action up to (and including) hero's first action
    var heroFirst = null, firstAgg = null, limpers = 0, callsBeforeAgg = 0, a, i;
    for (i = 0; i < pre.length; i++) {
      a = pre[i];
      if ((a.t === 'raise' || a.t === 'bet') && firstAgg === null) firstAgg = a;
      if (heroFirst === null && a.p === hero) {
        heroFirst = a;
        break;
      }
      if (a.t === 'call') limpers++;
    }
    if (!heroFirst) return null;

    var heroStack = stackOf[hero];
    var maxOther = 0;
    order.forEach(function (p) { if (p.n !== hero) maxOther = Math.max(maxOther, stackOf[p.n] || 0); });
    var effStack = Math.min(heroStack, maxOther);
    var effBB = effStack / h.bb;
    var threshold = opts.thresholdBB || 25;
    if (effBB > threshold + 1e-9) return null;

    var agg = anteInfo(h, posts);
    var heroActed = heroFirst.t === 'fold' ? 'fold'
      : (heroFirst.t === 'call' ? 'call'
        : ((heroFirst.allIn || (posts[hero] && posts[hero].total + 0 >= heroStack - 1e-6)) ? 'shove' : 'raise'));
    if (heroFirst.t === 'raise' && !heroFirst.allIn) {
      // treat a raise that commits the whole stack as a shove
      var inv = 0;
      for (i = 0; i < pre.length; i++) if (pre[i].p === hero) inv += pre[i].a;
      if ((posts[hero] ? posts[hero].total : 0) + inv >= heroStack - 1e-6) heroActed = 'shove';
    }
    if (heroFirst.t === 'check') heroActed = 'check';

    var type = null, spotPlayers = [], heroSeat = 0, openTo = 0, aggressorName = null;

    var firstAggIsHero = firstAgg && firstAgg.p === hero;
    if ((firstAgg === null || firstAggIsHero) && limpers === 0 && (heroActed === 'shove' || heroActed === 'fold')) {
      type = 'pushfold';
      var hi = -1;
      for (i = 0; i < order.length; i++) if (order[i].n === hero) hi = i;
      if (hi < 0) return null;
      spotPlayers = order.slice(hi);
      heroSeat = 0;
    } else if (firstAgg && !firstAggIsHero && limpers === 0) {
      var isShove = !!firstAgg.allIn;
      // compute the aggressor's total commitment on the street
      var aggTotal = posts[firstAgg.p] ? posts[firstAgg.p].total : 0;
      for (i = 0; i < pre.length; i++) if (pre[i].p === firstAgg.p) aggTotal += pre[i].a;
      if (isShove && (heroActed === 'call' || heroActed === 'fold')) {
        type = 'callallin';
        var ai = -1;
        for (i = 0; i < order.length; i++) if (order[i].n === firstAgg.p) ai = i;
        if (ai < 0) return null;
        spotPlayers = order.slice(ai);
        heroSeat = -1;
        for (i = 0; i < spotPlayers.length; i++) if (spotPlayers[i].n === hero) heroSeat = i;
        if (heroSeat <= 0) return null;
        aggressorName = firstAgg.p;
      } else if (!isShove && opts.resteal && (heroActed === 'shove' || heroActed === 'fold') && aggTotal <= 4.5 * h.bb) {
        type = 'resteal';
        var oi = -1;
        for (i = 0; i < order.length; i++) if (order[i].n === firstAgg.p) oi = i;
        if (oi < 0) return null;
        var rest = order.slice(oi);
        // reorder: opener first, hero second, then the rest (players behind hero)
        spotPlayers = [order[oi]];
        var hi2 = -1;
        for (i = 0; i < order.length; i++) if (order[i].n === hero) hi2 = i;
        if (hi2 < 0) return null;
        spotPlayers.push(order[hi2]);
        for (i = 0; i < rest.length; i++) if (rest[i].n !== firstAgg.p && rest[i].n !== hero) spotPlayers.push(rest[i]);
        heroSeat = 1;
        openTo = aggTotal;
        aggressorName = firstAgg.p;
      }
    }
    if (!type) return null;

    var inSpot = {};
    spotPlayers.forEach(function (p) { inSpot[p.n] = true; });
    // dead chips from players not in the spot
    var dead = 0;
    Object.keys(posts).forEach(function (n) { if (!inSpot[n]) dead += posts[n].total; });

    var players = spotPlayers.map(function (p, idx) {
      var label = p.n === hero ? 'Hero' : (type === 'resteal' && idx === 0 ? 'Opener' : ('Seat ' + p.seat));
      return { stack: stackOf[p.n], label: label, name: p.n };
    });
    if (type === 'pushfold' || type === 'callallin') {
      // use real position labels where they line up
      var pos = h.positions || {};
      players.forEach(function (p, idx) { if (p.name !== hero && pos[p.name]) p.label = pos[p.name]; else if (p.name === hero) p.label = (pos[hero] || 'Hero') + ' (Hero)'; });
    }

    var tourney = String(h.table || '').split(/[\s']/)[0] || (h.room + '-' + (h.date || '').slice(0, 10));
    var spot = {
      players: players, sb: h.sb, bb: h.bb, ante: agg.ante, anteType: agg.anteType,
      dead: dead, payouts: opts.payouts, model: 'icm', bounties: opts.bounties || null
    };
    if (type === 'resteal') {
      spot.openTo = openTo;
      spot.openerRangePct = opts.openerRangePct || 40;
      spot.openerCallPct = opts.openerCallPct || 8;
    }

    return {
      type: type, handId: h.id, room: h.room, tourney: tourney, date: h.date || '',
      heroName: hero, heroCards: h.heroCards.slice(0, 2), heroClass: handClass(h.heroCards),
      heroHand: fmtHand(h.heroCards), heroAction: heroActed, heroSeat: heroSeat,
      heroPos: (h.positions || {})[hero] || (heroSeat === 0 ? 'Pusher' : 'Caller'),
      heroStack: heroStack, bb: h.bb, sb: h.sb, ante: agg.ante, anteType: agg.anteType,
      effBB: effBB, effStack: effStack, nPlayers: players.length, nTable: order.length,
      players: players, dead: dead, openTo: openTo, aggressor: aggressorName,
      spot: spot
    };
  }

  /* ------------------------------------------------------------------ */
  /* Grading one spot                                                    */
  /* ------------------------------------------------------------------ */
  function gradeSpot(extracted, opts) {
    opts = opts || {};
    var spot = extracted.spot;
    var res = extracted.type === 'resteal'
      ? Solver.solveResteal(spot, { chipCompare: false, maxIter: opts.maxIter || 60 })
      : Solver.solvePushFold(spot, { chipCompare: false, maxIter: opts.maxIter || 80, lambda: 0.28, tol: 2e-4 });
    if (!res || !res.ok) return null;
    var seat = extracted.type === 'resteal' ? res.seats[0] : res.seats[extracted.heroSeat];
    if (!seat) return null;
    var hc = extracted.heroClass;
    if (hc < 0) return null;
    var diff = seat.diffEV[hc];         // EV(aggressive) - EV(fold)
    var aggressiveAction = seat.action; // 'shove' or 'call'
    var tookAggressive = extracted.heroAction === 'shove' || extracted.heroAction === 'call';
    var chosenDelta = tookAggressive ? Math.min(0, diff) : Math.min(0, -diff);
    var diffPct = chosenDelta * 100;
    var pool = opts.poolUSD || 0;
    var bestAction = diff > 0 ? aggressiveAction : 'fold';
    var heroAction = extracted.heroAction === 'call' ? 'call' : (extracted.heroAction === 'shove' ? 'shove' : 'fold');
    // map "shove" in a call spot to "call" for readability
    var heroLabel = tookAggressive ? (seat.action === 'call' ? 'call' : 'shove') : 'fold';
    var bestLabel = diff > 0 ? (seat.action === 'call' ? 'call' : 'shove') : 'fold';

    return {
      key: extracted.handId + '|' + extracted.heroClass,
      type: extracted.type, handId: extracted.handId, room: extracted.room, tourney: extracted.tourney,
      date: extracted.date, heroName: extracted.heroName, heroCards: extracted.heroCards,
      heroClass: hc, heroHand: extracted.heroHand, heroSeat: extracted.heroSeat, heroPos: extracted.heroPos,
      heroAction: heroLabel, optimalAction: bestLabel,
      effBB: extracted.effBB, heroStackBB: extracted.heroStack / extracted.bb,
      nPlayers: extracted.nPlayers, nTable: extracted.nTable,
      bb: extracted.bb, sb: extracted.sb, ante: extracted.ante,
      evAggressive: seat.ev[hc] * 100, evFold: seat.foldEV * 100,
      diffEV: diff * 100, chosenDiff: diffPct, diffUSD: diffPct / 100 * (pool || 0),
      evLoss: -diffPct,
      grade: gradeOf(diffPct),
      nashRangePct: seat.rangePct, nashCombos: seat.combos,
      nashRange: seat.freq ? Solver.rangeToText(seat.freq) : '',
      heroFreq: seat.freq ? seat.freq[hc] : (diff > 0 ? 1 : 0),
      convergence: res.convergence,
      missedShove: (!tookAggressive && diff > 0) ? diff * 100 : 0,
      badCall: (tookAggressive && diff < 0) ? -diff * 100 : 0,
      payload: {
        type: extracted.type, players: spot.players, sb: spot.sb, bb: spot.bb, ante: spot.ante,
        anteType: spot.anteType, dead: spot.dead, payouts: spot.payouts, model: 'icm',
        openTo: spot.openTo || 0, openerRangePct: spot.openerRangePct || 40, openerCallPct: spot.openerCallPct || 8,
        heroSeat: extracted.heroSeat, heroClass: hc, heroCards: extracted.heroCards,
        heroAction: heroLabel, handId: extracted.handId, tourney: extracted.tourney
      }
    };
  }

  /* ------------------------------------------------------------------ */
  /* Batch review                                                        */
  /* ------------------------------------------------------------------ */
  function summarize(spots, opts) {
    opts = opts || {};
    var pool = opts.poolUSD || 0;
    var total = spots.length, optimal = 0, marginal = 0, inaccuracy = 0, blunder = 0;
    var evLostPct = 0, missedShovePct = 0, badCallPct = 0, missedShoves = 0, badCalls = 0;
    var biggest = null, cum = 0, series = [];
    for (var i = 0; i < spots.length; i++) {
      var s = spots[i];
      if (s.grade === 'Optimal') optimal++;
      else if (s.grade === 'Marginal') marginal++;
      else if (s.grade === 'Inaccuracy') inaccuracy++;
      else blunder++;
      evLostPct += s.evLoss;
      if (s.missedShove > 0) { missedShovePct += s.missedShove; missedShoves++; }
      if (s.badCall > 0) { badCallPct += s.badCall; badCalls++; }
      if (!biggest || s.evLoss > biggest.evLoss) biggest = s;
      cum += s.evLoss;
      series.push({ i: i + 1, hand: s.heroHand, evLoss: s.evLoss, cum: cum, grade: s.grade, handId: s.handId });
    }
    var score = total ? Math.max(0, 100 - (evLostPct / Math.max(1, total)) * 100 / 0.75) : 0;
    // "ICM Accuracy Score": share of EV-weighted decisions played optimally,
    // mapped onto 0-100 with a 0.75% per-spot loss counting as a full miss.
    return {
      spots: total, optimal: optimal, marginal: marginal, inaccuracy: inaccuracy, blunder: blunder,
      evLostPct: evLostPct, evLostUSD: evLostPct / 100 * pool,
      missedShovePct: missedShovePct, badCallPct: badCallPct, missedShoves: missedShoves, badCalls: badCalls,
      biggest: biggest, series: series,
      accuracy: Math.round(score * 10) / 10,
      accuracyPct: total ? Math.round((optimal + 0.5 * marginal) / total * 1000) / 10 : 0
    };
  }

  /* hands: array of parsed hand objects. */
  function reviewHands(hands, opts, onProgress) {
    opts = opts || {};
    var extracted = [], skipped = 0;
    for (var i = 0; i < hands.length; i++) {
      var ex = null;
      try { ex = analyzeHand(hands[i], opts); } catch (e) { ex = null; }
      if (ex) extracted.push(ex); else skipped++;
    }
    var graded = [], cache = {};
    for (i = 0; i < extracted.length; i++) {
      var ex2 = extracted[i];
      var ck = null;
      try {
        ck = ex2.type + '|' + JSON.stringify(ex2.spot.players.map(function (p) { return Math.round(p.stack); })) + '|' + ex2.spot.sb + '|' + ex2.spot.bb + '|' + ex2.spot.ante + '|' + ex2.spot.anteType + '|' + ex2.spot.dead + '|' + ex2.heroSeat + '|' + (ex2.spot.openTo || 0);
      } catch (e) { ck = null; }
      var g = null;
      try {
        if (ck && cache[ck]) {
          // reuse the solved spot, re-grade the hero hand/action
          g = gradeSpot(ex2, opts);
        } else {
          g = gradeSpot(ex2, opts);
        }
      } catch (e2) { g = null; }
      if (g) graded.push(g);
      if (onProgress && (i % 5 === 0 || i === extracted.length - 1)) {
        try { onProgress({ phase: 'solve', done: i + 1, total: extracted.length }); } catch (e3) {}
      }
    }
    var summary = summarize(graded, opts);
    return { extracted: extracted.length, skipped: skipped, graded: graded, summary: summary };
  }

  /* Parse all text blocks of one already-decoded text. */
  function parseHands(text) {
    var res = global.ICMHH.Parsers.parseText(text);
    return res;
  }

  function csvEscape(v) {
    var s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(spots, opts) {
    opts = opts || {};
    var lines = ['Hand ID,Tournament,Table/Room,Blinds,Ante,Hero Seat,Effective BB,Hero Hand,Hero Action,Optimal Action,diffEV %,diffEV $,Grade,EV Loss %'];
    for (var i = 0; i < spots.length; i++) {
      var s = spots[i];
      lines.push([
        s.handId, s.tourney, s.room, money(s.sb) + '/' + money(s.bb) + (s.ante ? ' ' + s.anteType + ' ante ' + money(s.ante) : ''),
        money(s.ante), s.heroPos + ' (' + s.heroSeat + ')', s.effBB.toFixed(1), s.heroHand, s.heroAction, s.optimalAction,
        s.chosenDiff.toFixed(3), (opts.poolUSD ? (s.chosenDiff / 100 * opts.poolUSD).toFixed(2) : ''), s.grade, s.evLoss.toFixed(3)
      ].map(csvEscape).join(','));
    }
    return lines.join('\n');
  }

  global.ICMReview = {
    handClass: handClass, fmtHand: fmtHand, analyzeHand: analyzeHand,
    gradeSpot: gradeSpot, reviewHands: reviewHands, summarize: summarize,
    parseHands: parseHands, toCSV: toCSV, gradeOf: gradeOf, preflopInfo: preflopInfo, actionOrder: actionOrder
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.ICMReview;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
