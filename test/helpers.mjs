/* Tiny zero-dependency test harness: each *.test.mjs runs in its own process. */
let passed = 0, failed = 0;

/* Synchronous-first: a sync test body is awaited immediately so the summary
 * printed at the end of a test file shows real counts. */
export function test(name, fn) {
  let out;
  try {
    out = fn();
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name);
    console.log('       ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n       '));
    return;
  }
  if (out && typeof out.then === 'function') {
    return out.then(function () {
      passed++;
      console.log('  ok   ' + name);
    }, function (e) {
      failed++;
      console.log('  FAIL ' + name);
      console.log('       ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n       '));
    });
  }
  passed++;
  console.log('  ok   ' + name);
}
export function ok(cond, msg) { if (!cond) throw new Error(msg || 'expected truthy'); }
export function eq(a, b, msg) {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error((msg || 'not equal') + ': got ' + sa + ' expected ' + sb);
}
export function close(a, b, eps, msg) {
  if (!(Math.abs(a - b) <= eps)) throw new Error((msg || 'not close') + ': ' + a + ' vs ' + b + ' (eps ' + eps + ')');
}
export function inRange(a, lo, hi, msg) {
  if (!(a >= lo && a <= hi)) throw new Error((msg || 'out of range') + ': ' + a + ' not in [' + lo + ', ' + hi + ']');
}
export function throws(fn, msg) {
  let threw = false;
  try { fn(); } catch (e) { threw = true; }
  if (!threw) throw new Error(msg || 'expected function to throw');
}
export function summary(name) {
  console.log(`  ${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}
