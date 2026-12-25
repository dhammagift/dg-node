// Multi as "Compare": what a text opens with for a new visitor and for one with their own settings; phone/desktop, ru/en.
const { chromium } = require(process.env.DG_PLAYWRIGHT || '/usr/lib/node_modules/@playwright/cli/node_modules/playwright-core');
const HOST = process.argv[2] || 'https://test.dhamma.gift';
const cases = [];
for (const dev of ['desktop', 'phone']) for (const lang of ['ru', 'en']) {
  cases.push({ dev, lang, name: 'new visitor, multi', url: '/mn26?mode=multi', ls: {}, want: { cols: true, eds: 6, diff: true, trn: true } });
  cases.push({ dev, lang, name: 'new visitor, single', url: '/mn26?mode=single', ls: {}, want: { eds: 1, diff: false, trn: true } });
}
cases.push({ dev: 'desktop', lang: 'ru', name: 'own multi editions ms+pts', url: '/mn26?mode=multi', ls: { dgEditionsMulti: '["ms","pts"]' }, want: { eds: 2 } });
cases.push({ dev: 'desktop', lang: 'ru', name: 'diff switched off before', url: '/mn26?mode=multi', ls: { dgEditionsDiff: 'off' }, want: { diff: false, eds: 6 } });
cases.push({ dev: 'desktop', lang: 'ru', name: 'own multi lines view', url: '/mn26?mode=multi', ls: { viewModeMulti: 'alternate' }, want: { cols: false, eds: 6 } });
cases.push({ dev: 'desktop', lang: 'en', name: 'link with ?editions=ms,bjt', url: '/mn26?mode=multi&editions=ms,bjt', ls: {}, want: { eds: 2, diff: true } });
async function run(browser, c) {
  const mob = c.dev === 'phone';
  const p = await (await browser.newContext({ viewport: mob ? { width: 412, height: 860 } : { width: 1280, height: 900 }, isMobile: mob, hasTouch: mob })).newPage();
  await p.goto(HOST + '/', { waitUntil: 'load' });
  await p.evaluate(([ls, lang]) => { localStorage.clear(); localStorage.setItem('dhammaLanguage', lang); localStorage.setItem('siteLanguage', lang); for (const k in ls) localStorage.setItem(k, ls[k]); }, [c.ls, c.lang]);
  await p.goto(HOST + c.url + '&lang=' + c.lang, { waitUntil: 'load' }); await p.waitForTimeout(3000);
  const got = await p.evaluate(() => { const s = document.getElementById('sutta');
    const eds = new Set([...document.querySelectorAll('#sutta .dg-ed-line[data-ed]')].map(e => e.dataset.ed));
    return { cols: s.classList.contains('column-view'), eds: eds.size || 1, edList: [...eds].join(','), diff: s.classList.contains('dg-diff-on'),
      trn: !!document.querySelector('#sutta .right-column .quote[lang]:not([lang=pi]), #sutta [class*="-lang"]:not(.pli-lang):not(.dg-ed-line)'), mode: window.READER_MODE && window.READER_MODE.modeKey }; });
  await p.evaluate(() => document.querySelector('.dg-menu-btn')?.click()); await p.waitForTimeout(500);
  const row = await p.evaluate(() => { const r = [...document.querySelectorAll('#dg-drawer .dg-mode-row')].find(x => /Сравнить|Compare/.test(x.textContent)); return r ? r.textContent.replace(/\s+/g, ' ').trim() : 'no Compare row'; });
  await p.context().close();
  const bad = Object.keys(c.want).filter(k => k === "eds" && c.want.eds > 1 ? got.eds < c.want.eds : got[k] !== c.want[k]);   // editions are added with time
  return { ...c, ok: !bad.length && row !== 'no Compare row', info: `cols=${got.cols} eds=${got.eds}(${got.edList}) diff=${got.diff} trn=${got.trn} mode=${got.mode} | menu: ${row}` + (bad.length ? ' BAD ' + bad.join(',') : '') };
}
(async () => {
  const browser = await chromium.launch(); const out = []; let i = 0;
  await Promise.all(Array.from({ length: 2 }, async () => { while (i < cases.length) { const c = cases[i++]; out.push(await run(browser, c).catch(e => ({ ...c, ok: false, info: e.message.slice(0, 90) }))); } }));
  await browser.close();
  for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.dev.padEnd(7)} ${r.lang} ${r.name.padEnd(28)} ${r.info}`);
  console.log(`\n${out.filter(r => r.ok).length}/${out.length} pass`);
  process.exitCode = out.some(r => !r.ok) ? 1 : 0;
})();
