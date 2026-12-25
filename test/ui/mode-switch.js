// Mode switch from the burger keeps the Active Word line: device x view x variants x editions, from single through
// memorize, devanagari, multi and back to single. Pass: every switch ends with the same line active within 30 px of
// where it was with the menu open, and the painted frames after the click never put it more than 60 px off.
const { chromium } = require(process.env.DG_PLAYWRIGHT || '/usr/lib/node_modules/@playwright/cli/node_modules/playwright-core');
const HOST = process.argv[2] || 'https://test.dhamma.gift';
const MODES = [['memorize', /For Memorization|Для запоминания/], ['devanagari', /"Devanagari"|"Деванагари"/], ['multi', /Compare|Сравнить/], ['single', /Reading|Читать/]];
const cases = [];
for (const dev of ['phone', 'desktop']) for (const view of ['lines', 'columns']) for (const variants of ['0', '1']) for (const eds of ['ms', 'ms,bjt,pts']) cases.push({ dev, view, variants, eds });
async function run(browser, c) {
  const mobile = c.dev === 'phone';
  const p = await (await browser.newContext({ viewport: mobile ? { width: 412, height: 900 } : { width: 1280, height: 900 }, isMobile: mobile, hasTouch: mobile })).newPage();
  const seg = '18.1';
  const top = () => p.evaluate(s => Math.round(document.getElementById(s).getBoundingClientRect().top), seg);
  const active = () => p.evaluate(() => { const a = document.querySelector('.active-word'); const r = a && (a.closest('[id]') || a); return r ? r.id : 'none'; });
  await p.goto(`${HOST}/mn13?mode=single&view=${c.view}&variants=${c.variants}&editions=${c.eds}`, { waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
  // scrollIntoView lands short in a long text (paragraphs off screen have estimated heights): repeat until it holds
  for (let k = 0; k < 15; k++) { const t = await p.evaluate(s => { const el = document.getElementById(s); el.scrollIntoView({ block: 'center' }); return el.getBoundingClientRect().top; }, seg); await p.waitForTimeout(250); const t2 = await top(); if (Math.abs(t2 - t) < 2 && t2 > 100 && t2 < 800) break; }
  // the same call a tap on the line makes (settings.js click handler), without the dictionary a tap on Pali opens
  await p.evaluate(s => { const row = document.getElementById(s); const t = [...row.querySelectorAll('[class*="-lang"]')].find(e => e.offsetParent) || row; window.activateSegmentForTTS(t); }, seg);
  await p.waitForTimeout(300);
  if ((await active()) !== seg) return { ...c, ok: false, res: ['could not set Active Word'] };
  const res = [];
  for (const [mode, label] of MODES) {
    // a real click event on the burger (it bubbles to the page's own click handlers like a tap), header shown or not
    const opened = await p.evaluate(() => { const b = document.querySelector('.dg-menu-btn'); if (!b) return false; b.click(); return true; });
    if (!opened) { res.push(mode + ':no-burger'); break; }
    await p.waitForTimeout(600);
    const before = await top();
    await p.evaluate(s => { window.__mv = []; const mc = new MessageChannel(); mc.port1.onmessage = () => { const el = document.getElementById(s); if (el) window.__mv.push(Math.round(el.getBoundingClientRect().top)); }; const t0 = performance.now(); (function f() { mc.port2.postMessage(0); if (performance.now() - t0 < 2500) requestAnimationFrame(f); })(); }, seg);
    await p.locator('#dg-drawer .dg-mode-row', { hasText: label }).first().click(); await p.waitForTimeout(2600);
    const after = await top(), act = await active();
    const mv = await p.evaluate(() => window.__mv); const worst = Math.max(0, ...mv.map(v => Math.abs(v - before)));
    res.push(`${mode}:${act === seg && Math.abs(after - before) <= 30 && worst <= 60 ? 'ok' : `BAD(act=${act} ${before}->${after} worst ${worst})`}`);
  }
  await p.context().close();
  return { ...c, ok: res.every(r => r.endsWith(':ok')), res };
}
(async () => {
  const browser = await chromium.launch(); const out = []; let i = 0;
  await Promise.all(Array.from({ length: 2 }, async () => { while (i < cases.length) { const c = cases[i++]; out.push(await run(browser, c).catch(e => ({ ...c, ok: false, res: [e.message.slice(0, 80)] }))); } }));
  await browser.close();
  for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.dev.padEnd(7)} ${r.view.padEnd(7)} var=${r.variants} eds=${r.eds.padEnd(10)} ${r.res.join(' ')}`);
  console.log(`\n${out.filter(r => r.ok).length}/${out.length} pass`);
  process.exitCode = out.some(r => !r.ok) ? 1 : 0;
})();
