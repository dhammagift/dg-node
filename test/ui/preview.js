// Quote preview (popup iframe on the results): for several quotes, desktop and phone, lines and columns, the clicked line's
// distance from the frame's centre in every painted frame for 2.5 s. Pass: never more than 30 px from where it ends.
const { chromium } = require(process.env.DG_PLAYWRIGHT || '/usr/lib/node_modules/@playwright/cli/node_modules/playwright-core');
const HOST = process.argv[2] || 'https://test.dhamma.gift';
(async () => {
    const browser = await chromium.launch(); const out = [];
    for (const [dev, view] of [['desktop', 'lines'], ['desktop', 'columns'], ['phone', 'lines'], ['phone', 'columns']]) {
        const mobile = dev === 'phone';
        const p = await (await browser.newContext({ viewport: mobile ? { width: 412, height: 900 } : { width: 1280, height: 900 }, isMobile: mobile, hasTouch: mobile })).newPage();
        const errs = []; p.on('pageerror', e => errs.push(e.message));
        await p.goto(HOST + '/', { waitUntil: 'load' }); await p.evaluate(v => localStorage.setItem('viewMode', v === 'columns' ? 'columns' : 'alternate'), view);
        await p.goto(HOST + '/kacchapa', { waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
        await p.evaluate(() => document.getElementById('btn-show-all-children')?.click()); await p.waitForTimeout(800);
        const n = await p.evaluate(() => document.querySelectorAll('#pali a.fdgLink.quoteLink-start').length);
        for (const k of [0, 3, 8].filter(k => k < n)) {
            const href = await p.evaluate(k => { const a = document.querySelectorAll('#pali a.fdgLink.quoteLink-start')[k]; a.click(); return a.getAttribute('href'); }, k);
            const id = decodeURIComponent(href.split('?')[0].split(':').slice(1).join(':'));
            let rec = [];
            for (let i = 0; i < 30; i++) {
                const f = p.frames().find(f => f !== p.mainFrame() && f.url().includes(href.split('?')[0]));
                if (f) { try { await f.evaluate(([id, key]) => { if (window.__key === key) return; window.__key = key; window.__mv = []; const mc = new MessageChannel(); mc.port1.onmessage = () => { const el = window.dgFindLine && window.dgFindLine(id)(); if (el) { const r = el.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight) window.__mv.push(Math.round(r.top - window.dgLinePlace(el))); } }; const t0 = performance.now(); (function g() { if (window.__key !== key) return; mc.port2.postMessage(0); if (performance.now() - t0 < 2500) requestAnimationFrame(g); })(); }, [id, href + k]); } catch (e) {} }
                await p.waitForTimeout(100);
            }
            const f = p.frames().find(f => f !== p.mainFrame() && f.url().includes(href.split('?')[0]));
            rec = f ? await f.evaluate(() => window.__mv || []).catch(() => []) : [];
            const end = rec.length ? rec[rec.length - 1] : null, worst = rec.length ? Math.max(...rec.map(v => Math.abs(v - end))) : null;
            const ok = rec.length > 0 && worst <= 30 && Math.abs(end) <= 60;
            out.push(`${ok ? 'PASS' : 'FAIL'} ${dev.padEnd(7)} ${view.padEnd(7)} ${href.split('?')[0].padEnd(16)} frames ${rec.length} end ${end}px worst move ${worst}px`);
            await p.keyboard.press('Escape'); await p.waitForTimeout(700);
        }
        if (errs.length) out.push('   page errors: ' + errs.slice(0, 3).join(' | '));
        await p.context().close();
    }
    await browser.close(); console.log(out.join('\n')); console.log(`\n${out.filter(l => l.startsWith('PASS')).length}/${out.filter(l => /^(PASS|FAIL)/.test(l)).length} pass`);
    process.exitCode = out.some(l => !l.startsWith('PASS')) ? 1 : 0;
})();
