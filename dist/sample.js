/* Sample data — (1) a ready-to-solve final-table spot, (2) a 120-hand MTT
 * final-table session emitted as real PokerStars / GGPoker hand-history text
 * that is fed through the same parser as user files. */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Demo 1: final table spot                                            */
  /* ------------------------------------------------------------------ */
  var FT_PRESET = {
    title: '6-max Final Table · 4 left',
    note: 'Short-stack CO shove on a 6-max final table with a 30/21/15/12 pay ladder. The 5bb SB and 9.5bb CO face brutal ICM calling prices while ChipEV says call wide.',
    mode: 'pushfold',
    players: [
      { label: 'CO (Hero)', stack: 760000 },
      { label: 'BTN', stack: 1250000 },
      { label: 'SB', stack: 420000 },
      { label: 'BB', stack: 1900000 }
    ],
    sb: 40000, bb: 80000, ante: 80000, anteType: 'bb', dead: 160000,
    payouts: [30, 21, 15, 12, 11, 11], preset: 'ft6',
    heroSeat: 0, heroHand: 'A8s'
  };

  /* ------------------------------------------------------------------ */
  /* Demo 2: 120-hand session                                            */
  /* ------------------------------------------------------------------ */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var GRID = 'AKQJT98765432';
  var SUITLE = 'cdhs';
  function combos(label) {
    var r1 = GRID.indexOf(label[0]), r2 = GRID.indexOf(label[1]), out = [];
    if (r1 === r2) { for (var a = 0; a < 4; a++) for (var b = a + 1; b < 4; b++) out.push([GRID[r1] + SUITLE[a], GRID[r1] + SUITLE[b]]); }
    else if (label[2] === 's') { for (var s = 0; s < 4; s++) out.push([GRID[r1] + SUITLE[s], GRID[r2] + SUITLE[s]]); }
    else { for (var x = 0; x < 4; x++) for (var y = 0; y < 4; y++) if (x !== y) out.push([GRID[r1] + SUITLE[x], GRID[r2] + SUITLE[y]]); }
    return out;
  }
  function pickHand(label, rnd) {
    var c = combos(label);
    return c[Math.floor(rnd() * c.length) % c.length];
  }
  function cardId(c) { return (GRID.length - 1 - GRID.indexOf(c[0])) * 4 + SUITLE.indexOf(c[1]); }
  function boardFor(hole, rnd, n) {
    var used = {}, i;
    hole.forEach(function (h) { used[cardId(h)] = 1; });
    var out = [];
    while (out.length < n) {
      var id = Math.floor(rnd() * 52);
      if (used[id]) continue;
      used[id] = 1;
      var r = GRID.length - 1 - Math.floor(id / 4), s = SUITLE[id % 4];
      out.push(GRID[r] + s);
    }
    return out;
  }
  function money(v) { return Math.round(v).toLocaleString('en-US'); }

  /* 40 scripted spots: k = kind, b = players behind hero, hand, act */
  var SPOTS = [
    { k: 'pf', b: 3, hand: 'A8s', act: 'shove' },        // 1  likely optimal (ICM)
    { k: 'pf', b: 4, hand: 'KQo', act: 'shove' },        // 2  borderline
    { k: 'pf', b: 2, hand: '72o', act: 'shove' },        // 3  blunder (junk shove)
    { k: 'pf', b: 5, hand: 'A9s', act: 'fold' },         // 4  missed +EV shove
    { k: 'call', b: 1, hand: 'QQ', act: 'call' },        // 5  optimal call
    { k: 'pf', b: 4, hand: '84o', act: 'fold' },         // 6  optimal fold
    { k: 'pf', b: 1, hand: 'K5s', act: 'shove' },        // 7  SB vs BB, optimal
    { k: 'call', b: 2, hand: 'A5s', act: 'fold' },       // 8  ICM fold (good)
    { k: 'pf', b: 3, hand: 'J4o', act: 'shove' },        // 9  blunder
    { k: 'pf', b: 2, hand: 'A2o', act: 'shove' },        // 10 marginal
    { k: 'call', b: 2, hand: 'TT', act: 'fold' },        // 11 blunder fold (ICM?)
    { k: 'pf', b: 4, hand: '66', act: 'shove' },         // 12
    { k: 'pf', b: 3, hand: '93o', act: 'fold' },         // 13 optimal fold
    { k: 'pf', b: 5, hand: 'AKo', act: 'shove' },        // 14 optimal shove
    { k: 'call', b: 1, hand: 'KQs', act: 'call' },       // 15
    { k: 'pf', b: 2, hand: 'T3o', act: 'shove' },        // 16 blunder
    { k: 'pf', b: 1, hand: 'Q7s', act: 'shove' },        // 17
    { k: 'call', b: 3, hand: 'AA', act: 'call' },        // 18 optimal
    { k: 'pf', b: 4, hand: 'A4s', act: 'fold' },         // 19
    { k: 'pf', b: 3, hand: 'KJo', act: 'shove' },        // 20
    { k: 'call', b: 2, hand: '77', act: 'call' },        // 21
    { k: 'pf', b: 5, hand: '85o', act: 'shove' },        // 22 blunder
    { k: 'pf', b: 2, hand: 'J9s', act: 'fold' },         // 23
    { k: 'pf', b: 1, hand: 'A7o', act: 'shove' },        // 24
    { k: 'call', b: 2, hand: 'AJo', act: 'fold' },       // 25
    { k: 'pf', b: 4, hand: 'Q9s', act: 'shove' },        // 26
    { k: 'pf', b: 3, hand: '62o', act: 'fold' },         // 27
    { k: 'call', b: 1, hand: '22', act: 'call' },        // 28
    { k: 'pf', b: 5, hand: 'A5o', act: 'shove' },        // 29
    { k: 'pf', b: 2, hand: 'K3o', act: 'fold' },         // 30
    { k: 'call', b: 3, hand: '99', act: 'fold' },        // 31
    { k: 'pf', b: 4, hand: 'JTo', act: 'shove' },        // 32
    { k: 'pf', b: 1, hand: 'K9o', act: 'fold' },         // 33 missed shove SB?
    { k: 'call', b: 2, hand: 'A9o', act: 'call' },       // 34
    { k: 'pf', b: 3, hand: 'Q4s', act: 'shove' },        // 35
    { k: 'pf', b: 5, hand: '74o', act: 'fold' },         // 36
    { k: 'call', b: 1, hand: 'AQs', act: 'call' },       // 37
    { k: 'pf', b: 2, hand: 'T8o', act: 'shove' },        // 38
    { k: 'pf', b: 4, hand: '88', act: 'fold' },          // 39
    { k: 'pf', b: 3, hand: 'A3s', act: 'shove' }         // 40
  ];

  function simulateTable(cfg) {
    var rnd = mulberry32(cfg.seed);
    var players = cfg.players.map(function (p) { return { name: p.name, seat: p.seat, stack: p.stack }; });
    var btnSeat = cfg.button;
    var texts = [], handsOut = 0, spotCursor = 0, level = 0, handNo = 0;
    var levels = cfg.levels;

    function active() { return players.filter(function (p) { return p.stack > 0; }); }
    function bySeat(seat) { for (var i = 0; i < players.length; i++) if (players[i].seat === seat) return players[i]; return null; }

    for (var h = 0; h < cfg.hands; h++) {
      handNo++;
      // blinds escalate on a schedule and whenever the hero's stack gets deep again
      if (h > 0 && h % cfg.levelEvery === 0) level++;
      for (var guardLv = 0; guardLv < 4; guardLv++) {
        var hst = players.filter(function (p) { return p.name === cfg.heroName; })[0];
        var lvTmp = levels[Math.min(level, levels.length - 1)];
        if (hst.stack > 21 * lvTmp.bb && level < levels.length - 1) level++; else break;
      }
      var lv = levels[Math.min(level, levels.length - 1)];
      var sb = lv.sb, bb = lv.bb, ante = lv.ante;

      var act = active();
      var seatsSorted = act.map(function (p) { return p.seat; }).sort(function (a, b) { return a - b; });
      if (h > 0) {
        var nxt = null;
        for (var i = 0; i < seatsSorted.length; i++) if (seatsSorted[i] > btnSeat) { nxt = seatsSorted[i]; break; }
        btnSeat = nxt == null ? seatsSorted[0] : nxt;
      }
      var ring = [], bi = seatsSorted.indexOf(btnSeat);
      for (i = 0; i < seatsSorted.length; i++) ring.push(bySeat(seatsSorted[(bi + i) % seatsSorted.length]));
      var n = ring.length;
      var sbP = ring[1], bbP = ring[2];
      var order = ring.slice(3).concat(ring.slice(0, 3));

      var heroName = cfg.heroName;
      var heroIdx = -1, hero = null;
      for (i = 0; i < n; i++) { if (order[i].name === heroName) { heroIdx = i; hero = order[i]; } }

      var isSpot = (h % 2 === 0) && spotCursor < Math.min(cfg.maxSpots || SPOTS.length, SPOTS.length) && n >= 4;
      var intent = isSpot ? SPOTS[spotCursor] : null;
      if (intent) {
        var behindCnt = n - 1 - heroIdx;
        if (behindCnt < 1) intent = null;
        else if (intent.k === 'call' && heroIdx < 1) intent = null;
      }

      var lines = [];
      var id = cfg.handIdBase + handNo * 7919;
      var header = cfg.room === 'PokerStars'
        ? 'PokerStars Hand #' + id + ': Tournament #' + cfg.tourney + ', $' + cfg.buyin + '+$' + cfg.fee + ' USD Hold\'em No Limit - Level ' + (cfg.levelBase + level) + ' (' + money(sb) + '/' + money(bb) + ') - 2026/12/29 ' + cfg.clock + ' ET'
        : 'Poker Hand #RC' + id + ': Tournament #' + cfg.tourney + ', Hold\'em No Limit - Level ' + (cfg.levelBase + level) + ' (' + money(sb) + '/' + money(bb) + ') - 2026/12/29 ' + cfg.clock;
      lines.push(header);
      lines.push("Table '" + cfg.tourney + ' ' + (1 + (handNo % 3)) + "' 9-max Seat #" + btnSeat + ' is the button');
      ring.slice().sort(function (a, b) { return a.seat - b.seat; }).forEach(function (p) {
        lines.push('Seat ' + p.seat + ': ' + p.name + ' (' + money(p.stack) + ' in chips)');
      });
      lines.push(sbP.name + ': posts small blind ' + sb);
      lines.push(bbP.name + ': posts big blind ' + bb);
      lines.push(bbP.name + ': posts the ante ' + ante);

      var heroCards = intent ? pickHand(intent.hand, rnd) : boardFor([], rnd, 2);
      lines.push('*** HOLE CARDS ***');
      lines.push('Dealt to ' + heroName + ' [' + heroCards.join(' ') + ']');

      var startStack = {}, put = {}, acted = [];
      ring.forEach(function (p) { startStack[p.name] = p.stack; put[p.name] = 0; });
      put[sbP.name] += sb; put[bbP.name] += bb + ante;

      function line(nm, text) { lines.push(nm + ': ' + text); acted.push(nm); }
      function pot() { var t = 0; ring.forEach(function (p) { t += put[p.name]; }); return t; }
      var potCollected = [], board = null, showdown = null;

      if (intent && intent.k === 'pf') {
        for (i = 0; i < heroIdx; i++) line(order[i].name, 'folds');
        var hs = startStack[heroName];
        if (intent.act === 'shove') {
          line(heroName, 'raises ' + money(hs - put[heroName]) + ' to ' + money(hs) + ' and is all-in');
          put[heroName] = hs;
          var callerIdx = -1;
          if (((handNo * 37) % 100) < 45 && heroIdx + 1 < n) callerIdx = heroIdx + 1;
          for (i = heroIdx + 1; i < n; i++) if (i !== callerIdx) line(order[i].name, 'folds');
          if (callerIdx >= 0) {
            var cp = order[callerIdx], cs = startStack[cp.name];
            line(cp.name, 'calls ' + money(hs - put[cp.name]) + ' and is all-in');
            var eff = Math.min(hs, cs);
            put[cp.name] = eff; put[heroName] = eff;
            var deadP = 0;
            ring.forEach(function (p2) { if (p2.name !== heroName && p2.name !== cp.name) deadP += put[p2.name]; });
            var totalPot = 2 * eff + deadP;
            var winner = (cs <= hs) ? cp.name : heroName;   // shorter stack always wins: nobody busts
            potCollected.push({ name: winner, amt: totalPot });
            board = boardFor(heroCards, rnd, 5);
            showdown = { winner: winner, loser: winner === heroName ? cp.name : heroName };
          } else {
            var deadA = 0;
            ring.forEach(function (p2) { if (p2.name !== heroName) deadA += put[p2.name]; });
            potCollected.push({ name: heroName, amt: hs + deadA });
          }
        } else {
          line(heroName, 'folds');
          for (i = heroIdx + 1; i < n; i++) line(order[i].name, 'folds');
          if (bbP.name !== heroName) potCollected.push({ name: bbP.name, amt: pot() });
          else potCollected.push({ name: bbP.name, amt: pot() });
        }
      } else if (intent && intent.k === 'call') {
        var shover = order[heroIdx - 1];
        for (i = 0; i < heroIdx - 1; i++) line(order[i].name, 'folds');
        var ss = startStack[shover.name];
        line(shover.name, 'raises ' + money(ss - put[shover.name]) + ' to ' + money(ss) + ' and is all-in');
        put[shover.name] = ss;
        var hsC = startStack[heroName];
        if (intent.act === 'call') {
          line(heroName, 'calls ' + money(Math.min(hsC, ss) - put[heroName]) + ' and is all-in');
          var effC = Math.min(hsC, ss);
          put[heroName] = effC; put[shover.name] = effC;
          for (i = heroIdx + 1; i < n; i++) line(order[i].name, 'folds');
          var deadC = 0;
          ring.forEach(function (p2) { if (p2.name !== heroName && p2.name !== shover.name) deadC += put[p2.name]; });
          var winnerC = (hsC <= ss) ? heroName : shover.name;
          potCollected.push({ name: winnerC, amt: 2 * effC + deadC });
          board = boardFor(heroCards, rnd, 5);
          showdown = { winner: winnerC, loser: winnerC === heroName ? shover.name : heroName };
        } else {
          line(heroName, 'folds');
          for (i = heroIdx + 1; i < n; i++) line(order[i].name, 'folds');
          if (shover.name !== heroName) potCollected.push({ name: shover.name, amt: pot() });
          else potCollected.push({ name: shover.name, amt: pot() });
        }
      } else {
        /* filler hand: never a push/fold or facing-all-in spot */
        var raiseTo = Math.round(bb * 2.2);
        var openerIdx = heroIdx - 1;
        if (heroIdx === 0) {
          if (put[heroName] > raiseTo) raiseTo = put[heroName] + bb;
          line(heroName, 'raises ' + money(raiseTo - put[heroName]) + ' to ' + money(raiseTo));
          put[heroName] = raiseTo;
          for (i = 1; i < n; i++) line(order[i].name, 'folds');
          potCollected.push({ name: heroName, amt: pot() });
        } else if (heroIdx === n - 1 && (handNo % 2 === 0 || startStack[heroName] < 12 * bb)) {
          // folded to the big blind (hero)
          for (i = 0; i < n - 1; i++) line(order[i].name, 'folds');
          potCollected.push({ name: heroName, amt: pot() });
        } else {
          var op = order[openerIdx];
          for (i = 0; i < openerIdx; i++) line(order[i].name, 'folds');
          if (put[op.name] > raiseTo) raiseTo = put[op.name] + bb;
          line(op.name, 'raises ' + money(raiseTo - put[op.name]) + ' to ' + money(raiseTo));
          put[op.name] = raiseTo;
          line(heroName, 'folds');
          for (i = heroIdx + 1; i < n; i++) line(order[i].name, 'folds');
          potCollected.push({ name: op.name, amt: pot() });
        }
      }

      // apply the result: stack = start - put + collected
      ring.forEach(function (p) { p.stack = startStack[p.name] - put[p.name]; });
      potCollected.forEach(function (c) {
        for (var k = 0; k < players.length; k++) if (players[k].name === c.name) players[k].stack += c.amt;
      });

      var totalPotOut = 0;
      potCollected.forEach(function (c) { totalPotOut += c.amt; });
      if (showdown) {
        lines.push('*** FLOP *** [' + board[0] + ' ' + board[1] + ' ' + board[2] + ']');
        lines.push('*** TURN *** [' + board[0] + ' ' + board[1] + ' ' + board[2] + '] [' + board[3] + ']');
        lines.push('*** RIVER *** [' + board[0] + ' ' + board[1] + ' ' + board[2] + ' ' + board[3] + '] [' + board[4] + ']');
        lines.push('*** SHOW DOWN ***');
        var wCards = showdown.winner === heroName ? heroCards : pickHand('QJs', rnd);
        var lCards = showdown.loser === heroName ? heroCards : pickHand('77', rnd);
        lines.push(showdown.winner + ': shows [' + wCards.join(' ') + '] (a pair)');
        lines.push(showdown.loser + ': shows [' + lCards.join(' ') + '] (high card)');
      }
      potCollected.forEach(function (c) { lines.push(c.name + ' collected ' + money(c.amt) + ' from pot'); });
      lines.push('*** SUMMARY ***');
      lines.push('Total pot ' + money(totalPotOut) + ' | Rake 0');
      if (board) lines.push('Board [' + board.join(' ') + ']');
      for (i = 0; i < ring.length; i++) {
        var p4 = ring[i], won = 0;
        potCollected.forEach(function (c) { if (c.name === p4.name) won += c.amt; });
        if (won > 0) lines.push('Seat ' + p4.seat + ': ' + p4.name + ' collected (' + money(won) + ')');
        else if (acted.indexOf(p4.name) >= 0) lines.push('Seat ' + p4.seat + ': ' + p4.name + ' folded before Flop (didn\'t bet)');
      }

      texts.push(lines.join('\n'));
      handsOut++;
      if (intent) spotCursor++;
      players.forEach(function (p5) { if (p5.stack < 3 * bb) p5.stack = Math.round(3 * bb); });
    }
    return { text: texts.join('\n\n') + '\n', hands: handsOut, spots: spotCursor };
  }

  function buildSession() {
    var levels = [];
    (function () {
      var bbL = 10000;
      for (var li = 0; li < 80; li++) {
        levels.push({ sb: bbL / 2, bb: bbL, ante: bbL });
        bbL = Math.round(bbL * 1.21 / 500) * 500;
      }
    })();
    var namesA = ['Snowman88', 'RiverRat', 'JTsniper', 'MuckU', 'PokerBum', 'LuckyLou', 'GTO_Mike', 'Shorty99', 'Hero'];
    var stacksA = [1750000, 1350000, 1100000, 880000, 720000, 560000, 430000, 300000, 180000];
    var pA = namesA.map(function (nm, i) { return { name: nm, seat: i + 1, stack: stacksA[i] }; });
    var a = simulateTable({
      room: 'PokerStars', tourney: 3928471020, handIdBase: 226123456789, buyin: 100, fee: 9,
      levelBase: 12, levelEvery: 22, hands: 80, heroName: 'Hero', players: pA, button: 4, maxSpots: 26,
      levels: levels, seed: 0x5EED01, clock: '21:15:03'
    });
    var namesB = ['GG_Viktor', 'Nitsunami', 'BubbleBoy', 'CallStation', 'TiltMonster', 'LimpKing', 'RunItOnce', 'GTO_Wizard', 'Hero'];
    var stacksB = [1620000, 1280000, 1040000, 830000, 690000, 540000, 410000, 290000, 170000];
    var pB = namesB.map(function (nm, i) { return { name: nm, seat: i + 1, stack: stacksB[i] }; });
    var b = simulateTable({
      room: 'GGPoker', tourney: 3928471021, handIdBase: 4829103700, buyin: 50, fee: 5,
      levelBase: 14, levelEvery: 14, hands: 40, heroName: 'Hero', players: pB, button: 5, maxSpots: 14,
      levels: levels, seed: 0x5EED02, clock: '22:40:11'
    });
    return { text: a.text + '\n' + b.text, hands: a.hands + b.hands, spots: a.spots + b.spots };
  }

  global.ICMSample = { FT_PRESET: FT_PRESET, buildSession: buildSession, SPOTS: SPOTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.ICMSample;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
