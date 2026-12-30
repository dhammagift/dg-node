#!/usr/bin/env node
// Critical CSS: the rules a page state really uses on its first screens, inlined in <head> as
// <style id="dg-critical"> so the page paints without waiting for the full stylesheets, which then load
// without blocking (preload + onload). One file per state, committed: configs/critical/<state>.css.
//
//   node scripts/critical-css.js --state reader [--base https://test.dhamma.gift] [/mn10 /dn22 ...]
//   npm run critical -- --state reader
//
// How: a real browser (Playwright's Chromium) opens each URL at phone and desktop width, light and dark,
// with CDP CSS rule-usage tracking on from the first byte (so the cold-load busy/skeleton rules count too),
// and records every style rule that matched. Those rules are cut out of the stylesheets the page actually
// got (the served bundle, not the sources), each with its @media/@supports wrappers, in cascade order;
// all @font-face and @keyframes go along (they cost nothing until used). Relative url()s are made absolute.
//
// The first line names every stylesheet URL the page loaded, ?v= hash included. An edited stylesheet changes its
// ?v=, the list no longer matches, and the server takes the same rules from the new text by itself, with every
// rule added since (core/critical-css.js, by the file's second line). A new cut only makes the file smaller again.
const fs = require('fs');
const path = require('path');
const { cutCss, rulesLine } = require('../core/critical-css.js');

const PW = '/usr/lib/node_modules/@playwright/cli/node_modules/playwright-core';
const CHROME = process.env.CHROME_PATH || '/root/.cache/ms-playwright/chromium-1247/chrome-linux-arm64/chrome';
const DEFAULT_URLS = {
    reader: ['/mn10', '/mn10?lang=ru', '/dn22', '/dhp1-20', '/snp1.8', '/an1.1-10', '/pli-tv-bu-vb-pj1?lang=ru', '/ds1.1'],
    home: ['/', '/?lang=ru'],
    // the full stylesheet comes only after the table (dg-fastify.js lateStyles): the cut must have the paging, the Words
    // report and an empty answer too
    results: ['/kacchapa', '/kacchapa?lang=ru', '/?q=dukkha', '/kacchapa?report=words', '/?q=zzzqqq'],
    toc: ['/toc', '/toc/mn', '/toc/mn?lang=ru'],
};
const VIEWS = [
    { width: 390, height: 844, isMobile: true, hasTouch: true, colorScheme: 'light' },
    { width: 390, height: 844, isMobile: true, hasTouch: true, colorScheme: 'dark' },
    { width: 1280, height: 900, isMobile: false, hasTouch: false, colorScheme: 'light' },
    { width: 1280, height: 900, isMobile: false, hasTouch: false, colorScheme: 'dark' },
];

function args() {
    const a = process.argv.slice(2), o = { urls: [] };
    for (let i = 0; i < a.length; i++) {
        if (a[i] === '--state') o.state = a[++i];
        else if (a[i] === '--base') o.base = a[++i];
        else o.urls.push(a[i]);
    }
    if (!o.state || !DEFAULT_URLS[o.state] && !o.urls.length) throw new Error('usage: critical-css.js --state reader|home|results|toc [--base URL] [paths...]');
    o.base = (o.base || 'https://test.dhamma.gift').replace(/\/+$/, '');
    if (!o.urls.length) o.urls = DEFAULT_URLS[o.state];
    return o;
}

async function main() {
    const o = args();
    const { chromium } = require(PW);
    const browser = await chromium.launch({ executablePath: CHROME });
    const sheets = new Map(); // key -> { url, text, used: Set<startOffset>, order }
    let order = 0;
    const linked = new Set(); // stylesheet URLs the pages linked, ?v= included
    for (const url of o.urls) {
        for (const view of VIEWS) {
            const ctx = await browser.newContext({ viewport: { width: view.width, height: view.height }, isMobile: view.isMobile, hasTouch: view.hasTouch, colorScheme: view.colorScheme, deviceScaleFactor: 1 });
            const page = await ctx.newPage();
            const cdp = await ctx.newCDPSession(page);
            const headers = new Map();
            cdp.on('CSS.styleSheetAdded', e => headers.set(e.header.styleSheetId, e.header));
            await cdp.send('DOM.enable');
            await cdp.send('CSS.enable');
            await cdp.send('CSS.startRuleUsageTracking');
            // a page that already carries a cut loads the full stylesheets late: the loading screen's rules would be over before
            // they could count. It is measured with the plain blocking links it keeps in <noscript>
            await page.route(u => u.pathname + u.search === url, async route => {
                if (!route.request().isNavigationRequest()) return route.continue();
                const res = await route.fetch();
                await route.fulfill({ response: res, body: (await res.text()).replace(/<style data-dg-critical>[\s\S]*?<\/style>\n?/, '')
                    .replace(/<link [^>]*><noscript>(<link rel="stylesheet"[^>]*>)<\/noscript>/g, '$1') });
            });
            const resp = await page.goto(o.base + url, { waitUntil: 'load', timeout: 120000 }); // rule tracking slows a long text's load past the default 30 s
            // the sources are the stylesheets the served <head> links with rel="stylesheet" (?v= included; a cut page keeps
            // them in <noscript>), the same rule as withCritical in dg-fastify.js. A preload alone is not one: the results
            // page preloads datatables.min.css, and a cut naming it was refused by the server as stale:
            // what scripts add later (jquery-ui, datatables, the reader's CSS prefetched on home) loads then as now,
            // and a header listing them never matched the head the server compares it with (f3-ultra)
            // the served HTML fetched again: a page that changes its own address after load (a range, a redirect in
            // the reader) leaves no body on the navigation response
            const html = await resp.text().catch(() => page.context().request.get(o.base + url).then(r => r.text()));
            const headLinked = new Set([...html.slice(0, html.indexOf('</head>')).matchAll(/<link\b[^>]*>/g)]
                .map(m => m[0]).filter(t => /rel="stylesheet"/.test(t))
                .map(t => (/href="([^"]+)"/.exec(t) || [])[1]).filter(Boolean)
                .map(h => { const u = new URL(h, o.base); return u.pathname + u.search; }));
            // the reader keeps or swaps its text, then the page settles
            await page.waitForFunction(() => !document.querySelector('#sutta[data-ssr="1"]'), null, { timeout: 30000 }).catch(() => {});
            await page.waitForTimeout(2500);
            // the ✓ column opens by itself for a reader who has marked texts
            if (o.state === 'results') { await page.evaluate(() => { const b = document.getElementById('btn-read-marks'); if (b) b.click(); }); await page.waitForTimeout(500); }
            const { ruleUsage } = await cdp.send('CSS.stopRuleUsageTracking');
            const docOrder = await page.evaluate(() => [...document.styleSheets].map(s => s.href || (s.ownerNode && s.ownerNode.hasAttribute('data-dg-critical') ? 'critical' : 'inline')));
            for (const href of headLinked) linked.add(href);
            for (const [id, h] of headers) {
                if (h.origin !== 'regular') continue;
                const { text } = await cdp.send('CSS.getStyleSheetText', { styleSheetId: id }).catch(() => ({ text: '' }));
                if (!text || text.startsWith('/* dg-critical')) continue;
                if (h.isInline || !/^https?:/.test(h.sourceURL || "") || !headLinked.has(new URL(h.sourceURL).pathname + new URL(h.sourceURL).search)) continue; // not from the served head
                const key = (h.isInline ? 'inline:' : '') + (h.sourceURL || '') + ':' + text.length;
                if (!sheets.has(key)) sheets.set(key, { url: h.sourceURL, inline: h.isInline, text, used: new Set(), order: order++, pos: docOrder.indexOf(h.sourceURL) });
                const s = sheets.get(key);
                for (const u of ruleUsage) if (u.styleSheetId === id && u.used) s.used.add(u.startOffset);
            }
            await ctx.close();
            process.stdout.write('.');
        }
    }
    await browser.close();

    // cascade order: linked sheets in document order, inline ones where they first appeared
    const list = [...sheets.values()].filter(s => s.used.size).sort((a, b) => (a.pos < 0 ? 1e6 + a.order : a.pos) - (b.pos < 0 ? 1e6 + b.order : b.pos) || a.order - b.order);
    const cutSheets = list.map(s => ({ text: s.text, used: s.used, url: s.url || o.base + '/', label: `${s.inline ? 'inline <style> of ' : ''}${(s.url || '').replace(o.base, '')}` }));
    const out = cutCss(cutSheets, (node, s) => [...s.used].some(off => off >= node.start && off < node.end));
    const header = `/* dg-critical ${o.state} sources: ${JSON.stringify([...linked].sort())} */\n`;
    const file = path.join(__dirname, '..', 'configs', 'critical', o.state + '.css');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, header + rulesLine(list.map(s => s.text)) + out);
    const total = list.reduce((n, s) => n + s.text.length, 0);
    console.log(`\n${path.relative(process.cwd(), file)}: ${out.length} bytes of ${total} (${list.length} stylesheets, ${linked.size} linked)`);
}

main().catch(e => { console.error(e.message); process.exit(1); });
