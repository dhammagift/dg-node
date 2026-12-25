// Find on page "next" through every match: the active match must be on screen after each press. Reader: device x view x
// editions x mode; plus the results page.
const { chromium } = require(process.env.DG_PLAYWRIGHT || '/usr/lib/node_modules/@playwright/cli/node_modules/playwright-core');
const HOST = process.argv[2] || 'https://test.dhamma.gift';
const cases = [];
for (const dev of ['phone', 'desktop']) for (const view of ['lines', 'columns']) for (const eds of ['ms', 'ms,bjt,pts']) for (const mode of ['single', 'memorize'])
  cases.push({ dev, url: `/mn13?mode=${mode}&view=${view}&editions=${eds}`, q: 'dukkh' });
for (const dev of ['phone', 'desktop']) cases.push({ dev, url: '/dn22?mode=single', q: 'vedan' }, { dev, url: '/kacchapa', q: 'kacchap' });
async function run(browser, c) {
  const mob = c.dev === 'phone';
  const p = await (await browser.newContext({ viewport: mob ? { width: 412, height: 860 } : { width: 1280, height: 900 }, isMobile: mob, hasTouch: mob })).newPage();
  await p.goto(HOST + c.url, { waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
  await p.evaluate(() => window.DgPageFindUI.open()); await p.waitForTimeout(500);
  await p.keyboard.type(c.q, { delay: 30 }); await p.waitForTimeout(1200);
  const st = () => p.evaluate(() => { const h = CSS.highlights.get('dg-find-active'); if (!h) return 'none'; const r = [...h][0].getBoundingClientRect(); return r.width ? (r.top >= 0 && r.bottom <= innerHeight ? 'on' : 'off:' + Math.round(r.top)) : 'zero'; });
  const total = await p.evaluate(() => { const t = document.body.innerText.match(/\b1\/(\d+)\b/); return t ? +t[1] : 0; });
  let bad = [], n = Math.min(total || 30, 40);
  for (let i = 1; i < n; i++) { await p.keyboard.press('Enter'); await p.waitForTimeout(300); const s = await st(); if (s !== 'on') bad.push(`#${i + 1}:${s}`); }
  await p.context().close();
  return { ...c, ok: bad.length === 0, info: `${n} matches checked` + (bad.length ? ' BAD ' + bad.slice(0, 6).join(' ') : '') };
}
(async () => {
  const browser = await chromium.launch(); const out = []; let i = 0;
  await Promise.all(Array.from({ length: 2 }, async () => { while (i < cases.length) { const c = cases[i++]; out.push(await run(browser, c).catch(e => ({ ...c, ok: false, info: e.message.slice(0, 80) }))); } }));
  await browser.close();
  for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.dev.padEnd(7)} ${r.url.padEnd(44)} ${r.info}`);
  console.log(`\n${out.filter(r => r.ok).length}/${out.length} pass`);
  process.exitCode = out.some(r => !r.ok) ? 1 : 0;
})();
