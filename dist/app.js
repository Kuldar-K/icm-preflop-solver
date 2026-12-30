/* ICM Preflop Solver — app shell. All heavy math runs in worker.js; this file
 * only builds the spot, renders results (SVG/CSS) and manages local storage. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var EQ = window.ICMEQ, SOL = window.ICMSolver, SAMPLE = window.ICMSample;
  var N = 169;
  var STAGES = {
    ft9: [30, 20, 14, 10, 8, 6, 5, 4, 3],
    ft6: [30, 21, 15, 12, 11, 11],
    ft8: [29, 19, 13, 9.5, 7.5, 6, 5, 4],
    bubble: [30, 18, 11, 7.5, 5.5, 4.5, 4, 3.5, 3, 2.7, 2.4, 2.2, 2, 1.9, 1.8],
    deep: [20, 13, 9.5, 7.5, 6, 5, 4.2, 3.6, 3.2, 2.8, 2.5, 2.2, 2, 1.8, 1.6],
    early: [100]
  };
  var LOCK_PRESETS = { nit: 8, nash: null, loose: 35 };

  var S = {
    theme: 'dark', tab: 'solver',
    unit: 'bb', bbChips: 1000,
    spot: {
      mode: 'pushfold', n: 4, stacks: [9.5, 15.6, 5.25, 23.75],
      sb: 0.5, bb: 1, anteType: 'bb', ante: 1, dead: 2,
      payoutKey: 'ft6', payouts: [30, 21, 15, 12, 11, 11], pool: 100000, bounties: '',
      openTo: 2.2, openerRange: 40, openerCall: 7
    },
    locked: {}, selected: 0, result: null, heroClass: -1, solving: false, baselineBR: null,
    review: null, reviewOpts: { stage: 'ft9', payouts: [30, 20, 14, 10, 8, 6, 5, 4, 3], thresholdBB: 25, resteal: false, pool: 100000 },
    reviewFiles: [], reviewName: '', lastSolveMs: 0
  };

  /* ------------------------------------------------------------------ */
  /* small helpers                                                       */
  /* ------------------------------------------------------------------ */
  function el(tag, cls, text) { var d = document.createElement(tag); if (cls) d.className = cls; if (text != null) d.textContent = text; return d; }
  function fmt(x, d) { return (x == null || !isFinite(x)) ? '—' : x.toFixed(d == null ? 2 : d); }
  function pct(x, d) { return (x >= 0 ? '+' : '') + x.toFixed(d == null ? 2 : d) + '%'; }
  function money(x) { return (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toLocaleString('en-US', { maximumFractionDigits: 0 }); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function parseList(str) {
    return String(str || '').split(/[,\s;]+/).map(function (x) { return parseFloat(x); }).filter(function (x) { return isFinite(x) && x > 0; });
  }
  function hexToRgb(h) { var n = parseInt(h.replace('#', ''), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function mix(a, b, t) {
    var A = hexToRgb(a), B = hexToRgb(b);
    return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * t) + ',' + Math.round(A[1] + (B[1] - A[1]) * t) + ',' + Math.round(A[2] + (B[2] - A[2]) * t) + ')';
  }

  /* ------------------------------------------------------------------ */
  /* theme + tabs                                                        */
  /* ------------------------------------------------------------------ */
  function applyTheme() {
    $('icm-root').setAttribute('data-theme', S.theme);
    $('icm-themeToggle').textContent = S.theme === 'dark' ? 'Light' : 'Dark';
    if (S.result) { renderStacksChart(); renderBubble(); }
    if (S.review) renderEvChart();
  }
  function setTab(tab) {
    S.tab = tab;
    ['solver', 'review', 'method'].forEach(function (t) {
      var on = t === tab;
      $('icm-panel' + t.charAt(0).toUpperCase() + t.slice(1)).classList.toggle('icm-panel-on', on);
      $('icm-tab' + t.charAt(0).toUpperCase() + t.slice(1)).classList.toggle('icm-tab-on', on);
    });
  }

  /* ------------------------------------------------------------------ */
  /* form -> spot                                                        */
  /* ------------------------------------------------------------------ */
  function readStacks() {
    var out = [], rows = document.querySelectorAll('#icm-stacks .icm-stackrow input');
    for (var i = 0; i < rows.length; i++) {
      var v = parseFloat(rows[i].value);
      if (!isFinite(v) || v <= 0) v = 1;
      if (S.unit === 'chips') v = v / (S.bbChips || 1);
      out.push(+v.toFixed(4));
    }
    return out;
  }
  function collectSpot() {
    var sp = S.spot;
    var stacks = readStacks();
    var payouts = parseList($('icm-payouts').value);
    if (!payouts.length) payouts = (STAGES[sp.payoutKey] || STAGES.ft9).slice();
    var sb = parseFloat($('icm-sb').value); if (!(sb >= 0)) sb = 0.5;
    var bb = parseFloat($('icm-bb').value); if (!(bb > 0)) bb = 1;
    var ante = parseFloat($('icm-ante').value); if (!(ante >= 0)) ante = 0;
    var players = [];
    var labels = SOL.labelsFor(stacks.length);
    for (var i = 0; i < stacks.length; i++) {
      players.push({ stack: stacks[i] / bb * 1, label: (i === 0 ? 'Hero · ' : '') + labels[i] });
    }
    // stacks are entered in big blinds: normalise so BB == 1
    for (i = 0; i < players.length; i++) players[i].stack = stacks[i] / bb;
    var bounties = parseList($('icm-bounties').value);
    var spot = {
      mode: sp.mode, players: players, sb: sb / bb, bb: 1, ante: ante / bb, anteType: $('icm-anteType').value,
      dead: Math.max(0, (parseFloat($('icm-dead').value) || 0) / bb),
      payouts: payouts, poolUSD: Math.max(1, parseFloat($('icm-pool').value) || 100000), model: 'icm'
    };
    if (bounties.length) {
      // bounties entered in $ -> expressed as a fraction of the prize pool
      spot.bounties = [];
      for (i = 0; i < players.length; i++) spot.bounties.push((bounties[i] || 0) / spot.poolUSD);
    }
    if (sp.mode === 'resteal') {
      spot.bb = 1;
      spot.sb = sb / bb;
      spot.openTo = Math.max(1, parseFloat($('icm-openTo').value) || 2.2) / bb;
      spot.openerRangePct = Math.max(1, Math.min(100, parseFloat($('icm-openerRange').value) || 40));
      spot.openerCallPct = Math.max(0.5, Math.min(60, parseFloat($('icm-openerCall').value) || 7));
    }
    return spot;
  }

  function renderStackInputs() {
    var n = parseInt($('icm-players').value, 10) || 4;
    var cur = S.spot.stacks.slice();
    var labels = SOL.labelsFor(n);
    var host = $('icm-stacks');
    host.innerHTML = '';
    for (var i = 0; i < n; i++) {
      var row = el('div', 'icm-stackrow');
      row.appendChild(el('span', 'icm-stacklab', labels[i]));
      var inp = document.createElement('input');
      inp.className = 'icm-input'; inp.type = 'number'; inp.step = '0.1'; inp.min = '0.5';
      inp.setAttribute('aria-label', labels[i] + ' stack');
      inp.value = cur[i] != null ? cur[i] : (i === 0 ? 10 : 20);
      inp.addEventListener('change', onSpotChange);
      row.appendChild(inp);
      host.appendChild(row);
    }
    S.spot.n = n;
  }

  /* ------------------------------------------------------------------ */
  /* solving                                                             */
  /* ------------------------------------------------------------------ */
  function solve() {
    var spot = collectSpot();
    var opts = { chipCompare: spot.mode !== 'resteal' ? true : true };
    if (spot.mode !== 'resteal') opts.maxIter = 140;
    var locked = {};
    var any = false;
    Object.keys(S.locked).forEach(function (k) { if (S.locked[k]) { locked[k] = S.locked[k]; any = true; } });
    if (any) opts.locked = locked;
    S.solving = true;
    var t0 = performance.now();
    window.ICMWorker.solve(spot, opts).then(function (res) {
      S.solving = false;
      S.lastSolveMs = Math.round(performance.now() - t0);
      if (!res || !res.ok) { toast(res && res.error || 'solve failed'); return; }
      S.result = res;
      S.result.hasLock = any;
      S.baselineBR = any ? S.baselineBR : heroBR(res);
      S.result.poolUSD = spot.poolUSD;
      S.result.spotIn = spot;
      if (S.selected >= res.seats.length) S.selected = 0;
      renderSolver();
    }).catch(function (e) {
      S.solving = false;
      toast('Solver error: ' + (e && e.message || e));
    });
  }
  var solveTimer = null;
  function onSpotChange() {
    clearTimeout(solveTimer);
    solveTimer = setTimeout(solve, 180);
  }

  /* ------------------------------------------------------------------ */
  /* solver rendering                                                    */
  /* ------------------------------------------------------------------ */
  function renderSolver() {
    var r = S.result;
    if (!r) return;
    renderSeatTabs();
    renderSolverKpis();
    renderGrid();
    renderRangeBox();
    renderStacksChart();
    renderBubble();
    $('icm-spotTitle').textContent = (r.mode === 'resteal' ? 'Resteal spot' : 'Push/fold spot') + ' · ' + r.n + ' players · ' + Math.round(r.sb * 100) / 100 + '/' + Math.round(r.bb * 100) / 100 + (r.ante ? ' · ante ' + Math.round(r.ante * 100) / 100 : '');
  }

  function renderSeatTabs() {
    var r = S.result, host = $('icm-seatTabs');
    host.innerHTML = '';
    r.seats.forEach(function (s, i) {
      var b = el('button', 'icm-seat' + (i === S.selected ? ' icm-seat-on' : ''));
      b.type = 'button';
      b.innerHTML = esc(s.label) + ' <b>' + s.rangePct.toFixed(1) + '%</b>' + (s.locked ? ' <span class="icm-seat-lock">LOCK</span>' : '');
      b.title = s.role === 'pusher' ? 'Shove range' : (s.role === 'caller' ? 'Call range' : 'Shove range');
      b.addEventListener('click', function () { S.selected = i; renderSolver(); });
      host.appendChild(b);
    });
  }

  function heroBR(r) {
    var st = r.seats[0], t = 0;
    for (var i = 0; i < N; i++) t += (EQ.COMBO_COUNT(i) / 1326) * Math.max(st.ev[i], st.foldEV);
    return t;
  }

  function kpi(k, v, s, cls) {
    var d = el('div', 'icm-kpi');
    d.appendChild(el('div', 'icm-kpi-k', k));
    var vv = el('div', 'icm-kpi-v' + (cls ? ' ' + cls : ''), v);
    d.appendChild(vv);
    if (s) d.appendChild(el('div', 'icm-kpi-s', s));
    return d;
  }

  function renderSolverKpis() {
    var r = S.result, host = $('icm-solverKpis');
    host.innerHTML = '';
    var pool = r.poolUSD || 100000;
    var pusher = r.seats[0];
    var chipPusher = (r.chip && r.chip.seats) ? r.chip.seats[0] : null;
    host.appendChild(kpi(pusher.role === 'resteal' ? 'Hero shove range' : 'Pusher shove range', pusher.rangePct.toFixed(1) + '%', Math.round(pusher.combos) + ' combos' + (r.mode === 'resteal' ? '' : ' (ICM)')));
    if (chipPusher && chipPusher.rangePct != null) {
      var tax = chipPusher.rangePct - pusher.rangePct;
      host.appendChild(kpi('ChipEV shove range', chipPusher.rangePct.toFixed(1) + '%', (tax >= 0 ? 'ICM tax −' : 'ICM bonus +') + Math.abs(tax).toFixed(1) + ' pp'));
    } else if (r.mode === 'resteal' && r.beFoldEq != null) {
      host.appendChild(kpi('Break-even fold equity', (r.beFoldEq * 100).toFixed(1) + '%', 'for a 35% equity hand'));
    }
    host.appendChild(kpi('Nash exploitability', (r.convergence.exploitability * 100).toFixed(3) + ' pp', r.convergence.iterations + ' iterations', r.convergence.exploitability * 100 < 0.05 ? 'icm-good' : 'icm-warn'));
    // biggest bubble factor for the selected seat
    var bf = null, bfSeat = -1;
    var row = r.bubble.rows[S.selected] || [];
    for (var j = 0; j < row.length; j++) if (row[j] && (bf == null || row[j].bf > bf.bf)) { bf = row[j]; bfSeat = j; }
    if (bf) host.appendChild(kpi('Max Bubble Factor', bf.bf.toFixed(2), 'vs ' + seatLabel(r, bfSeat) + ' · needs ' + (bf.reqEquity * 100).toFixed(1) + '%', bf.bf > 1.4 ? 'icm-bad' : ''));
    host.appendChild(kpi('Solve time', S.lastSolveMs + ' ms', 'in Worker · ' + r.seats.length + ' seats'));
    if (r.hasLock && S.baselineBR != null) {
      var gain = (heroBR(r) - S.baselineBR) * 100;
      host.appendChild(kpi('Exploit gain (Hero)', (gain >= 0 ? '+' : '') + gain.toFixed(3) + ' pp', 'vs pure Nash, with locked ranges', gain > 0.0005 ? 'icm-good' : ''));
    }
    host.appendChild(kpi('Chips in play', Math.round(r.totalChips).toLocaleString('en-US'), 'BB units · pool ' + money(pool).replace('+', '')));
  }

  function cellColor(v) {
    // v = diffEV in % of the prize pool
    var t = Math.max(-1, Math.min(1, v / 2.2));
    if (Math.abs(t) < 0.05) return 'hsl(42 55% 25%)';
    if (t > 0) return 'hsl(152 62% ' + (18 + 15 * t).toFixed(0) + '%)';
    return 'hsl(352 60% ' + (20 + 14 * -t).toFixed(0) + '%)';
  }

  function handClassAt(row, col) { return EQ.gridIndex(row, col); }

  function renderGrid() {
    var r = S.result;
    var seat = r.seats[S.selected];
    var host = $('icm-grid');
    host.innerHTML = '';
    var isLocked = !!S.locked[S.selected];
    $('icm-gridTitle').textContent = seat.label + ' — ' + (seat.role === 'caller' ? 'call' : 'shove') + ' EV (' + seat.rangePct.toFixed(1) + '% range)';
    for (var row = 0; row < 13; row++) {
      for (var col = 0; col < 13; col++) {
        var idx = handClassAt(row, col);
        var v = seat.diffEV[idx] * 100;
        var f = seat.freq ? seat.freq[idx] : (v > 0 ? 1 : 0);
        var cell = el('button', 'icm-cell');
        cell.type = 'button';
        cell.setAttribute('data-idx', idx);
        cell.setAttribute('data-row', row);
        cell.setAttribute('data-col', col);
        cell.style.background = cellColor(v);
        if (idx === S.heroClass) cell.classList.add('icm-cell-hero');
        if (isLocked) cell.classList.add(f > 0.5 ? 'icm-cell-on' : 'icm-cell-off');
        var lab = el('span', 'icm-cell-lab', EQ.LABELS[idx]);
        var val = el('span', 'icm-cell-val', (v >= 0 ? '+' : '') + v.toFixed(Math.abs(v) < 1 ? 2 : 1));
        cell.appendChild(lab); cell.appendChild(val);
        if (f > 0.01 && f < 0.99) {
          var fb = el('span', 'icm-cell-freq');
          fb.style.width = Math.round(f * 100) + '%';
          cell.appendChild(fb);
        }
        if (isLocked && f > 0.5) cell.appendChild(el('span', 'icm-cell-lock', '🔒'));
        cell.addEventListener('mouseenter', onCellEnter);
        cell.addEventListener('mousemove', onCellMove);
        cell.addEventListener('mouseleave', hideTip);
        cell.addEventListener('click', onCellClick);
        cell.addEventListener('focus', onCellEnter);
        cell.addEventListener('blur', hideTip);
        host.appendChild(cell);
      }
    }
  }

  function onCellEnter(ev) {
    var r = S.result; if (!r) return;
    var target = ev.currentTarget || ev.target;
    var idx = parseInt(target.getAttribute('data-idx'), 10);
    var seat = r.seats[S.selected];
    var v = seat.diffEV[idx] * 100;
    var chipV = r.chip && r.chip.seats && r.chip.seats[S.selected] ? r.chip.seats[S.selected].diffEV[idx] * 100 : null;
    var pool = r.poolUSD || 100000;
    var tip = $('icm-tooltip');
    var act = seat.action === 'call' ? 'Call' : 'Shove';
    var lines = [
      '<b>' + EQ.LABELS[idx] + '</b> · ' + EQ.COMBO_COUNT(idx) + ' combos · ' + seat.label,
      '<div class="icm-tt-row"><span>' + act + ' EV</span><span>' + (seat.ev[idx] * 100).toFixed(3) + '%</span></div>',
      '<div class="icm-tt-row"><span>Fold EV</span><span>' + (seat.foldEV * 100).toFixed(3) + '%</span></div>',
      '<div class="icm-tt-row"><span>diffEV</span><span>' + (v >= 0 ? '+' : '') + v.toFixed(3) + '% (' + money(v / 100 * pool) + ')</span></div>',
      '<div class="icm-tt-row"><span>Equilibrium ' + act.toLowerCase() + ' freq</span><span>' + Math.round((seat.freq[idx] || 0) * 100) + '%</span></div>' +
      (chipV != null ? '<div class="icm-tt-row"><span>ChipEV diffEV</span><span>' + (chipV >= 0 ? '+' : '') + chipV.toFixed(3) + '%</span></div>' : '') +
      (seat.role === 'caller' && seat.callProb != null ? '<div class="icm-tt-row"><span>Range call prob</span><span>' + (seat.callProb * 100).toFixed(1) + '%</span></div>' : '')
    ];
    tip.innerHTML = lines.join('');
    tip.hidden = false;
    onCellMove(ev);
  }
  function onCellMove(ev) {
    var tip = $('icm-tooltip');
    if (tip.hidden) return;
    var x = (ev.clientX || 0) + 14, y = (ev.clientY || 0) + 14;
    var w = tip.offsetWidth || 240, h = tip.offsetHeight || 120;
    if (x + w > window.innerWidth - 8) x = window.innerWidth - w - 8;
    if (y + h > window.innerHeight - 8) y = window.innerHeight - h - 8;
    tip.style.left = Math.max(4, x) + 'px';
    tip.style.top = Math.max(4, y) + 'px';
  }
  function hideTip() { $('icm-tooltip').hidden = true; }

  function onCellClick(ev) {
    var r = S.result; if (!r) return;
    var idx = parseInt(ev.currentTarget.getAttribute('data-idx'), 10);
    var seat = r.seats[S.selected];
    var cur = S.locked[S.selected] || S.locked[S.selected + ''] || null;
    if (!cur) {
      cur = Float64Array.from(seat.freq);
      S.locked[S.selected] = cur;
    }
    cur[idx] = cur[idx] > 0.5 ? 0 : 1;
    solve();
  }

  function renderRangeBox() {
    var r = S.result, seat = r.seats[S.selected];
    var cur = S.locked[S.selected] || seat.freq;
    var pctv = SOL.rangePct(cur);
    $('icm-rangePct').textContent = pctv.toFixed(1) + '%';
    $('icm-rangeText').textContent = SOL.rangeToText(cur) || '—';
    $('icm-lockSlider').value = Math.round(Math.min(100, pctv));
    $('icm-lockPct').textContent = Math.round(Math.min(100, pctv));
    $('icm-lockWho').textContent = seat.label + ' · ' + (seat.role === 'caller' ? 'calling range' : 'shoving range') + (S.locked[S.selected] ? ' (locked — click cells to edit)' : '');
  }

  /* ---------------- stack-to-equity chart ---------------- */
  function seatLabel(r, i) {
    if (r.seats[i] && r.seats[i].label) return r.seats[i].label;
    if (r.labels && r.labels[i]) return r.labels[i];
    return 'seat ' + (i + 1);
  }

  function renderStacksChart() {
    var r = S.result;
    var host = $('icm-chartStacks');
    if (!r) return;
    var n = r.labels ? r.labels.length : r.seats.length;
    var W = 680, rowH = 38, top = 26, H = top + n * rowH + 10;
    var maxV = 0, i;
    for (i = 0; i < n; i++) maxV = Math.max(maxV, r.chipShare[i] || 0, r.icmShare[i] || 0);
    maxV = Math.max(0.05, maxV * 1.12);
    var x0 = 72, x1 = W - 96;
    function sx(v) { return x0 + (x1 - x0) * (v / maxV); }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Stack to ICM equity distribution">';
    s += '<text x="' + x0 + '" y="12" class="icm-svg-ax">Chip share</text>';
    s += '<rect x="' + ((x0 + x1) / 2 - 60) + '" y="4" width="10" height="8" rx="2" fill="#1fb6ff" opacity=".85"/><text x="' + ((x0 + x1) / 2 - 46) + '" y="12" fill="currentColor" opacity=".75" font-size="10">chips</text>';
    s += '<rect x="' + ((x0 + x1) / 2 + 8) + '" y="4" width="10" height="8" rx="2" fill="#34e39b" opacity=".9"/><text x="' + ((x0 + x1) / 2 + 22) + '" y="12" fill="currentColor" opacity=".75" font-size="10">ICM $EV</text>';
    for (i = 0; i < n; i++) {
      var y = top + i * rowH;
      var chip = r.chipShare[i] || 0, icm = r.icmShare[i] || 0;
      s += '<text x="6" y="' + (y + 15) + '" fill="currentColor" font-size="11.5" font-family="ui-monospace,monospace">' + esc(seatLabel(r, i).slice(0, 12)) + '</text>';
      s += '<rect x="' + x0 + '" y="' + (y + 3) + '" width="' + Math.max(1, sx(chip) - x0) + '" height="11" rx="3" fill="#1fb6ff" opacity=".8"/>';
      s += '<rect x="' + x0 + '" y="' + (y + 16) + '" width="' + Math.max(1, sx(icm) - x0) + '" height="11" rx="3" fill="#34e39b" opacity=".9"/>';
      s += '<text x="' + (sx(Math.max(chip, icm)) + 6) + '" y="' + (y + 15) + '" fill="currentColor" font-size="10.5" font-family="ui-monospace,monospace">' + (chip * 100).toFixed(1) + '% / ' + (icm * 100).toFixed(1) + '%</text>';
      s += '<text x="' + (sx(Math.max(chip, icm)) + 6) + '" y="' + (y + 27) + '" fill="currentColor" opacity=".55" font-size="10">' + ((icm - chip) >= 0 ? '+' : '') + ((icm - chip) * 100).toFixed(2) + 'pp ICM</text>';
    }
    s += '</svg>';
    host.innerHTML = s;
  }

  /* ---------------- bubble factor matrix ---------------- */
  function renderBubble() {
    var r = S.result;
    var host = $('icm-bfTable');
    if (!r) return;
    var n = r.labels ? r.labels.length : r.seats.length;
    var html = '<table class="icm-bf"><thead><tr><th>seat ↓ vs →</th>';
    for (var j = 0; j < n; j++) html += '<th>' + esc(seatLabel(r, j)) + '</th>';
    html += '</tr></thead><tbody>';
    for (var i = 0; i < n; i++) {
      html += '<tr><td>' + esc(seatLabel(r, i)) + '</td>';
      for (j = 0; j < n; j++) {
        if (i === j) { html += '<td style="opacity:.35">—</td>'; continue; }
        var c = r.bubble.rows[i][j];
        if (!c) { html += '<td>—</td>'; continue; }
        var bf = c.bf;
        var col = bf > 2.2 ? 'var(--neg)' : bf > 1.4 ? '#e39b4a' : bf > 1.05 ? 'var(--amb)' : 'var(--pos)';
        html += '<td class="' + (i === S.selected ? 'icm-bf-hi' : '') + '"><span style="color:' + col + '">' + bf.toFixed(2) + '</span><small>req ' + (c.reqEquity * 100).toFixed(1) + '% · ' + (c.dLose * 100).toFixed(2) + 'pp risk</small></td>';
      }
      html += '</tr>';
    }
    html += '</tbody></table>';
    host.innerHTML = html;
  }

  /* ------------------------------------------------------------------ */
  /* MTT review                                                          */
  /* ------------------------------------------------------------------ */
  function stagePayouts() {
    var key = $('icm-stage').value;
    if (key === 'custom') {
      var p = parseList($('icm-reviewPayouts').value);
      return p.length ? p : STAGES.ft9.slice();
    }
    return (STAGES[key] || STAGES.ft9).slice();
  }

  function reviewOpts() {
    return {
      thresholdBB: Math.max(5, Math.min(60, parseFloat($('icm-threshold').value) || 25)),
      resteal: $('icm-resteal').checked,
      payouts: stagePayouts(),
      poolUSD: Math.max(1, parseFloat($('icm-pool2').value) || 100000),
      openerRangePct: 40, openerCallPct: 7
    };
  }

  function bytesOf(text) { return new TextEncoder().encode(text); }

  function runReview(files, label) {
    S.reviewFiles = files; S.reviewName = label || '';
    $('icm-reviewFiles').textContent = label ? ('Loaded: ' + label) : (files.length + ' file(s) loaded');
    $('icm-reviewMeta').textContent = 'solving…';
    var opts = reviewOpts();
    S.reviewOpts = opts;
    window.ICMWorker.review(files, opts, function (p) {
      $('icm-reviewMeta').textContent = p.phase === 'parse' ? 'parsing…' : ('solving ' + p.done + ' / ' + p.total + ' spots…');
    }).then(function (res) {
      res.opts = opts;
      res.label = label || '';
      S.review = res;
      renderReview();
      if ($('icm-persist').checked) saveLocal(true);
    }).catch(function (e) {
      $('icm-reviewMeta').textContent = 'error: ' + (e && e.message || e);
      toast('Review failed: ' + (e && e.message || e));
    });
  }

  function renderReview() {
    var r = S.review;
    if (!r) return;
    $('icm-reviewMeta').textContent = r.hands + ' hands · ' + r.graded.length + ' spots graded · ' + (r.files || []).length + ' file(s) · pool $' + (r.summary && r.opts ? Number(r.opts.poolUSD).toLocaleString('en-US') : '');
    var sm = r.summary;
    var host = $('icm-reviewKpis');
    host.innerHTML = '';
    host.appendChild(kpi('Spots graded', String(sm.spots), sm.optimal + ' optimal · ' + sm.blunder + ' blunders'));
    host.appendChild(kpi('ICM accuracy', sm.accuracyPct.toFixed(1) + '%', 'score ' + sm.accuracy.toFixed(1) + ' / 100', sm.accuracyPct >= 80 ? 'icm-good' : sm.accuracyPct >= 65 ? 'icm-warn' : 'icm-bad'));
    host.appendChild(kpi('Total EV lost', sm.evLostPct.toFixed(2) + '%', money(sm.evLostUSD), sm.evLostPct > 5 ? 'icm-bad' : sm.evLostPct > 1.5 ? 'icm-warn' : 'icm-good'));
    host.appendChild(kpi('Missed shoves', String(sm.missedShoves), sm.missedShovePct.toFixed(2) + '% of pool lost', sm.missedShoves ? 'icm-warn' : ''));
    host.appendChild(kpi('Bad calls / shoves', String(sm.badCalls), sm.badCallPct.toFixed(2) + '% of pool lost', sm.badCalls ? 'icm-warn' : ''));
    if (sm.biggest) host.appendChild(kpi('Biggest leak', sm.biggest.heroHand + ' · ' + sm.biggest.grade, sm.biggest.evLoss.toFixed(2) + '% lost (' + money(sm.biggest.diffUSD) + ') · ' + sm.biggest.handId.split(':').pop(), 'icm-bad'));

    renderEvChart();
    renderReviewTable();
  }

  function gradeClass(g) {
    return g === 'Optimal' ? 'icm-gr-opt' : g === 'Marginal' ? 'icm-gr-mar' : g === 'Inaccuracy' ? 'icm-gr-ina' : 'icm-gr-blu';
  }

  function renderReviewTable() {
    var r = S.review, body = $('icm-reviewBody');
    body.innerHTML = '';
    r.graded.forEach(function (s, i) {
      var tr = document.createElement('tr');
      var spotLab = s.type === 'resteal' ? 'resteal' : (s.type === 'callallin' ? 'face all-in' : 'push/fold');
      tr.innerHTML = '<td>' + (i + 1) + '</td>' +
        '<td title="' + esc(s.handId) + '">' + esc(s.handId.split(':').pop()) + '</td>' +
        '<td>' + spotLab + '</td>' +
        '<td>' + esc(s.heroPos) + '</td>' +
        '<td><strong>' + esc(s.heroHand) + '</strong> <span style="opacity:.6">' + esc((s.heroCards || []).join('')) + '</span></td>' +
        '<td>' + s.effBB.toFixed(1) + '</td>' +
        '<td>' + esc(s.heroAction) + '</td>' +
        '<td>' + esc(s.optimalAction) + '</td>' +
        '<td>' + (s.chosenDiff >= 0 ? '+' : '') + s.chosenDiff.toFixed(3) + '</td>' +
        '<td>' + money(s.diffUSD) + '</td>' +
        '<td><span class="icm-gr ' + gradeClass(s.grade) + '">' + s.grade + '</span></td>' +
        '<td><button type="button" class="icm-btn icm-open-btn" data-open="' + i + '">Open in Solver</button></td>';
      body.appendChild(tr);
    });
    var btns = body.querySelectorAll('button[data-open]');
    for (var k = 0; k < btns.length; k++) {
      btns[k].addEventListener('click', function (ev) {
        var idx = parseInt(ev.currentTarget.getAttribute('data-open'), 10);
        openInSolver(r.graded[idx]);
      });
    }
  }

  function renderEvChart() {
    var r = S.review, host = $('icm-chartEv');
    if (!r) return;
    var ser = r.summary.series;
    var W = 680, H = 210, L = 46, R = 14, T = 14, B = 26;
    var maxY = 0;
    ser.forEach(function (p) { maxY = Math.max(maxY, p.cum); });
    maxY = Math.max(1, maxY * 1.12);
    var n = Math.max(2, ser.length);
    function X(i) { return L + (W - L - R) * (i / (n - 1)); }
    function Y(v) { return T + (H - T - B) * (1 - v / maxY); }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Cumulative ICM EV loss">';
    for (var g = 0; g <= 4; g++) {
      var gv = maxY * g / 4;
      s += '<line x1="' + L + '" y1="' + Y(gv).toFixed(1) + '" x2="' + (W - R) + '" y2="' + Y(gv).toFixed(1) + '" stroke="currentColor" stroke-opacity=".12"/>';
      s += '<text x="' + (L - 6) + '" y="' + (Y(gv) + 3.5).toFixed(1) + '" text-anchor="end" font-size="9.5" fill="currentColor" opacity=".6">' + gv.toFixed(1) + '%</text>';
    }
    var d = '', area = '';
    ser.forEach(function (p, i) {
      d += (i === 0 ? 'M' : 'L') + X(i).toFixed(1) + ' ' + Y(p.cum).toFixed(1) + ' ';
    });
    area = d + 'L' + X(ser.length - 1).toFixed(1) + ' ' + Y(0) + ' L' + X(0).toFixed(1) + ' ' + Y(0) + ' Z';
    s += '<path d="' + area + '" fill="#34e39b" opacity=".10"/>';
    s += '<path d="' + d + '" fill="none" stroke="#34e39b" stroke-width="1.8"/>';
    ser.forEach(function (p, i) {
      var col = p.grade === 'Blunder' ? '#ff6b6b' : p.grade === 'Inaccuracy' ? '#e39b4a' : p.grade === 'Marginal' ? '#d8b23a' : '#34e39b';
      var rad = p.grade === 'Blunder' ? 4.2 : 2.8;
      s += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(p.cum).toFixed(1) + '" r="' + rad + '" fill="' + col + '"><title>' + esc(p.hand) + ' · ' + p.grade + ' · ' + p.evLoss.toFixed(2) + '% lost · cumulative ' + p.cum.toFixed(2) + '%</title></circle>';
    });
    var step = Math.max(1, Math.ceil(ser.length / 12));
    for (var i2 = 0; i2 < ser.length; i2 += step) {
      s += '<text x="' + X(i2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="9.5" fill="currentColor" opacity=".55">#' + ser[i2].i + '</text>';
    }
    s += '<text x="' + L + '" y="' + (H - 8 + 0) + '" font-size="9.5" fill="currentColor" opacity="0">.</text>';
    s += '</svg>';
    host.innerHTML = s;
  }

  function openInSolver(spot) {
    if (!spot || !spot.payload) return;
    var p = spot.payload;
    // mode + players
    $('icm-mode').value = p.type === 'resteal' ? 'resteal' : 'pushfold';
    $('icm-players').value = String(p.players.length);
    var bbU = p.bb || 1;
    S.spot.stacks = p.players.map(function (x) { return +(x.stack / bbU).toFixed(2); });
    S.unit = 'bb'; $('icm-unitToggle').checked = false;
    renderStackInputs();
    $('icm-sb').value = +(p.sb / bbU).toFixed(3); $('icm-bb').value = 1; $('icm-anteType').value = p.anteType;
    $('icm-ante').value = +((p.ante || 0) / bbU).toFixed(3);
    $('icm-dead').value = +((p.dead || 0) / bbU).toFixed(3);
    $('icm-pool').value = (S.review && S.review.opts ? S.review.opts.poolUSD : 100000);
    $('icm-payoutPreset').value = 'custom';
    $('icm-payouts').value = (p.payouts || []).join(', ');
    S.spot.payoutKey = 'custom';
    $('icm-bounties').value = '';
    if (p.type === 'resteal') { $('icm-openTo').value = +(p.openTo / bbU).toFixed(3); $('icm-openerRange').value = p.openerRangePct; $('icm-openerCall').value = p.openerCallPct; }
    $('icm-restealRows').hidden = p.type !== 'resteal';
    S.selected = p.type === 'resteal' ? 0 : p.heroSeat;
    S.locked = {};
    S.heroClass = p.heroClass;
    setTab('solver');
    solve();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ------------------------------------------------------------------ */
  /* local storage                                                       */
  /* ------------------------------------------------------------------ */
  var DB_NAME = 'icm-preflop-solver', STORE = 'sessions';
  function withDB(fn) {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () { var db = req.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE); };
      req.onerror = function () { reject(req.error); };
      req.onsuccess = function () { fn(req.result, resolve, reject); };
    });
  }
  function saveLocal(silent) {
    if (!S.review) return;
    var payload = {
      savedAt: Date.now(), label: S.review.label,
      review: { graded: S.review.graded, summary: S.review.summary, opts: S.review.opts, hands: S.review.hands, files: S.review.files },
      preset: { spot: S.spot, unit: S.unit, bbChips: S.bbChips }
    };
    withDB(function (db, resolve, reject) {
      var tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(payload, 'last');
      tx.oncomplete = function () { db.close(); $('icm-idbStatus').textContent = 'saved ' + new Date(payload.savedAt).toLocaleTimeString(); resolve(true); };
      tx.onerror = function () { db.close(); reject(tx.error); };
    }).then(function () { if (!silent) toast('Saved locally'); }).catch(function (e) { $('icm-idbStatus').textContent = 'save failed'; });
  }
  function restoreLocal() {
    withDB(function (db, resolve, reject) {
      var tx = db.transaction(STORE, 'readonly');
      var rq = tx.objectStore(STORE).get('last');
      rq.onsuccess = function () { db.close(); resolve(rq.result || null); };
      rq.onerror = function () { db.close(); reject(rq.error); };
    }).then(function (data) {
      if (!data || !data.review) { toast('Nothing saved yet'); return; }
      S.review = data.review;
      S.review.opts = data.review.opts || reviewOpts();
      S.review.label = data.label || 'saved session';
      if (data.preset && data.preset.spot) S.spot = data.preset.spot;
      renderReview();
      $('icm-idbStatus').textContent = 'restored ' + new Date(data.savedAt).toLocaleString();
      setTab('review');
    }).catch(function () { toast('Restore failed'); });
  }
  function wipeLocal() {
    withDB(function (db, resolve, reject) {
      var tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = function () { db.close(); resolve(true); };
      tx.onerror = function () { db.close(); reject(tx.error); };
    }).then(function () { $('icm-idbStatus').textContent = 'wiped'; }).catch(function () { toast('Wipe failed'); });
  }

  /* ------------------------------------------------------------------ */
  /* exports                                                             */
  /* ------------------------------------------------------------------ */
  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 500);
  }
  function copyText(text, btn) {
    function done() { if (btn) { var old = btn.textContent; btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = old; }, 1200); } }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }

  function gridCSV() {
    var r = S.result, seat = r.seats[S.selected];
    var lines = ['Hand,Combos,Action,ActionEV %,FoldEV %,diffEV %,diffEV $,ChipEV diffEV %,Equilibrium freq %,Locked'];
    for (var i = 0; i < N; i++) {
      var lock = S.locked[S.selected] ? (S.locked[S.selected][i] > 0.5 ? 'locked-shove' : 'locked-fold') : '';
      lines.push([EQ.LABELS[i], EQ.COMBO_COUNT(i), seat.action,
        (seat.ev[i] * 100).toFixed(4), (seat.foldEV * 100).toFixed(4), (seat.diffEV[i] * 100).toFixed(4),
        ((seat.diffEV[i]) * (r.poolUSD || 0)).toFixed(2),
        (r.chip && r.chip.seats && r.chip.seats[S.selected] ? (r.chip.seats[S.selected].diffEV[i] * 100).toFixed(4) : ''),
        ((seat.freq[i] || 0) * 100).toFixed(1), lock].join(','));
    }
    return lines.join('\n');
  }

  function spotJSON() {
    var r = S.result;
    var seats = r.seats.map(function (s) {
      var o = { label: s.label, role: s.role, stack: s.stack, rangePct: s.rangePct, combos: s.combos, locked: !!s.locked, foldEV_pct: s.foldEV * 100 };
      o.topHands = EQ.LABELS.filter(function (l, k) { return s.freq[k] > 0.5; });
      return o;
    });
    return JSON.stringify({
      tool: 'ICM Preflop Solver & MTT Hand Review', version: 1,
      spot: { mode: r.mode, players: r.stacks, sb: r.sb, bb: r.bb, ante: r.ante, anteType: r.anteType, payouts: r.payouts, bounties: r.bounties, model: r.model },
      convergence: r.convergence, seats: seats, bubble: r.bubble.rows
    }, null, 1);
  }

  function toast(msg) {
    $('icm-reviewFiles').textContent = msg;
    $('icm-idbStatus').textContent = msg;
  }

  /* ------------------------------------------------------------------ */
  /* wiring                                                              */
  /* ------------------------------------------------------------------ */
  function bindSpotControls() {
    $('icm-players').addEventListener('change', function () { renderStackInputs(); onSpotChange(); });
    $('icm-mode').addEventListener('change', function () {
      var m = $('icm-mode').value;
      S.spot.mode = m;
      $('icm-restealRows').hidden = m !== 'resteal';
      if (m === 'resteal') { $('icm-players').value = '2'; renderStackInputs(); }
      onSpotChange();
    });
    ['icm-sb', 'icm-bb', 'icm-anteType', 'icm-ante', 'icm-payouts', 'icm-pool', 'icm-dead', 'icm-bounties', 'icm-openTo', 'icm-openerRange', 'icm-openerCall'].forEach(function (id) {
      $(id).addEventListener('change', onSpotChange);
    });
    $('icm-payoutPreset').addEventListener('change', function () {
      var k = $('icm-payoutPreset').value;
      S.spot.payoutKey = k;
      if (k !== 'custom') { $('icm-payouts').value = (STAGES[k] || STAGES.ft9).join(', '); }
      onSpotChange();
    });
    $('icm-unitToggle').addEventListener('change', function () {
      var chips = $('icm-unitToggle').checked;
      var bb = parseFloat($('icm-bb').value) || 1;
      var bbC = parseFloat($('icm-bbChips').value) || 1000;
      var rows = document.querySelectorAll('#icm-stacks .icm-stackrow input');
      for (var i = 0; i < rows.length; i++) {
        var v = parseFloat(rows[i].value) || 0;
        rows[i].value = chips ? Math.round(v * bb * bbC) : +(v / (bb * bbC)).toFixed(2);
      }
      S.unit = chips ? 'chips' : 'bb';
      onSpotChange();
    });
    $('icm-solveBtn').addEventListener('click', function () { S.locked = {}; S.heroClass = -1; solve(); });
    // node locking
    $('icm-lockSlider').addEventListener('input', function () {
      var pctv = parseFloat($('icm-lockSlider').value);
      $('icm-lockPct').textContent = pctv;
    });
    $('icm-lockSlider').addEventListener('change', function () {
      var pctv = parseFloat($('icm-lockSlider').value);
      S.locked[S.selected] = SOL.topRange(pctv, { full: true });
      solve();
    });
    var lbtns = document.querySelectorAll('[data-lock]');
    for (var i = 0; i < lbtns.length; i++) {
      lbtns[i].addEventListener('click', function (ev) {
        var k = ev.currentTarget.getAttribute('data-lock');
        var seat = S.result && S.result.seats[S.selected];
        if (!seat) return;
        if (k === 'clear') delete S.locked[S.selected];
        else if (k === 'nash') S.locked[S.selected] = Float64Array.from(seat.freq);
        else {
          var pctv = k === 'nit' ? (seat.role === 'caller' ? 5 : 8) : (seat.role === 'caller' ? 22 : 45);
          S.locked[S.selected] = SOL.topRange(pctv, { full: true });
        }
        solve();
      });
    }
    $('icm-copyRange').addEventListener('click', function () {
      var seat = S.result.seats[S.selected];
      copyText(SOL.rangeToText(S.locked[S.selected] || seat.freq), $('icm-copyRange'));
    });
    $('icm-exportCsv').addEventListener('click', function () { download('icm-grid-' + S.result.seats[S.selected].label.replace(/\W+/g, '-') + '.csv', gridCSV(), 'text/csv'); });
    $('icm-copyJson').addEventListener('click', function () { copyText(spotJSON(), $('icm-copyJson')); });
    $('icm-printBtn').addEventListener('click', function () { printReport('solver'); });
  }

  function bindReviewControls() {
    var drop = $('icm-drop');
    drop.addEventListener('click', function () { $('icm-fileInput').click(); });
    drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('icm-fileInput').click(); } });
    ['dragenter', 'dragover'].forEach(function (t) {
      drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('icm-drop-on'); });
    });
    ['dragleave', 'drop'].forEach(function (t) {
      drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('icm-drop-on'); });
    });
    drop.addEventListener('drop', function (e) {
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) handleFiles(files);
    });
    $('icm-fileInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files.length) handleFiles(e.target.files);
      e.target.value = '';
    });
    $('icm-sampleBtn').addEventListener('click', loadSample);
    $('icm-sampleBtn2').addEventListener('click', loadSample);
    $('icm-clearReview').addEventListener('click', function () {
      S.review = null; S.reviewFiles = [];
      $('icm-reviewBody').innerHTML = ''; $('icm-reviewKpis').innerHTML = ''; $('icm-chartEv').innerHTML = '';
      $('icm-reviewMeta').textContent = '—'; $('icm-reviewFiles').textContent = 'No files loaded yet.';
    });
    ['icm-stage', 'icm-reviewPayouts', 'icm-threshold', 'icm-pool2', 'icm-resteal'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        if (S.review && S.reviewFiles && S.reviewFiles.length) runReview(S.reviewFiles, S.reviewName);
      });
    });
    $('icm-exportReviewCsv').addEventListener('click', function () {
      if (!S.review) return;
      download('icm-mtt-review.csv', reviewCSV(S.review), 'text/csv');
    });
    $('icm-printReview').addEventListener('click', function () { printReport('review'); });
    $('icm-copyReviewJson').addEventListener('click', function () {
      if (!S.review) return;
      copyText(JSON.stringify({ summary: S.review.summary, opts: S.review.opts, spots: S.review.graded.map(function (g) {
        var o = {}; for (var k in g) if (k !== 'payload') o[k] = g[k]; return o;
      }) }, null, 1), $('icm-copyReviewJson'));
    });
    $('icm-saveBtn').addEventListener('click', function () { saveLocal(false); });
    $('icm-restoreBtn').addEventListener('click', restoreLocal);
    $('icm-wipeBtn').addEventListener('click', function () { confirmBox('Wipe local data?', 'This removes the saved graded session and custom presets from this browser\'s IndexedDB. It cannot be undone.', 'Wipe', wipeLocal); });
  }

  function handleFiles(fileList) {
    var files = [], names = [];
    var list = Array.prototype.slice.call(fileList);
    var pending = list.length;
    list.forEach(function (f) {
      var fr = new FileReader();
      fr.onload = function () {
        files.push({ name: f.name, bytes: new Uint8Array(fr.result) });
        names.push(f.name);
        if (--pending === 0) runReview(files, names.join(', '));
      };
      fr.onerror = function () { if (--pending === 0) toast('Could not read ' + f.name); };
      fr.readAsArrayBuffer(f);
    });
  }

  function loadSample() {
    var s = SAMPLE.buildSession();
    $('icm-stage').value = 'ft9';
    $('icm-reviewPayouts').value = STAGES.ft9.join(', ');
    runReview([{ name: 'sample-120-hand-mtt-final-table.txt', bytes: bytesOf(s.text) }], 'sample-120-hand-mtt-final-table.txt (synthetic)');
    setTab('review');
  }

  function reviewCSV(r) {
    var lines = ['Hand ID,Tournament,Room,Blinds,Ante,Hero Seat,Effective BB,Hero Hand,Hero Action,Optimal Action,diffEV %,diffEV $,Grade,EV Loss %'];
    r.graded.forEach(function (s) {
      lines.push([s.handId, s.tourney, s.room, s.sb + '/' + s.bb + (s.ante ? ' ' + (s.anteType || 'bb') + ' ante ' + s.ante : ''), s.ante, s.heroPos + ' (' + s.heroSeat + ')', s.effBB.toFixed(1), s.heroHand, s.heroAction, s.optimalAction, s.chosenDiff.toFixed(3), s.diffUSD.toFixed(2), s.grade, s.evLoss.toFixed(3)].join(','));
    });
    return lines.join('\n');
  }

  function printReport(which) {
    ['Solver', 'Review', 'Method'].forEach(function (n) { $('icm-panel' + n).classList.toggle('icm-print-on', n.toLowerCase() === which); });
    setTab(which);
    setTimeout(function () { window.print(); }, 60);
  }

  function confirmBox(title, text, yesLabel, onYes) {
    var m = $('icm-modal');
    $('icm-modalTitle').textContent = title;
    $('icm-modalText').textContent = text;
    $('icm-modalYes').textContent = yesLabel;
    m.hidden = false;
    function close() { m.hidden = true; $('icm-modalYes').removeEventListener('click', yes); $('icm-modalNo').removeEventListener('click', no); }
    function yes() { close(); onYes(); }
    function no() { close(); }
    $('icm-modalYes').addEventListener('click', yes);
    $('icm-modalNo').addEventListener('click', no);
  }

  function renderGolden() {
    var rows = [['AA vs KK', 81.95], ['AKs vs QQ', 46.05], ['AKo vs 22', 47.35], ['72o vs AA', 11.80], ['JTs vs AKo', 40.51], ['KK vs AKs', 65.89], ['QQ vs AKo', 56.76], ['T9s vs A5o', 48.25], ['22 vs AKo', 52.65]];
    var host = $('icm-goldenList');
    if (!host || !EQ) return;
    var html = '';
    rows.forEach(function (r) {
      var a = EQ.LABELS.indexOf(r[0].split(' vs ')[0]), b = EQ.LABELS.indexOf(r[0].split(' vs ')[1]);
      var v = EQ.eq(a, b) * 100;
      html += '<li><strong>' + r[0] + '</strong>: ' + v.toFixed(2) + '% (exact ' + r[1].toFixed(2) + '%, Δ ' + (v - r[1]).toFixed(3) + ' pp)</li>';
    });
    host.innerHTML = html;
  }

  function init() {
    renderStackInputs();
    $('icm-payoutPreset').value = S.spot.payoutKey;
    $('icm-payouts').value = STAGES.ft6.join(', ');
    $('icm-pool2').value = S.reviewOpts.pool;
    renderGolden();
    applyTheme();
    bindSpotControls();
    bindReviewControls();
    $('icm-themeToggle').addEventListener('click', function () { S.theme = S.theme === 'dark' ? 'light' : 'dark'; applyTheme(); });
    var tabs = $('icm-tabs').querySelectorAll('.icm-tab');
    for (var i = 0; i < tabs.length; i++) tabs[i].addEventListener('click', function (ev) { setTab(ev.currentTarget.getAttribute('data-tab')); });
    window.addEventListener('icm-net', updateBadge);
    updateBadge();
    window.ICMWorker.warm().then(function () { solve(); }).catch(function (e) {
      toast('Worker unavailable: ' + (e && e.message || e));
    });
  }

  function updateBadge() {
    var n = window.__icmNet || { calls: 0, bytes: 0 };
    var b = $('icm-privacyBadge');
    b.textContent = '100% Local — 0 bytes uploaded · net calls: ' + n.calls;
    b.setAttribute('data-calls', String(n.calls));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
