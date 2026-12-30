/* MTT review: parser fixtures (PokerStars / GGPoker / ACR / PokerNow), spot
 * extraction, grading and the 1-click "open in solver" payload. */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, ok, eq, close, inRange, summary } from './helpers.mjs';

const require = createRequire(import.meta.url);
require('../dist/icm.js');
require('../dist/equities.js');
require('../dist/parsers.js');
const P = globalThis.ICMHH.Parsers;
const SOL = require('../dist/solver.js');
const REV = require('../dist/mtt-review.js');
const SAMPLE = require('../dist/sample.js');
const EQ = globalThis.ICMEQ;

/* ---------------- fixtures ---------------- */
function psPushFold(stackBB) {
  const s = Math.round(stackBB * 10000);
  return `PokerStars Hand #226123400001: Tournament #3928471020, $100+$9 USD Hold'em No Limit - Level XII (5,000/10,000) - 2026/12/29 21:15:03 ET
Table '3928471020 1' 9-max Seat #4 is the button
Seat 1: Villain1 (250000 in chips)
Seat 2: Hero (${s} in chips)
Seat 3: Villain3 (300000 in chips)
Seat 4: Villain4 (400000 in chips)
Seat 5: Villain5 (220000 in chips)
Seat 6: Villain6 (150000 in chips)
Seat 7: Villain7 (260000 in chips)
Seat 8: Villain8 (310000 in chips)
Seat 9: Villain9 (200000 in chips)
Villain5: posts small blind 5000
Villain6: posts big blind 10000
Villain6: posts the ante 10000
*** HOLE CARDS ***
Dealt to Hero [Ah Kh]
Villain7: folds
Villain8: folds
Villain9: folds
Villain1: folds
Hero: raises ${s - 10000} to ${s} and is all-in
Villain3: folds
Villain4: folds
Villain5: folds
Villain6: folds
Hero collected 35000 from pot
*** SUMMARY ***
Total pot 35000 | Rake 0
`;
}

function ggCallAllIn() {
  return `Poker Hand #RC4829103726: Tournament #3928471021, Hold'em No Limit - Level XII (5,000/10,000) - 2026/12/29 22:40:11
Table '3928471021' 9-max Seat #2 is the button
Seat 1: Hero (210000 in chips)
Seat 2: GG2 (280000 in chips)
Seat 3: GG3 (90000 in chips)
Seat 4: GG4 (310000 in chips)
Seat 5: GG5 (150000 in chips)
Seat 6: GG6 (120000 in chips)
Seat 7: GG7 (260000 in chips)
Seat 8: GG8 (190000 in chips)
Seat 9: GG9 (400000 in chips)
GG3: posts small blind 5000
GG4: posts big blind 10000
GG4: posts the ante 10000
*** HOLE CARDS ***
Dealt to Hero [Qs Qd]
GG5: raises 140000 to 150000 and is all-in
GG6: folds
GG7: folds
GG8: folds
GG9: folds
Hero: calls 150000
GG2: folds
GG3: folds
GG4: folds
*** FLOP *** [7c 8d 2s]
*** TURN *** [7c 8d 2s] [Jh]
*** RIVER *** [7c 8d 2s Jh] [3c]
*** SHOW DOWN ***
Hero: shows [Qs Qd] (pair)
GG5: shows [Ac Kd] (high card)
Hero collected 321000 from pot
*** SUMMARY ***
Total pot 321000 | Rake 0
`;
}

function acrShove() {
  return `Hand #778899001 - Holdem (No Limit) Level XIV (6,000/12,000) - 2026/12/29 23:01:00
Table '778899001 4' 6-max Seat #1 is the button
Seat 1: WPN1 (140000 in chips)
Seat 2: WPN2 (96000 in chips)
Seat 3: WPN3 (210000 in chips)
Seat 4: WPN4 (180000 in chips)
Seat 5: Hero (150000 in chips)
Seat 6: WPN6 (110000 in chips)
WPN2: posts small blind 6000
WPN3: posts big blind 12000
WPN3: posts the ante 12000
*** HOLE CARDS ***
Dealt to Hero [7s 7d]
WPN4: folds
Hero: raises 138000 to 150000 and is all-in
WPN6: folds
WPN1: folds
WPN2: folds
WPN3: folds
Hero collected 42000 from pot
*** SUMMARY ***
Total pot 42000 | Rake 0
`;
}

function pokerNowLog() {
  const rows = [
    ['-- starting hand #1 (id: hand9001id00)  (No Limit Texas Hold\'em) (dealer: "Hero @ xyz") --', '2026-12-29T21:00:00.000Z', '1'],
    ['Player stacks: #1 "Hero @ xyz" (300) | #2 "VillainA @ xyz" (300) | #3 "VillainB @ xyz" (60) | #4 "VillainC @ xyz" (900)', '2026-12-29T21:00:00.000Z', '2'],
    ['Your hand is A♠, K♠', '2026-12-29T21:00:01.000Z', '3'],
    ['"VillainA @ xyz" posts a small blind of 10', '2026-12-29T21:00:02.000Z', '4'],
    ['"VillainB @ xyz" posts a big blind of 20', '2026-12-29T21:00:03.000Z', '5'],
    ['"VillainC @ xyz" raises to 900 and go all in', '2026-12-29T21:00:04.000Z', '6'],
    ['"Hero @ xyz" calls 300 and go all in', '2026-12-29T21:00:05.000Z', '7'],
    ['"VillainA @ xyz" folds', '2026-12-29T21:00:06.000Z', '8'],
    ['"VillainB @ xyz" folds', '2026-12-29T21:00:07.000Z', '9'],
    ['Flop:  [7♦, 8♣, 2♠]', '2026-12-29T21:00:08.000Z', '10'],
    ['"Hero @ xyz" collected 620 from pot', '2026-12-29T21:00:09.000Z', '11'],
    ['-- ending hand #1 --', '2026-12-29T21:00:10.000Z', '12']
  ];
  return 'entry,at,order\r\n' + rows.map(r => '"' + r[0].replace(/"/g, '""') + '",' + r[1] + ',' + r[2]).join('\r\n') + '\r\n';
}

/* ---------------- tests ---------------- */
test('PokerStars MTT hand parses: stacks, blinds, BB ante, positions, hero cards', () => {
  const r = P.parseText(psPushFold(18));
  eq(r.hands.length, 1);
  const h = r.hands[0];
  eq(h.room, 'PokerStars');
  eq(h.bb, 10000); eq(h.ante, 10000);
  eq(h.heroName, 'Hero');
  eq(h.heroCards, ['Ah', 'Kh']);
  eq(h.players.length, 9);
  ok(h.players.find(p => p.n === 'Hero').stack === 180000);
  ok(h.positions.Hero, 'hero has a position');
  ok(h.positions.Villain6 === 'BB', 'BB labelled');
});

test('spot extraction: hero first-in shove becomes a 5-handed push/fold spot', () => {
  const h = P.parseText(psPushFold(18)).hands[0];
  const ex = REV.analyzeHand(h, { thresholdBB: 25, payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3] });
  ok(ex, 'spot extracted');
  eq(ex.type, 'pushfold');
  eq(ex.heroAction, 'shove');
  eq(ex.heroHand, 'AKs');
  eq(ex.heroSeat, 0);
  eq(ex.players.length, 5);
  close(ex.effBB, 18, 1e-6, 'effective stack');
  eq(ex.anteType, 'bb');
  eq(ex.ante, 10000);
  ok(ex.dead === 0, 'no dead chips when hero is the first to act');
  ok(ex.players[0].label.indexOf('(Hero)') > 0, 'hero labelled: ' + ex.players[0].label);
});

test('effective stack threshold filters deep spots', () => {
  const h = P.parseText(psPushFold(30)).hands[0];
  eq(REV.analyzeHand(h, { thresholdBB: 25, payouts: [50, 30, 20] }), null);
  const h2 = P.parseText(psPushFold(18)).hands[0];
  eq(REV.analyzeHand(h2, { thresholdBB: 12, payouts: [50, 30, 20] }), null);
});

test('GGPoker hand parses and grades a facing-all-in call', () => {
  const r = P.parseText(ggCallAllIn());
  eq(r.hands.length, 1);
  const h = r.hands[0];
  eq(h.room, 'GGPoker');
  eq(h.heroCards, ['Qs', 'Qd']);
  const ex = REV.analyzeHand(h, { thresholdBB: 25, payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3] });
  ok(ex, 'spot extracted');
  eq(ex.type, 'callallin');
  eq(ex.heroAction, 'call');
  ok(ex.heroSeat >= 1, 'hero is a caller');
  const g = REV.gradeSpot(ex, { poolUSD: 100000 });
  ok(g, 'graded');
  eq(g.grade, 'Optimal');
  eq(g.optimalAction, 'call');
  close(g.chosenDiff, 0, 0.0001);
  eq(g.type, 'callallin');
  ok(g.payload.heroSeat === ex.heroSeat && g.payload.heroClass === ex.heroClass);
  eq(g.payload.players.length, ex.players.length);
});

test('ACR / WPN hand parses and grades a multi-way push/fold shove', () => {
  const r = P.parseText(acrShove());
  eq(r.hands.length, 1);
  const h = r.hands[0];
  eq(h.room, 'ACR');
  eq(h.heroCards, ['7s', '7d']);
  eq(h.tableSize, 6);
  const ex = REV.analyzeHand(h, { thresholdBB: 25, payouts: [30, 20, 14, 10, 8, 6] });
  ok(ex, 'spot extracted');
  eq(ex.type, 'pushfold');
  eq(ex.heroHand, '77');
  eq(ex.players.length, 5);
  const g = REV.gradeSpot(ex, { poolUSD: 50000 });
  ok(g && (g.grade === 'Optimal' || g.grade === 'Marginal' || g.grade === 'Inaccuracy' || g.grade === 'Blunder'));
  ok(g.diffUSD <= 0);
});

test('PokerNow CSV log parses and produces a gradable facing-all-in spot', () => {
  const r = P.parseText(pokerNowLog());
  eq(r.hands.length, 1, 'one PokerNow hand');
  const h = r.hands[0];
  eq(h.room, 'PokerNow');
  eq(h.heroCards, ['As', 'Ks']);
  const ex = REV.analyzeHand(h, { thresholdBB: 25, payouts: [50, 30, 20] });
  ok(ex, 'spot extracted from a PokerNow log');
  eq(ex.type, 'callallin');
  eq(ex.heroAction, 'call');
  eq(ex.heroHand, 'AKs');
  eq(ex.heroSeat, 1);
  const g = REV.gradeSpot(ex, { poolUSD: 10000 });
  ok(g && g.grade === 'Optimal', 'AKs call graded optimal: ' + (g && g.grade));
});

test('real room fixtures parse: PokerStars, GGPoker, ACR (UTF-16), CoinPoker, PokerNow', () => {
  const files = ['pokerstars_tour_real.txt', 'ggpoker_tour_real.txt', 'acr_wpn_old_tour_utf16.txt', 'coinpoker_real.txt', 'pokernow_sample_real.csv', 'pokernow_hero_showdown.csv'];
  const got = {};
  for (const f of files) {
    const bytes = new Uint8Array(readFileSync(new URL('./fixtures/' + f, import.meta.url)));
    const r = P.parseText(P.decodeText(bytes));
    got[f] = r.hands.length;
    ok(r.hands.length >= 1, f + ' produced at least one hand');
    ok(r.skippedHands.length <= 2, f + ' few skipped blocks');
    const h = r.hands[0];
    if (h.heroCards) ok(h.heroCards.length === 2, f + ' hero cards');
    ok(h.bb > 0 && h.players.length >= 2, f + ' blinds and seats');
    ok(h.actions.length > 2, f + ' actions parsed');
  }
  eq(got['pokerstars_tour_real.txt'], 1);
  eq(got['pokernow_sample_real.csv'], 2);
  eq(got['pokernow_hero_showdown.csv'], 1);
});

test('a clear blunder is detected: folding AKo to a short shove', () => {
  const h = P.parseText(psPushFold(18)).hands[0];
  h.actions = h.actions.map(a => a.p === 'Hero' && a.t === 'raise' ? Object.assign({}, a, { t: 'fold', a: 0, allIn: false }) : a);
  const ex = REV.analyzeHand(h, { thresholdBB: 25, payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3] });
  ok(ex && ex.heroAction === 'fold');
  const g = REV.gradeSpot(ex, { poolUSD: 100000 });
  ok(g.grade === 'Inaccuracy' || g.grade === 'Blunder', 'grade ' + g.grade);
  eq(g.optimalAction, 'shove');
  ok(g.chosenDiff < -0.25, 'lost more than 0.25% of the pool: ' + g.chosenDiff);
  ok(g.evLoss === -g.chosenDiff);
  ok(g.missedShove > 0 && g.badCall === 0);
});

test('grade thresholds follow the documented bands', () => {
  eq(REV.gradeOf(0), 'Optimal');
  eq(REV.gradeOf(-0.04), 'Optimal');
  eq(REV.gradeOf(-0.06), 'Marginal');
  eq(REV.gradeOf(-0.2), 'Marginal');
  eq(REV.gradeOf(-0.5), 'Inaccuracy');
  eq(REV.gradeOf(-1.2), 'Blunder');
});

test('resteal spots are only extracted when the toggle is on', () => {
  const txt = `PokerStars Hand #226123400002: Tournament #3928471020, $100+$9 USD Hold'em No Limit - Level XII (5,000/10,000) - 2026/12/29 21:20:03 ET
Table '3928471020 1' 9-max Seat #4 is the button
Seat 1: V1 (400000 in chips)
Seat 2: Hero (250000 in chips)
Seat 3: V3 (300000 in chips)
Seat 4: V4 (400000 in chips)
Seat 5: V5 (220000 in chips)
Seat 6: V6 (150000 in chips)
V5: posts small blind 5000
V6: posts big blind 10000
V6: posts the ante 10000
*** HOLE CARDS ***
Dealt to Hero [As Kd]
V1: raises 12000 to 22000
Hero: raises 228000 to 250000 and is all-in
V3: folds
V4: folds
V5: folds
V6: folds
V1: folds
Hero collected 54000 from pot
*** SUMMARY ***
Total pot 54000 | Rake 0
`;
  const h = P.parseText(txt).hands[0];
  ok(h, 'hand parsed');
  eq(REV.analyzeHand(h, { thresholdBB: 25, payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3] }), null, 'not a push/fold spot');
  const ex = REV.analyzeHand(h, { thresholdBB: 25, resteal: true, payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3] });
  ok(ex, 'resteal spot extracted');
  eq(ex.type, 'resteal');
  eq(ex.heroSeat, 1);
  const g = REV.gradeSpot(ex, { poolUSD: 100000 });
  ok(g && g.type === 'resteal');
  eq(g.optimalAction, 'shove');
});

test('sample session: 120 real hands, 40 gradable spots, full grade mix', () => {
  const s = SAMPLE.buildSession();
  eq(s.hands, 120);
  const parsed = P.parseText(s.text);
  eq(parsed.hands.length, 120, 'every generated hand parses');
  eq(parsed.skippedHands.length, 0);
  const rooms = new Set(parsed.hands.map(h => h.room));
  ok(rooms.has('PokerStars') && rooms.has('GGPoker'), 'both rooms present');
  const out = REV.reviewHands(parsed.hands, { thresholdBB: 25, payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3], poolUSD: 100000 });
  eq(out.graded.length, 40);
  const sm = out.summary;
  eq(sm.spots, 40);
  ok(sm.optimal >= 15, 'at least 15 optimal plays: ' + sm.optimal);
  ok(sm.blunder >= 2, 'at least 2 blunders: ' + sm.blunder);
  ok(sm.missedShoves >= 1 && sm.badCalls >= 1, 'both leak types present');
  ok(sm.evLostPct > 0.5 && sm.evLostPct < 40, 'EV lost sane: ' + sm.evLostPct);
  ok(sm.biggest && sm.biggest.evLoss > 0);
  eq(sm.series.length, 40);
  close(sm.series[39].cum, sm.evLostPct, 1e-9, 'cumulative series ends at total');
});

test('1-click payload carries everything the solver needs', () => {
  const parsed = P.parseText(SAMPLE.buildSession().text);
  const out = REV.reviewHands(parsed.hands, { thresholdBB: 25, payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3], poolUSD: 100000 });
  for (const g of out.graded.slice(0, 12)) {
    const p = g.payload;
    ok(p.players.length >= 2 && p.players.length <= 9);
    ok(p.players.every(x => x.stack > 0 && typeof x.label === 'string'));
    ok(p.bb > 0 && p.sb > 0);
    ok(Array.isArray(p.payouts) && p.payouts.length >= 1);
    ok(p.heroSeat === g.heroSeat && p.heroClass === g.heroClass && p.heroClass >= 0);
    ok(g.heroCards.length === 2);
    // the payload can be solved again and reproduces the same diffEV
    const again = REV.gradeSpot({
      type: g.type, heroAction: g.heroAction, heroClass: g.heroClass, heroSeat: g.heroSeat, handId: g.handId,
      heroHand: g.heroHand, players: p.players, spot: {
        players: p.players, sb: p.sb, bb: p.bb, ante: p.ante, anteType: p.anteType, dead: p.dead,
        payouts: p.payouts, model: 'icm', openTo: p.openTo, openerRangePct: p.openerRangePct, openerCallPct: p.openerCallPct
      }
    }, { poolUSD: 100000 });
    close(again.chosenDiff, g.chosenDiff, 1e-9, 're-solve reproduces the grade for ' + g.handId);
  }
});

test('CSV export has one header row plus one row per spot', () => {
  const parsed = P.parseText(SAMPLE.buildSession().text);
  const out = REV.reviewHands(parsed.hands, { thresholdBB: 25, payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3], poolUSD: 100000 });
  const csv = REV.toCSV(out.graded, { poolUSD: 100000 });
  const lines = csv.split('\n');
  eq(lines.length, out.graded.length + 1);
  ok(lines[0].indexOf('Hand ID') === 0 && lines[0].indexOf('Grade') > 0);
  ok(lines[1].split(',').length >= 10);
});

test('non-tournament / missing hero cards are ignored safely', () => {
  const txt = psPushFold(18).replace('Dealt to Hero [Ah Kh]\n', '');
  const h = P.parseText(txt).hands[0];
  eq(REV.analyzeHand(h, { thresholdBB: 25, payouts: [50, 30, 20] }), null);
});

summary('mtt');
