/* ICM Worker — runs the equity lookups, the push/fold solver and the batch
 * hand-history review off the main thread. Zero network access: all libraries
 * are local importScripts files. */
/* global importScripts, ICMHH, ICM, ICMEQ, ICMSolver, ICMReview */
importScripts('icm.js', 'equities.js', 'parsers.js', 'archive.js', 'solver.js', 'mtt-review.js');

function post(msg) { self.postMessage(msg); }

self.onmessage = function (ev) {
  var msg = ev.data || {};
  var id = msg.id;

  if (msg.type === 'warm') {
    // Trigger JIT compilation of the hot loops with a tiny heads-up solve so the
    // first real solve does not pay the tier-up cost.
    var t0 = Date.now();
    try {
      ICMSolver.solvePushFold({
        players: [{ stack: 10 }, { stack: 10 }], sb: 0.5, bb: 1, ante: 0, anteType: 'none',
        payouts: [1], model: 'chip'
      }, { chipCompare: false, maxIter: 30 });
      ICMSolver.solvePushFold({
        players: [{ stack: 12 }, { stack: 12 }, { stack: 12 }], sb: 0.5, bb: 1, ante: 1, anteType: 'bb',
        payouts: [50, 30, 20], model: 'icm'
      }, { chipCompare: false, maxIter: 30 });
      var e = ICMEQ.eq(0, 1);
      post({ id: id, ok: true, result: { warmMs: Date.now() - t0, aaVsKk: e } });
    } catch (err) {
      post({ id: id, ok: false, error: String(err && err.message || err) });
    }
    return;
  }

  if (msg.type === 'solve') {
    try {
      var spot = msg.spot || {};
      var opts = msg.opts || {};
      var res = spot.mode === 'resteal' ? ICMSolver.solveResteal(spot, opts) : ICMSolver.solvePushFold(spot, opts);
      post({ id: id, ok: true, result: res });
    } catch (err2) {
      post({ id: id, ok: false, error: String(err2 && err2.stack || err2) });
    }
    return;
  }

  if (msg.type === 'review') {
    (async function () {
      try {
        var files = msg.files || [];
        var expanded = await ICMHH.Archive.expandFiles(files);
        var hands = [], skipped = 0, perFile = [], i;
        for (i = 0; i < expanded.files.length; i++) {
          var f = expanded.files[i];
          var text = ICMHH.Parsers.decodeText(f.bytes);
          var pr = ICMHH.Parsers.parseText(text);
          for (var k = 0; k < pr.hands.length; k++) hands.push(pr.hands[k]);
          skipped += pr.skippedHands.length;
          perFile.push({ name: f.name, hands: pr.hands.length, skipped: pr.skippedHands.length });
          post({ id: id, type: 'progress', phase: 'parse', done: i + 1, total: expanded.files.length });
        }
        var out = ICMReview.reviewHands(hands, msg.opts || {}, function (p) {
          post({ id: id, type: 'progress', phase: 'solve', done: p.done, total: p.total });
        });
        out.files = perFile;
        out.expandedSkipped = expanded.skipped;
        out.hands = hands.length;
        out.skipped = skipped;
        post({ id: id, ok: true, result: out });
      } catch (err3) {
        post({ id: id, ok: false, error: String(err3 && err3.stack || err3) });
      }
    })();
    return;
  }

  post({ id: id, ok: false, error: 'Unknown message type: ' + msg.type });
};
