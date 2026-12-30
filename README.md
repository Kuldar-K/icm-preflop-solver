# ICM Preflop Solver & MTT Hand Review

**▶ Live tool: [cryptogambling.best/tools/icm-preflop-solver](https://cryptogambling.best/tools/icm-preflop-solver/)** · MIT source · zero dependencies · 100% client-side

Your MTT hand histories, graded by exact ICM — free, in your browser, no 7-day trial that auto-renews. Drop a PokerStars / GGPoker / ACR-WPN / CoinPoker / PokerNow tournament hand history and every short-stack shove, call-all-in and bubble spot is solved with exact Malmuth-Harville ICM, a Bubble Factor matrix, and 169-hand Nash push/fold ranges. Or build any custom payout spot (2–9 players, antes, satellites, PKO bounties) and solve it interactively with node locking.

![ICM Preflop Solver — final table spot, 13×13 EV matrix, stack-to-ICM chart, Bubble Factor heatmap and the 120-hand MTT review](docs/screenshot.png)

- **100% local.** Static files only. No build step, no dependencies, no network code at all.
- **Strict CSP:** `connect-src 'none'`, `worker-src 'self'`. `fetch` / `XMLHttpRequest` / `sendBeacon` / `WebSocket` / `EventSource` are wrapped **before** any app code runs, and the header badge shows the live outbound-call counter (it stays at 0).
- **Post-session study only — not RTA.** Never use it as Real-Time Assistance at live or online tables.
- **Companion tool:** the hand-history parsers are shared with the [Poker Hand History Analyzer](https://github.com/Kuldar-K/poker-hand-history-analyzer) (PokerStars, GGPoker, ACR/WPN, CoinPoker, PokerNow).

---

## 1. Quick start

```bash
# any static server works; nothing to install or build
python -m http.server 8801 --bind 127.0.0.1 --directory dist
# then open http://127.0.0.1:8801/index.html
```

A Web Worker is required for the solver. Opening `dist/index.html` through `file://` works for the UI, but browsers block `importScripts` workers on `file://`, so serve the folder over HTTP.

### 10-second proof that nothing is uploaded

1. Open the tool (or your local copy) and press **F12 → Network**.
2. Tick **Preserve log** / **Disable cache**, then reload the page.
3. Click **Load Final Table Spot Preset**, **Load Sample 120-Hand MTT Session**, node-lock a seat, export the CSV — anything you like.
4. Look at the request list: only `index.html`, `styles.css`, the local `*.js` files and `worker.js` appear. **The "transferred" column for every one of them is local; there are zero requests to any other host, zero POSTs, zero beacons, and the header badge keeps reading `net calls: 0`.** The CSP header `connect-src 'none'` makes any outbound call impossible even if code tried.
5. Drop your own hand history: the file is read with the File API, never sent anywhere.

**Two 1-click demos** (no files needed):

| Button | What it loads |
|---|---|
| **Load Final Table Spot Preset** | 6-max FT, 4 left, 30/21/15/12/11/11. Hero (CO, 9.5 BB) shoves into BTN/SB/BB. ICM shove range **21.0%** vs ChipEV **34.1%** — a 13.1 pp ICM tax; Bubble Factor into the covering BB is **1.72** (need 63.2% equity to call). |
| **Load Sample 120-Hand MTT Final Table Session** | 120 real PokerStars + GGPoker hand-history texts (generated, then fed through the real parser) with **40 gradable spots**: 25 optimal, 5 marginal, 6 inaccuracy, 4 blunders, 9.29% of the prize pool lost. |

---

## 2. What it does

### A. Interactive solver
- **Push/fold (Hero first to act)**, 2–9 players, custom stacks (BB or chips), SB/BB, **big-blind ante / classic ante / none**, dead ante from players who folded before the spot, custom payout structures or 7 presets (9-max FT, 6-max FT, 8-max FT, 9-man SNG 50/30/20, 6-man SNG 65/35, Satellite bubble 5-left/4-paid, ChipEV winner-takes-all).
- **Facing an open raise (3-bet shove / resteal)**: open size 2.0–3.0 BB, opener range %, opener call-shove range %, break-even fold equity.
- **Nash equilibrium** via damped best response (fictitious play) over the 169-hand strategies, with a transparent **exploitability** metric (the largest EV gain any seat could still make by switching to its best response — typically ≤ 0.05 pp) and iteration count.
- **ChipEV comparison** built in: the same spot is re-solved with a winner-takes-all payout array (where Malmuth-Harville equity is exactly chip share) so you see the ICM tax on every range and every hand.
- **Node locking**: lock any seat to *Top X%* (slider), a preset tag (Nit / Nash / Loose) or by clicking cells on the 13×13 grid. The re-solve is immediate and shows the **exploit gain vs pure Nash** in percentage points.
- **PKO bounties** (optional, per-player $): bounty equity credited to the eliminator plus a proportional-eliminator model for the rest of the pool.
- **13×13 grid**: color = diffEV (% of prize pool), value in the cell, mixed-strategy frequency bar, hover tooltip (action EV, fold EV, diffEV in % and $, ChipEV diffEV, equilibrium frequency, call probability), click to lock.
- **Pure-SVG visuals**: stack-to-ICM-equity bars (chip % vs $EV %), Bubble Factor heatmap with required equity, cumulative EV-loss curve for sessions.
- **Exports**: range string (HRC/Equilab syntax `22+, A2s+, K7s+…`), grid CSV (169 rows), solved-spot JSON, `@media print` study report.

### B. MTT hand-history batch grader
- Drop `.txt`, `.log`, `.csv`, `.gz` or `.zip` (nested archives up to depth 3 — the gz/zip reader is pure JS with a `DecompressionStream` fast path).
- Parsers are **reused from the [Poker Hand History Analyzer](https://github.com/Kuldar-K/poker-hand-history-analyzer)** (PokerStars, GGPoker, ACR/WPN incl. legacy UTF-16, CoinPoker, PokerNow CSV) and cover stacks, blinds, antes, positions, preflop actions and hero hole cards.
- Extracts every preflop push/fold or facing-all-in decision with effective stack ≤ **25 BB** (configurable), plus an optional **resteal** toggle for facing open raises.
- Batches every spot through the exact ICM Nash solver in the Worker, then grades Hero's actual action:
  - **diffEV** of the chosen action vs the Nash-optimal action, in **% of the prize pool** and **$**;
  - grade pills: `Optimal` (≥ −0.05%), `Marginal` (−0.05% … −0.25%), `Inaccuracy` (−0.25% … −0.75%), `Blunder` (< −0.75%);
  - KPIs: spots graded, ICM accuracy score, total EV lost (% and $), missed shoves vs bad calls, biggest leak;
  - **1-click "Open in Solver"** loads the exact stacks, blinds, ante, dead chips and payouts into the solver and highlights Hero's hand cell.
- Stage presets: Final Table 9-max / 6-max / 8-max, Bubble, Deep ITM, Early (ChipEV), or custom payouts.
- IndexedDB persistence (opt-in, with restore and a two-step wipe).

---

## 3. Architecture

```
dist/                    pure static files, zero dependencies (298 KB total)
  index.html   38 KB     shell, CSP, privacy guard, JSON-LD (SoftwareApplication + FAQPage + HowTo)
  styles.css   19 KB     every selector scoped under .icm-root / .icm-modal
  app.js       46 KB     UI, SVG rendering, IndexedDB, exports
  worker.js     3 KB     message router (solve / review / warm-up)
  worker-boot.js 2 KB    promise wrapper around the Worker
  icm.js       11 KB     exact Malmuth-Harville ICM, Bubble Factor matrix, bounty equity
  equities.js  42 KB     169x169 preflop equity table (28.7 KB uint16 payload, base64)
  solver.js    33 KB     Nash push/fold, resteal, node locking, PKO, ChipEV compare
  mtt-review.js 18 KB    spot extraction, grading, summary KPIs, CSV
  parsers.js   54 KB     PokerStars / GGPoker / ACR-WPN / CoinPoker / PokerNow (shared)
  archive.js   13 KB     zero-dependency gzip / zip reader
  sample.js    18 KB     FT preset + synthetic 120-hand session generator
scripts/gen-equities.mjs deterministic table build + exact-golden verification
test/                    6 suites, 74 assertions, `node test/run-all.mjs`
test/fixtures/           real hand histories from four rooms + PokerNow CSV logs
```

**Embedding-ready.** All CSS is scoped under `.icm-root` / `.icm-modal` and every HTML `id` starts with `icm-` (both enforced by `test/html.test.mjs`), so the page can be dropped into a PHP template at `/tools/icm-preflop-solver/` with no style or id collisions. The only globals it adds are `ICM.engine`, `ICMEQ`, `ICMSolver`, `ICMReview`, `ICMSample`, `ICMWorker` and `ICMHH`.

**Worker warm-up.** On load the worker runs two tiny throwaway solves so the JIT compiles the hot loops; the first real 9-max solve then takes ~60–90 ms instead of ~450 ms.

---

## 4. Methodology

### Malmuth-Harville ICM (exact)
The probability that player *i* takes the next place among an alive set *S* is `s_i / Σ s_S`. Removing that player and repeating gives the finish-order distribution (the same model as Plackett-Luce). The implementation is a subset DP over the 2^n alive sets: 9-handed is 512 subsets, ~56 µs per evaluation. Players with 0 chips are busted and receive the bottom remaining prizes. Above 10 players it falls back to a deterministic seeded Monte-Carlo (20,000 permutations) and flags the result — the UI only ever uses ≤ 9.

### Bubble Factor and required equity
For seats *i* and *j* the effective stack is `min(s_i, s_j)`. The engine computes `E_win` and `E_lose` for *i*, then

```
Bubble Factor = (E_now − E_lose) / (E_win − E_now)
required calling equity at a 50% ChipEV baseline = BF / (1 + BF)
risk premium = required − 50%
```

A BF of 1.72 means you need 63.2% equity where ChipEV would ask for 50%.

### 169×169 preflop equity table
`scripts/gen-equities.mjs` ships a 7-card evaluator (13-bit rank masks, 8192-entry flush/straight tables) that was diff-tested against a brute-force 5-card-subset reference on 200,000 random hands (0 mismatches). For every class matchup it enumerates **all disjoint combo pairs** and samples 120,000 boards (ties = ½). Nine benchmark pairs are solved by **exact enumeration** of all C(48,5) boards over suit-canonical combos and stored in the table verbatim. The table is stored as a uint16 upper triangle (14,365 entries = 28,730 bytes → 38,308 base64 chars) and decoded lazily. Symmetry `E(i,j) + E(j,i) = 1` holds exactly and the diagonal is exactly 0.5.

| matchup | equity | exact | Δ |
|---|---|---|---|
| AA vs KK | 81.946% | 81.95% | −0.004 |
| AKs vs QQ | 46.049% | 46.05% | −0.001 |
| AKo vs 22 | 47.350% | 47.35% | 0.000 |
| 72o vs AA | 11.800% | 11.80% | 0.000 |
| JTs vs AKo | 40.514% | 40.51% | +0.004 |
| KK vs AKs | 65.893% | 65.89% | +0.003 |
| QQ vs AKo | 56.757% | 56.76% | −0.003 |
| T9s vs A5o | 48.251% | 48.25% | +0.001 |
| 22 vs AKo | 52.650% | 52.65% | 0.000 |

Card removal is a blocker matrix `B[h][k]` = expected fraction of class-*k* combos not blocked by a hand from class *h* (e.g. AKo leaves 3 of 6 AA combos, so 0.5). Every range-equity query is blocker-adjusted, and call probabilities are blocker-aware per pusher hand (`P(caller calls | pusher holds h)`), which matters for hands like AK/AQ.

### Nash push/fold
- Player 0 (first to act) shoves all-in or folds.
- Each player behind, in action order, calls all-in or folds; the **first caller in order** takes the pot in the EV model (pot odds for later players are re-evaluated in the solver's own node, and their own calling ranges are what create overcalls).
- Equilibrium: damped best response (fictitious play) on the 169-hand 0/1 strategies, λ = 0.28, stopping when max |BR − strategy| < 2.5e-4 or exploitability < 4e-5 of the prize pool (≤ 120 iterations).
- **Side pots** are handled in the three-way (overcall) branch: main pot = 3 × min(contribution) + dead, excess = heads-up side pot between the two largest contributors, with the caller's own side-pot win probability taken from the hand's equity against the pusher's range.
- **Overcall model.** A caller's EV is a probability-weighted blend of the heads-up showdown and a three-way pot: `P(overcall)` comes from the players behind's own calling ranges, and three-way equity shares come from a strength-ratio (Bradley-Terry) model over the three pairwise equities. This is an approximation — see the caveats.

### ChipEV comparison
ICM with a single prize reduces exactly to chip share, so ChipEV mode is the same solver with `payouts = [1]`. The comparison KPI reports both ranges and the ICM tax in percentage points.

### PKO bounties
Each bounty is an extra prize for the eliminator. In an all-in the busted player's bounty goes to the winner of the pot; for the remaining pool a **proportional-eliminator** model is used: when a player busts next out of an alive set, the eliminator is drawn among survivors proportionally to chips. Half-bounty recycling is folded into the remaining pool.

---

## 5. Verification

```
$ node test/run-all.mjs
Suite finished in 7.4 s — 6/6 test files passed.   (74 assertions)
```

| suite | what it proves (highlights) |
|---|---|
| `icm.test.mjs` (15) | 3-player `[5000,3000,2000]` / `[50,30,20]` → `38.3929 / 32.7500 / 28.8571`; equal stacks → equal equity; equities sum to the pool; **6-player exact vs a permutation-enumeration reference (1e-10)**; **9-max exact vs an independent 60k Plackett-Luce simulation (±0.6 pp)**; busted player gets the bottom prize; >10 fallback flagged; BF > 1 on the bubble, covering stack pays less than the short stack, BF = 1 when equity is linear; ChipEV == chip share; bounty closed forms. |
| `equities.test.mjs` (10) | 9 golden matchups within 0.35 pp; symmetry exact; diagonal 0.5; all equities in (0,1); combo counts 6/4/12 = 1,326; disjoint combos; grid round-trip; blocker identities (AKo halves AA, AA keeps 1/6 of itself, 72o blocks nothing); top-X% monotone; range syntax. |
| `solver.test.mjs` (12) | HU 10 bb ChipEV → SB 55–64% / BB 34–42% (published Nash 58.3% / 37.3%); ranges shrink monotonically with depth; exploitability < 5e-4; **locking BB to 0% → Hero shoves 100%**; locked ranges preserved; ICM call ranges tighter than ChipEV; satellite bubble; resteal ranges move with the opener's fold frequency; PKO bounty widens the covering stack; 9-max sanity + timing; every seat exposes EV/diffEV/freq for 169 hands; <2 players rejected. |
| `mtt.test.mjs` (14) | PokerStars / GGPoker / ACR / PokerNow fixtures (incl. an all-in shove and a BB ante) → spot type, hero class, effective stack, ante type, dead chips; threshold filtering; blunder detection (folding AKo first-in); grade bands; resteal toggle; the 120-hand sample (120 hands, 40 spots, full grade mix, cumulative series); 1-click payload re-solves to the same diffEV; CSV shape; real room fixtures (PokerStars, GGPoker, ACR UTF-16, CoinPoker, PokerNow CSV) all parse. |
| `html.test.mjs` (18) | CSP `connect-src 'none'` + `worker-src 'self'`; privacy guard wraps all five network APIs before app code; badge text; RTA notice; **every id prefixed `icm-`**; **every CSS selector scoped under `.icm-root` / `.icm-modal`**; canonical / Open Graph / Twitter URLs point at the live page; header **"MIT source ↗"** link (target `_blank`, `rel="noopener noreferrer"`) sits directly left of the badge; JSON-LD `license` / `codeRepository` / `sameAs`; no remote assets; no network API in any app/worker file; worker imports only local files; dist is flat and < 400 KB; **publish files** (LICENSE MIT 2026 Kuldar-K, package.json, `.gitignore`, `.gitattributes` LF + PNG binary, `docs/screenshot.png`, README live link + embedded screenshot + companion link). |
| `benchmark.test.mjs` (5) | measured below. |

### Benchmarks (Node 19, warm)

| operation | measured |
|---|---|
| 9-max exact ICM equity | **0.056 ms** per call |
| 169×169 lookup sweep (28,561 equities) | **0.18 ms** |
| HU 10 bb ChipEV Nash solve | **12 ms** |
| 9-max final table ICM Nash solve | **62 ms** |
| Batch grade, 40 spots (120 hands) | **395 ms** |
| Build the 120-hand sample session | **3 ms** |

Equity table build (one-off): 120,000 samples per matchup → **279 s**, plus 9 exact golden pairs.

---

## 6. Browser QA (ego-browser, Chromium)

Desktop 1440 px dark + light, mobile 390 px, print emulation, served from `python -m http.server` on `127.0.0.1:8801`:

| check | result |
|---|---|
| console errors / unhandled rejections | **0** |
| outbound network calls (`window.__icmNet.calls`) | **0** on every page state |
| horizontal overflow at 1440 / 390 px | none (`scrollWidth − innerWidth ≤ 0`) |
| default spot (6-max FT, 4 left) | shove 21.0%, ChipEV 34.1%, BF 1.72, exploitability 0.006 pp |
| 1-click FT preset | 4 seats, 169 cells, range text, BF matrix, SVG chart |
| node locking BB → Nit | Hero 17.1% → **36.1%**, exploit gain **+0.062 pp**, 12 locked cells, unlock restores |
| 9 players | 12.4% UTG shove, 89 ms, no layout break |
| resteal mode | "Resteal spot · 2 players", break-even fold equity 16.8% |
| 120-hand sample batch | 120 hands → 40 spots in ~1.5 s, 25 optimal / 5 marginal / 6 inaccuracy / 4 blunder |
| "Open in Solver" from a blunder | loads 3-handed spot, selects SB, highlights TT cell (+1.9), payouts and ante preserved |
| real file upload | `.txt.gz` (10,466 B gz → 161,646 B) through `FileReader` → 120 hands → 40 spots |
| range copy button | "Copied" |
| grid CSV export | 170 lines (header + 169), diffEV + ChipEV + freq columns |
| review CSV export | 41 lines (header + 40) |
| IndexedDB | auto-save → reload (empty) → restore (40 rows) → wipe (two-step modal, cancel works) |
| print emulation | white report, controls hidden, grid and tables readable |
| mobile 390 px | 169 cells, 22 px cells, no overflow, review table scrolls inside its wrapper |

---

## 7. Honest caveats

- **Scope is preflop push/fold and resteal.** No opens, limps, 3-bet pots below all-in, postflop play or multi-street GTO. When the money goes in the model assumes a check-down, so equity realisation, position and playability are not modelled.
- **ICM is a model, not truth.** Malmuth-Harville has no table dynamics, no skill edge and no future game simulation (**FGS is not modelled**). A 9-handed FT "Nash" range is an average of a game that is not really this game.
- **Multiway is approximate.** Multiway equity is not derivable from a pairwise table, so overcallers are handled as a heads-up/three-way blend with a strength-ratio share model. Side pots are modelled in the three-way branch, but four-way pots are collapsed into the three-way branch's probabilities. Pots with 3+ callers are rare in push/fold trees, but this is an approximation.
- **The first-caller EV model** assumes the earliest caller in order takes the pot for the pusher's EV; later players' overcalls enter only through each caller's own EV (their overcall probability). This is the standard single-caller simplification.
- **Range boundaries are sensitive.** The equity table is within about ±0.15 pp per matchup (120k samples; goldens are exact). Hands sitting within a hair of break-even flip; a 3–4 pp range difference against a published chart is usually boundary noise, not a model disagreement. Our 10 bb HU ChipEV equilibrium (58.4% / 38.0%) matches published values (58.3% / 37.3%).
- **PKO bounty valuation is proportional/approximate**, not an exact progressive-knockout equilibrium: the "half of the bounty is added to your own bounty" rule is folded into the remaining pool.
- **Hand-history formats drift.** The parsers are the proven ones from the [Poker Hand History Analyzer](https://github.com/Kuldar-K/poker-hand-history-analyzer) and are tested against real fixtures from four rooms plus PokerNow CSV logs; unusual formats (legacy summaries, run-it-twice, PLO) may be skipped rather than mis-parsed, and the review panel reports skipped blocks.
- **Batch grading assumes one payout structure per session.** The stage preset (or custom payouts) applies to every hand; if your session spans several pay jumps the % figures are "share of the prizes still in play at that hand".
- **Post-session study only.** It does not connect to any poker room and does not read client memory or tables — and using it while playing violates the rules of every major room.

---

## 8. Regenerating the equity table

```bash
node scripts/gen-equities.mjs --bench        # 7-card evaluator throughput
node scripts/gen-equities.mjs --exact-only   # exact golden pairs (exact enumeration)
node scripts/gen-equities.mjs --samples 120000   # rebuild dist/equities.js (~5 min)
```

The generator is deterministic (per-matchup seeds) and replaces the nine golden pairs with exact values. Rebuilding changes the table only by sampling noise.

---

## 9. License

MIT © 2026 Kuldar-K. Not affiliated with ICMIZER, HoldemResources Calculator, GTO Wizard or any poker room.
