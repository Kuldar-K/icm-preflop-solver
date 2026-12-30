/* Static-asset assertions: CSP, privacy guard, embedding safety (icm- ids and
 * .icm-root scoped CSS), SEO markup, offline purity. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test, ok, eq, summary } from './helpers.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const css = readFileSync(join(DIST, 'styles.css'), 'utf8');
const LIVE = 'https://cryptogambling.best/tools/icm-preflop-solver/';

test('strict CSP: connect-src none, worker-src self, no remote origins', () => {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
  ok(m, 'CSP meta present');
  const csp = m[1];
  ok(/connect-src 'none'/.test(csp), 'connect-src none');
  ok(/worker-src 'self'/.test(csp), 'worker-src self');
  ok(/default-src 'self'/.test(csp));
  ok(/object-src 'none'/.test(csp));
  ok(!/https?:\/\//.test(csp.replace(/https?:\/\/www\.w3\.org[^ ]*/g, '')), 'no remote origins in CSP');
});

test('privacy guard wraps fetch/XHR/sendBeacon/WebSocket/EventSource before app code', () => {
  const guard = html.slice(html.indexOf('window.__icmErrors = []'));
  for (const fn of ['window.fetch', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource']) {
    ok(guard.indexOf(fn) > 0, 'guard mentions ' + fn);
  }
  const guardPos = html.indexOf('window.__icmErrors = []');
  const appPos = html.indexOf('<script src="app.js">');
  ok(guardPos > 0 && guardPos < appPos, 'guard runs before app.js');
});

test('live privacy badge starts at zero calls', () => {
  ok(/id="icm-privacyBadge"[^>]*>100% Local — 0 bytes uploaded · net calls: 0</.test(html));
});

test('RTA / post-session study notice is prominent', () => {
  ok(/Post-session study only — no RTA/.test(html));
  ok(/never use as Real-Time Assistance/i.test(html));
});

test('every HTML id is prefixed with icm-', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  ok(ids.length > 60, 'found ' + ids.length + ' ids');
  const bad = ids.filter(id => !id.startsWith('icm-'));
  eq(bad, [], 'ids without icm- prefix');
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  eq(dupes, [], 'duplicate ids');
});

test('every CSS selector is scoped under .icm-root or .icm-modal', () => {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const sels = [];
  const re = /([^{}]+)\{/g;
  let m;
  while ((m = re.exec(stripped))) {
    const raw = m[1].trim();
    if (!raw || raw.startsWith('@')) continue;
    for (const s of raw.split(',')) {
      const sel = s.trim();
      if (!sel) continue;
      sels.push(sel);
    }
  }
  ok(sels.length > 120, 'checked ' + sels.length + ' selectors');
  const bad = sels.filter(s => !/^\.icm-(root|modal)\b/.test(s) && !/^\.icm-root\b/.test(s));
  eq(bad.slice(0, 8), [], 'unscoped selectors');
});

test('no unscoped global element selectors in the CSS', () => {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  ok(!/(^|\})\s*(body|html|h1|h2|h3|p|table|button|input|select|a)\s*[,{]/.test(stripped), 'no bare element selectors');
});

test('all ids referenced by app.js exist in the HTML', () => {
  const app = readFileSync(join(DIST, 'app.js'), 'utf8');
  const refs = new Set([...app.matchAll(/\$\('([a-zA-Z0-9_-]+)'\)/g)].map(m => m[1]));
  for (const m of app.matchAll(/getElementById\("([^"]+)"\)/g)) refs.add(m[1]);
  const missing = [...refs].filter(id => html.indexOf('id="' + id + '"') < 0);
  eq(missing, [], 'ids used by app.js but missing from index.html');
});

test('no remote assets are loaded (scripts, stylesheets, icons, images)', () => {
  const scriptSrc = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]);
  eq(scriptSrc.filter(u => /^(https?:)?\/\//.test(u)), [], 'remote script sources');
  ok(scriptSrc.every(u => /\.js$/.test(u)), 'all scripts are local .js files: ' + scriptSrc.join(','));
  const links = [...html.matchAll(/<link[^>]*>/g)].map(m => m[0]);
  const remoteLinks = links.filter(t => /rel="(stylesheet|icon|preload|manifest)"/.test(t) && /href="(https?:)?\/\//.test(t));
  eq(remoteLinks, [], 'remote link hrefs');
  const imgs = [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]);
  eq(imgs.filter(u => !/^data:/.test(u)), [], 'remote images');
  ok(!/src="\/\//.test(html), 'no protocol-relative sources');
});

test('no network APIs are used by the app or worker code', () => {
  for (const f of ['app.js', 'worker.js', 'worker-boot.js', 'solver.js', 'mtt-review.js', 'sample.js', 'icm.js']) {
    const src = readFileSync(join(DIST, f), 'utf8');
    ok(!/\bfetch\s*\(/.test(src), f + ': fetch(');
    ok(!/XMLHttpRequest/.test(src), f + ': XMLHttpRequest');
    ok(!/sendBeacon/.test(src), f + ': sendBeacon');
    ok(!/new WebSocket/.test(src), f + ': WebSocket');
    ok(!/https?:\/\//.test(src.replace(/https:\/\/cryptogambling\.best[^"' ]*/g, '')), f + ': remote URL');
  }
});

test('JSON-LD parses and declares SoftwareApplication, FAQPage and HowTo', () => {
  const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  ok(m, 'JSON-LD block present');
  const data = JSON.parse(m[1]);
  const types = (data['@graph'] || [data]).map(x => x['@type']);
  ok(types.includes('SoftwareApplication'), 'SoftwareApplication');
  ok(types.includes('FAQPage'), 'FAQPage');
  ok(types.includes('HowTo'), 'HowTo');
  const app = (data['@graph'] || [data]).find(x => x['@type'] === 'SoftwareApplication');
  eq(app.license, 'https://opensource.org/licenses/MIT', 'JSON-LD license');
  eq(app.codeRepository, 'https://github.com/Kuldar-K/icm-preflop-solver', 'JSON-LD codeRepository');
  ok(Array.isArray(app.sameAs) && app.sameAs.indexOf('https://github.com/Kuldar-K/icm-preflop-solver') >= 0, 'JSON-LD sameAs');
  eq(app.url, LIVE, 'JSON-LD url');
  ok(app.featureList.length >= 8, 'featureList');
  const faq = (data['@graph'] || [data]).find(x => x['@type'] === 'FAQPage');
  ok(faq.mainEntity.length >= 5, 'at least 5 FAQ entries');
  for (const q of faq.mainEntity) ok(q.name && q.acceptedAnswer.text);
});

test('SEO basics: title, description, canonical, og tags, lang', () => {
  ok(/<html lang="en">/.test(html));
  ok(/<title>[^<]{20,120}<\/title>/.test(html));
  ok(/name="description" content="[^"]{80,}/.test(html));
  ok(/rel="canonical" href="https:\/\/cryptogambling\.best\/tools\/icm-preflop-solver\/"/.test(html));
  ok(/property="og:title"/.test(html) && /name="twitter:card"/.test(html));
  ok(/name="viewport" content="width=device-width, initial-scale=1"/.test(html));
});

test('canonical, Open Graph and Twitter URLs all point at the live tool page', () => {
  eq(meta('rel="canonical"', 'href'), LIVE, 'canonical');
  eq(meta('property="og:url"', 'content'), LIVE, 'og:url');
  eq(meta('property="og:type"', 'content'), 'website');
  eq(meta('property="og:site_name"', 'content'), 'cryptogambling.best');
  ok(meta('property="og:title"', 'content').length > 20, 'og:title');
  ok(meta('property="og:description"', 'content').length > 80, 'og:description');
  eq(meta('name="twitter:card"', 'content'), 'summary');
  ok(meta('name="twitter:title"', 'content').length > 10, 'twitter:title');
  ok(meta('name="twitter:description"', 'content').length > 60, 'twitter:description');
  function meta(attr, field) {
    const re = new RegExp('<(?:meta|link)[^>]*' + attr + '[^>]*' + field + '="([^"]*)"');
    const m = re.exec(html);
    if (!m) throw new Error('missing ' + attr + ' ' + field);
    return m[1];
  }
});

test('header has a "MIT source ↗" link directly left of the privacy badge', () => {
  const right = /<div class="icm-head-right">([\s\S]*?)<\/div>/.exec(html);
  ok(right, 'header right block');
  const block = right[1];
  const mit = /<a[^>]*class="icm-mit-link"[^>]*>MIT source ↗<\/a>/.exec(block);
  ok(mit, 'MIT source link present in header right block');
  const tag = mit[0];
  ok(/href="https:\/\/github\.com\/Kuldar-K\/icm-preflop-solver"/.test(tag), 'href points at the repo');
  ok(/target="_blank"/.test(tag), 'opens in a new tab');
  ok(/rel="noopener noreferrer"/.test(tag), 'rel is noopener noreferrer');
  const mitPos = block.indexOf('icm-mit-link'), badgePos = block.indexOf('id="icm-privacyBadge"');
  ok(mitPos >= 0 && badgePos > mitPos, 'MIT link sits left of the badge');
  ok(block.indexOf('id="icm-themeToggle"') > badgePos, 'theme toggle sits right of the badge');
  ok(/\.icm-root \.icm-mit-link\s*\{/.test(css), 'MIT link style is scoped under .icm-root');
});

test('methodology disclosure covers ICM, Bubble Factor, multiway and FGS caveats', () => {
  ok(/Malmuth-Harville/.test(html));
  ok(/Bubble Factor/.test(html));
  ok(/Future game simulation \(FGS\) is not modelled/.test(html));
  ok(/multiway/i.test(html) && /approximation/i.test(html));
  ok(/not a postflop or multi-street GTO solver/i.test(html));
  ok(/How to export MTT hand histories/.test(html));
});

test('worker imports only local scripts', () => {
  const w = readFileSync(join(DIST, 'worker.js'), 'utf8');
  const m = /importScripts\(([^)]+)\)/.exec(w);
  ok(m, 'importScripts present');
  const files = m[1].split(',').map(s => s.trim().replace(/['"]/g, ''));
  ok(files.length >= 5);
  for (const f of files) {
    ok(!/^https?:|^\/\//.test(f), 'local import: ' + f);
    ok(statSync(join(DIST, f)).isFile(), 'exists: ' + f);
  }
});

test('dist contains only zero-dependency static files', () => {
  const files = readdirSync(DIST).sort();
  const allowed = ['.html', '.css', '.js', '.svg', '.ico', '.png', '.txt', '.webmanifest'];
  for (const f of files) {
    const st = statSync(join(DIST, f));
    ok(st.isFile(), 'flat dist: ' + f);
    ok(allowed.some(a => f.endsWith(a)), 'unexpected file type: ' + f);
  }
  ok(files.includes('index.html') && files.includes('styles.css') && files.includes('app.js') && files.includes('worker.js'));
  const total = files.reduce((n, f) => n + statSync(join(DIST, f)).size, 0);
  ok(total < 400 * 1024, 'dist payload under 400 KB: ' + total);
});

test('publish files are present and clean (LICENSE, package.json, ignore rules, docs screenshot)', () => {
  const root = join(DIST, '..');
  const lic = readFileSync(join(root, 'LICENSE'), 'utf8');
  ok(/^MIT License/.test(lic), 'MIT LICENSE');
  ok(/Copyright \(c\) 2026 Kuldar-K/.test(lic), 'LICENSE copyright line');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  eq(pkg.name, 'icm-preflop-solver');
  eq(pkg.license, 'MIT');
  eq(pkg.homepage, LIVE);
  ok(pkg.scripts.test && pkg.scripts.test.indexOf('test/run-all.mjs') > 0, 'npm test script');
  ok(pkg.scripts.equities && pkg.scripts.equities.indexOf('gen-equities.mjs') > 0, 'equities rebuild script');
  const gi = readFileSync(join(root, '.gitignore'), 'utf8');
  ok(/node_modules\//.test(gi) && /qa\//.test(gi), '.gitignore covers node_modules and qa/');
  const ga = readFileSync(join(root, '.gitattributes'), 'utf8');
  ok(/\* text=auto eol=lf/.test(ga), '.gitattributes forces LF');
  ok(/\*\.png binary/.test(ga), '.gitattributes marks PNG binary');
  const shot = join(root, 'docs', 'screenshot.png');
  const buf = readFileSync(shot);
  ok(buf.length > 50000, 'docs/screenshot.png is a real capture (' + buf.length + ' bytes)');
  ok(buf[0] === 0x89 && buf[1] === 0x50, 'docs/screenshot.png is a PNG');
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  ok(readme.indexOf(LIVE) >= 0, 'README links the live tool');
  ok(readme.indexOf('docs/screenshot.png') >= 0, 'README embeds the screenshot');
  ok(readme.indexOf('https://github.com/Kuldar-K/poker-hand-history-analyzer') >= 0, 'README cross-links the companion analyzer');
  ok(/10-second|DevTools/.test(readme), 'README documents the DevTools 0-bytes check');
});

summary('html');
