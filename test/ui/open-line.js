// Opening a text at a line, as a matrix: device x entry (cold load / from the results, SPA) x mode x view x variants x
// editions. Every animation frame for 4 s the line's distance from its place is recorded; a case passes when, from the
// first frame the line is on screen, it never moves more than 30 px from where it ends, ends within 30 px of its place,
// and is the Active Word.
const { chromium } = require(process.env.DG_PLAYWRIGHT || '/usr/lib/node_modules/@playwright/cli/node_modules/playwright-core');
const HOST = process.argv[2] || 'https://test.dhamma.gift';
const TEXTS = [['mn13', '14.3'], ['dn22', '18.20']];
const cases = [];
for (const dev of ['phone', 'desktop']) for (const entry of ['cold', 'spa']) for (const mode of ['single', 'multi', 'memorize', 'devanagari'])
  for (const view of ['lines', 'columns']) for (const variants of ['0', '1']) for (const eds of ['ms', 'ms,bjt,pts']) {
    if (entry === 'spa' && (view === 'columns' || variants === '1')) continue;   // the SPA path: modes x editions
    cases.push({ dev, entry, mode, view, variants, eds, text: TEXTS[cases.length % 2] });
  }
async function run(browser, c) {
  const mobile = c.dev === 'phone';
  const ctx = await browser.newContext({ viewport: mobile ? { width: 412, height: 900 } : { width: 1280, height: 900 }, isMobile: mobile, hasTouch: mobile });
  const p = await ctx.newPage();
  const [slug, seg] = c.text;
  const q = `?mode=${c.mode}&view=${c.view}&variants=${c.variants}&editions=${c.eds}`;
  await p.addInitScript(seg => {
    window.__rec = []; const t0 = performance.now();
    const mc = new MessageChannel(); let pend = false; mc.port1.onmessage = () => { pend = false; const el = window.dgLinePlace && document.getElementById(seg); if (el) { const t = window.dgFoundPart(el); const r = t.getBoundingClientRect(); window.__rec.push([performance.now() - t0, r.top - window.dgLinePlace(t), r.bottom > 0 && r.top < innerHeight]); } }; (function f() { if (!pend) { pend = true; mc.port2.postMessage(0); } if (performance.now() - t0 < 8000) requestAnimationFrame(f); })();
  }, seg);
  if (c.entry === 'cold') await p.goto(`${HOST}/${slug}:${seg}${q}`, { waitUntil: 'commit' });
  else {
    await p.goto(`${HOST}/kacchapa`, { waitUntil: 'load' }); await p.waitForTimeout(1200);
    await p.evaluate(([u, seg]) => { window.__rec = []; const t0 = performance.now(); const mc = new MessageChannel(); let pend = false; mc.port1.onmessage = () => { pend = false; const el = window.dgLinePlace && document.getElementById(seg); if (el && document.body.classList.contains('dg-state-reader')) { const t = window.dgFoundPart(el); const r = t.getBoundingClientRect(); window.__rec.push([performance.now() - t0, r.top - window.dgLinePlace(t), r.bottom > 0 && r.top < innerHeight]); } }; (function f() { if (!pend) { pend = true; mc.port2.postMessage(0); } if (performance.now() - t0 < 8000) requestAnimationFrame(f); })(); window.dgNavigateInternal(u); }, [`/${slug}:${seg}${q}`, seg]);
  }
  await p.waitForTimeout(8100);
  const rec = await p.evaluate(() => window.__rec);
  const active = await p.evaluate(() => { const a = document.querySelector('.active-word'); const r = a && (a.closest('[id]') || a); return r ? r.id : 'none'; });
  await ctx.close();
  const seen = rec.filter(r => r[2]);
  if (!seen.length) return { ...c, ok: false, why: 'line never on screen' };
  const end = seen[seen.length - 1][1];
  const maxDev = Math.max(...seen.map(r => Math.abs(r[1] - end)));
  const first = Math.round(seen[0][0]);
  const ok = maxDev <= 30 && Math.abs(end) <= 30 && active === seg;
  return { ...c, ok, first, end: Math.round(end), maxDev: Math.round(maxDev), active };
}
(async () => {
  const browser = await chromium.launch();
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: 2 }, async () => { while (i < cases.length) { const c = cases[i++]; out.push(await run(browser, c).catch(e => ({ ...c, ok: false, why: e.message.slice(0, 60) }))); } }));
  await browser.close();
  out.sort((a, b) => (a.ok - b.ok));
  for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.dev.padEnd(7)} ${r.entry.padEnd(4)} ${r.mode.padEnd(10)} ${r.view.padEnd(7)} var=${r.variants} eds=${r.eds.padEnd(10)} ${r.text.join(':').padEnd(10)} ${r.why || `seen ${r.first}ms end ${r.end}px maxMove ${r.maxDev}px active=${r.active}`}`);
  console.log(`\n${out.filter(r => r.ok).length}/${out.length} pass`);
  process.exitCode = out.some(r => !r.ok) ? 1 : 0;
})();
