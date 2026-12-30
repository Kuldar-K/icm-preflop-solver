/* Worker bootstrap — promise wrapper around dist/worker.js with a graceful
 * in-page fallback message if Workers are unavailable (e.g. file:// pages). */
(function (global) {
  'use strict';
  var pending = {}, seq = 0, worker = null, failed = false;

  function ensure() {
    if (worker || failed) return worker;
    try {
      worker = new Worker('worker.js');
      worker.onmessage = function (ev) {
        var m = ev.data || {};
        var p = pending[m.id];
        if (!p) return;
        if (m.type === 'progress') { if (p.onProgress) p.onProgress(m); return; }
        delete pending[m.id];
        if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error || 'worker error'));
      };
      worker.onerror = function (e) {
        failed = true;
        Object.keys(pending).forEach(function (k) { pending[k].reject(new Error('Worker failed: ' + (e.message || 'load error'))); delete pending[k]; });
      };
    } catch (e) { failed = true; worker = null; }
    return worker;
  }

  function call(msg, onProgress) {
    return new Promise(function (resolve, reject) {
      var w = ensure();
      if (!w) { reject(new Error('Web Workers are not available in this context')); return; }
      var id = ++seq;
      pending[id] = { resolve: resolve, reject: reject, onProgress: onProgress };
      msg.id = id;
      w.postMessage(msg);
    });
  }

  global.ICMWorker = {
    warm: function () { return call({ type: 'warm' }); },
    solve: function (spot, opts) { return call({ type: 'solve', spot: spot, opts: opts || {} }); },
    review: function (files, opts, onProgress) { return call({ type: 'review', files: files, opts: opts || {} }, onProgress); },
    available: function () { return !failed; }
  };
})(window);
