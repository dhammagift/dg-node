#!/usr/bin/env node
// An ordinary day of reading, phone and desktop: the buttons are pressed as a reader presses them, the page is looked at
// after each. Every check here is something that was broken once or that a reader does every day (owner 2026-11-09: the
// bugs are to be found by the checks, not by him).
//
//   node test/ui/day.js [https://test.dhamma.gift] [--only find,windows] [--dev phone]
const ENGINE = process.env.DG_ENGINE || 'chromium';   // webkit: by hand only, Playwright's one misses some presses in the menu and in the text
const engine = require(process.env.DG_PLAYWRIGHT || '/usr/lib/node_modules/@playwright/cli/node_modules/playwright-core')[ENGINE];
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const BASE = (/^https?:/.test(process.argv[2] || '') ? process.argv[2] : 'https://test.dhamma.gift').replace(/\/$/, '');
const ONLY = arg('only', '').split(',').filter(Boolean);
const DEVICES = { phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, desktop: { viewport: { width: 1280, height: 860 } } };

// ---- what a reader does ----
function hands(p, phone) {
    const h = {
        phone, p, errs: [],
        ok(cond, msg) { if (!cond) h.errs.push(msg); return cond; },
        w: ms => p.waitForTimeout(ms),
        ev: (f, a) => p.evaluate(f, a),
        async press(sel, ms = 500) {
            const l = (typeof sel === 'string' ? p.locator(sel) : sel).locator('visible=true').first();
            await (phone ? l.tap({ timeout: 6000 }) : l.click({ timeout: 6000 }));
            await h.w(ms);
        },
        at: async (x, y, ms = 500) => { await (phone && ENGINE !== 'webkit' ? p.touchscreen.tap(x, y) : p.mouse.click(x, y)); await h.w(ms); },
        // the header comes back when the page is scrolled up
        async header() {   // back when the page is scrolled up; seen twice, a text being put at its line hides it a moment later
            for (let i = 0, seen = 0; i < 12 && seen < 2; i++) {
                if (await h.ev(() => document.body.classList.contains('dg-header-hidden'))) { seen = 0; await p.mouse.move(195, 400); await p.mouse.wheel(0, -120).catch(() => h.ev(() => scrollBy({ top: -120, behavior: 'instant' }))); }   // mobile WebKit has no wheel else seen++;
                await h.w(350);
            }
        },
        async menu(re, ms = 1800) { await h.header(); await h.press('.dg-menu-btn'); await h.press(p.locator('#dg-drawer').getByText(re), ms); },
        async text(path) { await p.goto(BASE + path, { waitUntil: 'domcontentloaded' }); await h.drawn(); },
        drawn: async () => { await p.waitForFunction(() => window.dgReaderSlug && document.querySelector('#sutta article .quote') && !document.querySelector('#sutta[data-ssr="1"]'), null, { timeout: 25000 }); await h.w(700); },
        async results(path) { await p.goto(BASE + path, { waitUntil: 'domcontentloaded' }); await h.listed(); },
        listed: async () => { await p.waitForFunction(() => document.body.classList.contains('dg-state-results') && document.querySelector('#pali tbody a.mainLink'), null, { timeout: 30000 }); await h.w(1500); },
        // inside the page, as a link on it does: the page before stays in the history
        async go(path) { await h.ev(u => window.dgNavigateInternal(u), path); },
        word: async t => {   // a word of the text: brought under the header, and tapped where it stands once the page has settled
            const find = move => h.ev(([t, move]) => {
                const tw = document.createTreeWalker(document.querySelector('#sutta'), 4);
                for (let n; (n = tw.nextNode());) {
                    const i = n.data.indexOf(t);
                    if (i < 0 || !n.parentElement.checkVisibility()) continue;
                    const r = document.createRange(); r.setStart(n, i + 1); r.setEnd(n, i + 3);
                    if (move) scrollBy({ top: r.getBoundingClientRect().top - 230, behavior: 'instant' });
                    const b = r.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2];
                }
            }, [t, move]);
            if (!await find(true)) throw new Error('no word on the page: ' + t);
            await h.w(700); const b = await find(false);
            await h.at(b[0], b[1], 300);
        },
        shown: sel => h.ev(s => [...document.querySelectorAll(s)].some(e => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return c.visibility !== 'hidden' && c.display !== 'none' && r.width > 20 && r.height > 10 && r.top < innerHeight && r.bottom > 0; }), sel),
        // the line under the reader's eye: [id, distance from the top]
        eye: () => h.ev(() => { const e = [...document.querySelectorAll('#sutta article span[id]')].find(e => { const r = e.getBoundingClientRect(); return r.height && r.top > 250; }); return e && [e.id, Math.round(e.getBoundingClientRect().top)]; }),
        path: () => decodeURIComponent(p.url().replace(BASE, '')),
        back: async (ms = 1500) => { await p.goBack({ timeout: 8000 }).catch(() => {}); await h.w(ms); },
        find: async q => { await h.menu(/^(Найти на странице|Find on page)/, 700); if (q) await h.type(q); },
        type: async q => { await p.keyboard.press('Control+A'); await p.keyboard.type(q, { delay: 40 }); await h.w(900); },
        count: () => h.ev(() => document.querySelector('.dg-find-count').textContent),
        hit: () => h.ev(() => { const g = window.CSS && CSS.highlights && CSS.highlights.get('dg-find-active'); const r = g && [...g][0]; if (!r) return null; const b = r.getBoundingClientRect(); return { text: r.toString(), top: Math.round(b.top), on: b.height > 0 && b.top > 0 && b.bottom < innerHeight }; })
    };
    return h;
}

// ---- windows: how each opens, and what shows that it is open ----
const VISIBLE = { drawer: '#dg-drawer.show', find: '.dg-find-panel', quick: '#dg-quick', contents: '#smart-toc-panel.active', ext: '.dg-external-links-menu', langs: '#dg-ts',
    compass: '.quick-modal-container.open', dict: '#dg-dict-popup', preview: '.fdg-popup', bell: '#subp[data-open="true"]', export: '.dt-button-collection', columns: '.dt-button-collection' };
const button = (h, re) => h.p.locator('button, a.btn', { hasText: re });
const OPEN = {
    reader: { drawer: h => h.press('.dg-menu-btn'), find: h => h.find(), quick: h => h.press('#dg-quick-btn'), contents: h => h.press('#smart-toc-btn'), ext: h => h.press('.dg-external-links-toggle'),
        langs: h => h.press('.dg-lpill-more'), compass: h => h.press('#reader-toolbar a[title="Компас"], #reader-toolbar a[title="Compass"]', 1200), dict: async h => { await h.word('samayaṁ'); await h.p.waitForSelector('#dg-dict-popup[style*="block"]', { timeout: 20000 }); } },
    results: { drawer: h => h.press('.dg-menu-btn'), find: h => h.find(), quick: h => h.press('#dg-quick-btn'), langs: h => h.press('.dg-lpill-more'), compass: h => h.press('#btn-compass-results', 1200), bell: h => h.press('#subbtn'),
        export: h => h.press(button(h, /^\s*Экспорт/)), columns: h => h.press(button(h, /^\s*Видимость/)), preview: openPreview }
};
async function openPreview(h) {
    await h.press('#btn-show-all-children', 1500);
    await h.p.waitForFunction(() => document.querySelector('#pali .quote-segment .quoteLink-start'), null, { timeout: 15000 });
    const b = await h.ev(() => { const e = [...document.querySelectorAll('#pali .quote-segment .pli-lang.quote')].find(e => { const r = e.getBoundingClientRect(); return r.height && r.top > 160 && r.top < innerHeight - 200; }); const a = e && e.querySelector('a.quoteLink-start'); if (a) a.click(); return !!a; });
    if (!b) throw new Error('no quote to open');
    await h.p.waitForFunction(() => window.isFdgPopupOpen && window.isFdgPopupOpen(), null, { timeout: 8000 });
    await h.w(1200);
}
const windowsOf = (page, first) => async h => {
    for (const name of Object.keys(OPEN[page])) {
        await h.p.goto(BASE + '/?lang=ru', { waitUntil: 'load' }); await h.w(600);
        await h.go(first); await (page === 'reader' ? h.drawn() : h.listed());
        const was = h.path();
        try { await OPEN[page][name](h); } catch (e) { h.errs.push(`${name}: ${e.message.split('\n')[0]}`); continue; }
        await h.w(400);
        if (!h.ok(await h.shown(VISIBLE[name]), `${name}: did not open`)) continue;
        if (h.phone) await h.back(); else { await h.p.keyboard.press('Escape'); await h.w(900); }
        const how = h.phone ? 'Back' : 'Esc';
        h.ok(!await h.shown(VISIBLE[name]), `${name}: still open after ${how}`);
        h.ok(h.path() === was, `${name}: ${how} left the page (${was} -> ${h.path()})`);
    }
};

// ---- the day ----
const DAY = {
    async open(h) {
        await h.p.goto(BASE + '/?lang=ru', { waitUntil: 'load' }); await h.w(800);
        await h.press('#paliauto'); await h.p.keyboard.type('мн 10', { delay: 50 }); await h.p.keyboard.press('Enter'); await h.drawn();
        h.ok(/^\/mn10/.test(h.path()), 'мн 10 opened ' + h.path());
        h.ok(/Satipaṭṭhānasutta/.test(await h.ev(() => document.querySelector('#sutta h1').textContent)), 'mn10 has another title');
        await h.press('a:has-text("mn11")', 300); await h.p.waitForFunction(() => window.dgReaderSlug === 'mn11', null, { timeout: 15000 }); await h.w(800);
        h.ok(/Cūḷasīhanādasutta/.test(await h.ev(() => document.querySelector('#sutta h1').textContent)), 'the next text is not mn11');
        await h.back(); await h.drawn();
        h.ok(/^\/mn10/.test(h.path()), 'Back from mn11 leads to ' + h.path());
    },
    async contents(h) {
        for (const mode of ['single', 'memorize', 'devanagari', 'multi']) {
            await h.text('/mn10?lang=ru&mode=' + mode);
            await h.header(); await h.press('#smart-toc-btn');
            const items = await h.ev(() => document.querySelectorAll('#smart-toc-panel .toc-item').length);
            h.ok(items > 10, `${mode}: ${items} points in the contents`);
            await h.press(h.p.locator('#smart-toc-panel .toc-item').nth(8), 2500);
            const pill = await h.ev(() => document.querySelector('#smart-toc-current').textContent);
            h.ok((pill.match(/upassan/gi) || []).length <= 1, `${mode}: the heading above the text repeats itself: «${pill.slice(0, 80)}»`);
            h.ok(await h.p.waitForFunction(() => [...document.querySelectorAll('#sutta h2, #sutta h3, #sutta h4')].some(e => { const r = e.getBoundingClientRect(); return /^\s*(2|२)|vedan/i.test(e.textContent) && r.height && r.top > 20 && r.top < innerHeight * 0.6; }), null, { timeout: 6000 }).catch(() => null), `${mode}: the point of the contents did not come to the screen`);
        }
    },
    async search(h) {
        await h.p.goto(BASE + '/?lang=ru', { waitUntil: 'load' }); await h.w(800);
        await h.press('#paliauto'); await h.p.keyboard.type('kacchap', { delay: 60 }); 
        await h.p.waitForFunction(() => [...document.querySelectorAll('.ui-autocomplete li')].some(e => /kacchap/i.test(e.textContent) && e.offsetParent), null, { timeout: 8000 }).catch(() => h.errs.push('no suggestions for «kacchap»'));
        await h.p.keyboard.press('Enter'); await h.listed();
        const rows = () => h.ev(() => [...document.querySelectorAll('#pali tbody a.mainLink')].filter(a => a.offsetParent).map(a => a.textContent.trim()));
        const all = await rows(); h.ok(all.includes('mn129'), 'kacchap: no mn129 in ' + all.join(' '));
        const box = h.p.locator('div.dt-search input').locator('visible=true').first();
        await box.fill('mn'); await h.w(700);
        const mn = await rows(); h.ok(mn.length && mn.every(r => r.startsWith('mn')), 'Filter «mn» left ' + mn.join(' '));
        await box.fill(''); await h.w(700); h.ok((await rows()).length === all.length, 'the cleared Filter did not bring the rows back');
        await h.press('#btn-show-all-children', 1200);
        const marks = await h.ev(() => [...document.querySelectorAll('#pali .quote-segment')].filter(e => e.offsetParent && !e.querySelector('b.match')).length);
        h.ok(!marks, marks + ' quotes without the word');
        await h.press('#pali tbody a.mainLink', 300); await h.drawn();
        h.ok(await h.ev(() => { const m = [...document.querySelectorAll('#sutta b.match')].find(e => e.getBoundingClientRect().height); if (!m) return false; return [...document.querySelectorAll('#sutta b.match')].some(e => { const r = e.getBoundingClientRect(); return r.height && r.top > 0 && r.bottom < innerHeight; }); }), 'the text opened without the word on the screen');
        await h.back(); await h.listed();
        h.ok(await h.ev(() => [...document.querySelectorAll('#pali .quote-segment')].some(e => e.offsetParent)), 'after Back the opened quotes are folded');
        await h.press(button(h, /^\s*Слова/), 1200);
        h.ok(await h.ev(() => [...document.querySelectorAll('#pali-words tbody tr')].some(e => e.offsetParent && /kacchap/i.test(e.textContent))), 'Words shows no words');
    },
    // the variants are off until switched on: a quote stands in the list only if the word is in it
    async variants(h) {
        await h.results('/satipaṭṭhān?lang=ru');
        await h.press('#btn-show-all-children', 2500);
        const empty = () => h.ev(() => [...document.querySelectorAll('#pali .quote-segment')].filter(e => e.offsetParent && ![...e.querySelectorAll('b.match')].some(b => b.offsetParent)).map(e => e.id));
        const off = await empty(); h.ok(!off.length, 'variants off, quotes without the word: ' + off.join(' '));
        await h.press('#toggle-variants-results', 900);
        const on = await empty(); h.ok(!on.length, 'variants on, quotes without the word: ' + on.join(' '));
    },
    // what the quick settings show is what is in use, and one press changes it
    // a word that stands only in the variant lines (the other editions' headings): with the variants off the page says so,
    // and a press shows the texts
    async 'only variants'(h) {
        await h.p.goto(BASE + '/suttantapiṭak?lang=ru', { waitUntil: 'domcontentloaded' });
        await h.p.waitForSelector('#dg-show-variants', { timeout: 20000 }); await h.w(800);
        const rows = () => h.ev(() => document.querySelectorAll('#pali tbody a.mainLink').length), head = () => h.ev(() => document.querySelector('.resultheader').textContent);
        h.ok(/Только в разночтениях: \d+ текст/.test(await head()) && !await rows(), 'variants off: ' + await head());
        await h.press('#dg-show-variants', 1200);
        h.ok(await rows() >= 10 && !/Только в разночтениях/.test(await head()), `after Show: ${await rows()} rows, ${await head()}`);
    },
    async quick(h) {
        await h.text('/sn56.11?lang=ru'); await h.press('#dg-quick-btn', 700);
        const pressed = l => h.p.locator('#dg-quick button', { hasText: l }).first().getAttribute('aria-pressed');
        h.ok(await pressed(/^Ru$/) === 'true', 'the dictionary is shown as English on a Russian page');
        const lines = () => h.ev(() => [...document.querySelectorAll('#sutta .variant')].filter(e => e.checkVisibility()).length);
        h.ok(await pressed(/Alt\+V/) === 'false' && !await lines(), 'the variants are shown as on while they are off');
        const row = h.p.locator('#dg-quick button', { hasText: /Alt\+V/ }).first(); await row.scrollIntoViewIfNeeded(); await h.press(row, 900);
        h.ok(await pressed(/Alt\+V/) === 'true' && await lines(), 'one press did not switch the variants on');
        await h.press(row, 900); h.ok(await pressed(/Alt\+V/) === 'false' && !await lines(), 'one press did not switch them off');
    },
    async find(h) {
        await h.text('/sn56.11?lang=ru'); await h.find('dukkha');
        h.ok(/Найти/.test(await h.ev(() => document.querySelector('.dg-find-panel input').placeholder)), 'the panel is not in Russian');
        h.ok(/^1\/\d+$/.test(await h.count()), 'dukkha: ' + await h.count());
        for (let i = 0; i < 3; i++) { await h.p.keyboard.press('Enter'); await h.w(250); const m = await h.hit(); h.ok(m && m.on, `«next» ${i + 1}: the match is not on the screen`); }
        h.ok(/^4\//.test(await h.count()), 'after three «next»: ' + await h.count());
        await h.type('боль'); h.ok(/^2\//.test(await h.count()), '«боль» typed at the fourth dukkha is not the next one below: ' + await h.count());
        await h.type('zzzz'); h.ok(await h.count() === '0/0', 'zzzz: ' + await h.count());
        // the text drawn anew under the open panel (another mode)
        await h.type('dukkha'); await h.ev(() => window.switchReaderMode('multi')); await h.w(3500);
        for (let i = 0; i < 2; i++) { await h.p.keyboard.press('Enter'); await h.w(400); } const m = await h.hit();
        h.ok(m && m.on, 'another mode under the open panel: «next» shows no match (' + await h.count() + ')');
        await h.text('/sn56.11?lang=en'); await h.find();
        h.ok(/^Find/.test(await h.ev(() => document.querySelector('.dg-find-panel input').placeholder)), 'the panel is not in English');
        await h.press('.dg-find-toolbar button'); h.ok(!await h.ev(() => /[а-я]/i.test(document.querySelector('.dg-find-settings').textContent.replace(/\(.*/, ''))), 'its options are not in English');
    },
    // the reading mode, a language switched off and on, the text size, the interface language: the same line stays
    async modes(h) {
        await h.text('/mn10?lang=ru');
        await h.ev(() => scrollTo({ top: document.body.scrollHeight * 0.35, behavior: 'instant' })); await h.w(900);
        const near = async (what, f, header = true) => { if (header) await h.header(); const a = await h.eye(); await f(); await h.w(600);
            const top = await h.ev(id => { const e = document.getElementById(id), r = e && e.getBoundingClientRect(); return r && r.height ? Math.round(r.top) : null; }, a[0]);
            h.ok(top != null && top > -40 && top < (h.phone ? 700 : 760), `${what}: the line ${a[0]} went from ${a[1]} to ${top}`); };
        for (const [n, re] of [['memorize', /^(Для запоминания|For Memorization)/], ['devanagari', /^["«]?(Деванагари|Devanagari)/], ['multi', /^(Сравнить|Compare)$/], ['single', /^(Чтение|Читать|Reading)$/]]) {
            await near(n, () => h.menu(re, 2500));
            h.ok(new RegExp('mode=' + n).test(h.path()), `${n}: the address is ${h.path()}`);
        }
        const pill = re => h.press(h.p.locator('#dg-langpill button', { hasText: re }), 700);
        await near('Pāḷi off', () => pill(/^Pāḷi$/)); h.ok(!await h.ev(() => [...document.querySelectorAll('#sutta .pli-lang.quote')].some(e => e.checkVisibility() && e.getBoundingClientRect().height)), 'Pāḷi off, but it is shown');
        await near('Pāḷi on', () => pill(/^Pāḷi$/));
        await h.header(); await h.press('.dg-menu-btn');
        await near('text larger', async () => { await h.press(h.p.locator('#dg-drawer button', { hasText: /^\+$/ })); await h.press(h.p.locator('#dg-drawer button', { hasText: /^\+$/ })); }, false);
        await near('English', async () => { await h.press(h.p.locator('#dg-drawer button', { hasText: /^EN$/ }), 2500); }, false);
        await h.p.keyboard.press('Escape'); await h.w(500);
        h.ok(await h.ev(() => document.documentElement.lang === 'en' && [...document.querySelectorAll('#sutta .en-lang.quote')].some(e => e.checkVisibility())), 'EN did not bring the English translation');
    },
    async dictionary(h) {
        await h.text('/sn56.11?lang=ru');
        const said = () => h.ev(() => { const e = document.querySelector('#dg-dict-popup'), f = e && e.style.display === 'block' && e.querySelector('iframe'); return f && f.contentDocument && f.contentDocument.body ? f.contentDocument.body.innerText : ''; });
        for (const w of ['pabbajitena', 'nibbānāya']) {
            await h.word(w);
            for (let i = 0; i < 40 && !(await said()).includes(w); i++) await h.w(500);
            const t = await said(); h.ok(t.includes(w) && /[а-я]{4}/i.test(t), `${w}: the dictionary says «${t.slice(0, 60)}»`);
            await h.press('#dg-dict-popup .close-btn'); h.ok(!await h.shown('#dg-dict-popup'), 'the × did not close the dictionary');
        }
    },
    async voice(h) {
        await h.text('/sn56.11?lang=ru');
        const st = () => h.ev(() => typeof ttsState === 'undefined' ? {} : { on: ttsState.speaking, paused: ttsState.paused, i: ttsState.currentIndex, mode: ttsState.langSettings });
        const until = async (f, ms) => { for (let t = 0; t < ms; t += 300) { if (f(await st())) return true; await h.w(300); } return false; };
        await h.press('.pli-lang .title-play-btn');
        if (!h.ok(await until(s => s.on && s.i >= 1, 25000), 'the voice did not get to the second line: ' + JSON.stringify(await st()))) return;
        h.ok((await st()).mode === 'pi', 'the Pāḷi speaker reads ' + (await st()).mode);
        await h.press('.play-main-button', 800); const a = await st(); h.ok(a.paused, 'pause does not pause'); await h.w(2500);
        h.ok((await st()).i === a.i, 'the voice goes on in the pause');
        await h.press('.next-main-button', 1200); h.ok((await st()).i === a.i + 1, `«next line»: ${a.i} -> ${(await st()).i}`);
        await h.press('.close-tts-btn', 700); h.ok(!(await st()).on && !await h.shown('.play-main-button'), 'the player did not close');
    },
    // Alt+Z: both, Pāḷi, the translation, both again; the results and the text the same (a keyboard, so the desktop only)
    async 'alt z'(h) {
        if (h.phone) return;
        for (const [path, pane] of [['/kacchapa?lang=ru', '#pali .quote-segment'], ['/sn56.11?lang=ru', '#sutta']]) {
            await (pane === '#sutta' ? h.text(path) : h.results(path)); if (pane !== '#sutta') await h.press('#btn-show-all-children', 1200);
            const seen = []; for (let i = 0; i < 4; i++) { seen.push(await h.ev(s => { const on = q => [...document.querySelectorAll(q)].some(e => e.offsetParent && e.textContent.trim()); return (on(s + ' .pli-lang.quote') ? 'p' : '') + (on(s + ' .ru-lang.quote') ? 't' : ''); }, pane)); await h.p.keyboard.press('Alt+KeyZ'); await h.w(500); }
            h.ok(seen.join() === 'pt,p,t,pt', path + ' Alt+Z: ' + seen.join(' > '));
        }
    },
    // hidden columns stay out of what is copied and saved; the Count follows the variants' eye
    async export(h) {
        if (h.phone) return;
        await h.p.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
        await h.results('/kacchapa?lang=en');
        await h.press(h.p.locator('.dt-buttons >> text=Visibility')); await h.press(h.p.locator('.dt-button-collection a, .dt-button-collection button', { hasText: /^\s*Words\s*$/ })); 
        const out = async kind => { await h.p.keyboard.press('Escape'); await h.w(400); await h.press(h.p.locator('.dt-buttons >> text=Export')); await h.press(h.p.locator('.dt-button-collection a, .dt-button-collection button', { hasText: kind }), 900); };
        await out('Copy'); const copied = await h.ev(() => navigator.clipboard.readText());
        h.ok(/Sutta\tTitle\tCt/.test(copied) && /dn1\tBrahmajāla/.test(copied), 'Copy gave: ' + copied.slice(0, 120));
        for (const kind of ['TXT', 'CSV', 'Excel', 'PDF']) { const file = h.p.waitForEvent('download', { timeout: 10000 }).catch(() => null); await out(kind); const d = await file; if (!h.ok(d, kind + ': no file')) continue; const b = require('fs').readFileSync(await d.path()); h.ok(b.length > 1000 && (!/TXT|CSV/.test(kind) || !/Words/.test(b.toString('utf8').slice(0, 200))), `${kind}: ${b.length} bytes`); }
    },
    // Every way of copying, with a clipboard that takes the text, with one that refuses it (the Android app's page, http) and
    // the old way in its place, and with neither: the text arrives, or the page says that it did not.
    async copy(h) {
        await h.p.addInitScript(() => {
            window.__way = 'new'; window.__got = [];
            Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => window.__way === 'new' ? (window.__got.push(t), Promise.resolve()) : Promise.reject(new Error('refused')) } });
            Object.defineProperty(navigator, 'share', { value: undefined });
            document.execCommand = c => { if (c !== 'copy' || window.__way !== 'old') return false; window.__got.push(document.activeElement.value); return true; };
        });
        const line = act => h.ev(async act => { const e = document.querySelector('#sutta span[id="4.2"], #sutta span[id="1.2"]'); e.scrollIntoView({ block: 'center', behavior: 'instant' }); e.querySelector('.copyLink').click(); await new Promise(r => setTimeout(r, 200)); document.getElementById(act).click(); }, act);
        const quote = act => h.ev(async act => { const l = [...document.querySelectorAll('#pali .quote-segment .ru-lang.quote')].find(e => e.offsetParent && /черепах/i.test(e.textContent)); const a = l.querySelector('a.fdgLink'), r = l.getBoundingClientRect(); a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.x + 5, clientY: r.y + 5 })); await new Promise(r => setTimeout(r, 300)); document.querySelector(`#dg-quote-menu [data-act="${act}"]`).click(); }, act);
        const ways = async (name, act, want) => {
            for (const way of ['new', 'old', 'none']) {
                await h.ev(w => { window.__way = w; window.__got = []; window.__said = []; const o = window.__say || (window.__say = window.showBubbleNotification); window.showBubbleNotification = function (t) { window.__said.push(t); return o.apply(this, arguments); }; }, way);
                await act(); await h.w(500);
                const { got, said } = await h.ev(() => ({ got: window.__got.join('|'), said: window.__said.join('|') }));
                if (way === 'none') h.ok(/не удалось/i.test(said), `${name}: nothing was copied, the page says «${said}»`);
                else { h.ok(want.test(got), `${name}, ${way} way: copied «${got.slice(0, 60)}»`); h.ok(/скопирован/i.test(said), `${name}, ${way} way: the page says «${said}»`); }
            }
        };
        await h.text('/sn56.11?lang=ru');
        await ways('line', () => line('sm-quote'), /ariyasaccaṁ|Tatra/); await ways('paragraph', () => line('sm-paragraph'), /ariyasaccaṁ|Tatra/); await ways('link', () => line('sm-link'), /\/sn56\.11:/);
        await ways('the whole text', () => h.ev(() => document.getElementById('reader-export-copy').click()), /Dhammacakka[\s\S]*Ekaṁ samayaṁ[\s\S]*sn56\.11/);
        await ways('share in the menu', () => h.ev(() => document.querySelector('#dg-drawer .dg-drawer-share').click()), /\/sn56\.11/);
        await h.results('/kacchapa?lang=ru'); await h.press('#btn-show-all-children', 1500);
        await ways('quote', () => quote('quote'), /kacchap[\s\S]*черепах/i); await ways('its link', () => quote('link'), /\/(dn|mn|sn)[\d.]+:/);
        // only what is on the screen
        await h.press(h.p.locator('#dg-langpill button', { hasText: /^Pāḷi$/ }), 600);
        await h.ev(() => { window.__way = 'new'; window.__got = []; }); await quote('quote'); await h.w(400);
        const only = await h.ev(() => window.__got.join('|')); h.ok(/черепах/i.test(only) && !/kacchap[^\s:]*lakkh|kacchapā/.test(only.split('http')[0]), 'Pāḷi is off, but the quote was copied with it: ' + only.slice(0, 70));
    },
    // the ticks: the button opens their column, a tick is pressed and is still there on the next visit (on a phone the column
    // was folded away and the button did nothing, 10-28.12.2026)
    async ticks(h) {
        const on = () => h.ev(() => document.querySelectorAll('#pali .dg-read-mark.on').length), page = '/kacchapa?lang=ru';
        await h.results(page); await h.press('#btn-read-marks', 900); await h.press('#pali .dg-read-mark', 500);
        h.ok(await on() === 1, 'the tick is pressed, ticked: ' + await on());
        await h.results(page); h.ok(await h.p.locator('#pali .dg-read-mark.on').isVisible(), 'the tick is not seen on the next visit');
        await h.press('#pali .dg-read-mark.on', 500); h.ok(await on() === 0, 'the tick does not come off');
    },
    // the Translations window ticks what is on screen: a translator of another text stood in for by the server had no tick and
    // could not be taken off, its language stayed (owner 2026-12-29)
    async 'translations ticked'(h) {
        await h.p.addInitScript(() => { if (!sessionStorage.getItem('dgT')) { sessionStorage.setItem('dgT', 1); localStorage.setItem('dgReadingStack', '["en_o","ru_khantibalo"]'); localStorage.setItem('dhammaReaderLangs', 'en,ru'); } });
        const st = () => h.ev(() => [[...document.querySelectorAll('#dg-ts .dg-ts-row.is-on')].map(r => r.dataset.tsKey).filter(k => !k.startsWith('ed:')).sort().join(), window.READER_MODE.stack.slice().sort().join()]);
        await h.text('/sn56.11?mode=multi'); await h.press('.dg-lpill-more', 800);
        let [on, seen] = await st(); h.ok(seen === 'en_o,ru_o' && on === seen, `on screen ${seen}, ticked ${on}`);
        await h.press('#dg-ts .dg-ts-row[data-ts-key="ru_o"] .dg-ts-tick', 2500);
        [on, seen] = await st(); h.ok(seen === 'en_o' && on === seen, `Russian unticked: on screen ${seen}, ticked ${on}`);
        h.ok(await h.ev(() => document.querySelector('.dg-ts-chip[data-ts-lang="ru"]').getAttribute('aria-pressed')) === 'false', 'no Russian is ticked, its language button is still on');
    },
    async count(h) {
        await h.results('/%5Cbj%C4%81tipi?lang=ru');
        const n = () => h.ev(() => { const dt = $('#pali').DataTable(); return dt.rows({ search: 'applied' }).indexes().toArray().reduce((s, i) => s + +dt.cell(i, 4).render('display'), 0); });
        const off = await n(); await h.press('#toggle-variants-results', 1000); const on = await n(); await h.press('#toggle-variants-results', 1000);
        h.ok(off > 0 && on > off && await n() === off, `Count with the variants off ${off}, on ${on}, off again ${await n()}`);
    },
    // The big answers come whole: a proxy that could not write its temp files cut everything over ~100 KB on dhamma.gift
    // (2026-12-25), and the small pages the health checks ask for were fine. curl, a new connection each time, as a first
    // visit is: a warmed-up browser connection takes the answer too fast for the proxy to need a file.
    async whole(h) {
        if (h.phone) return;
        const page = await (await fetch(BASE + '/mn10?lang=ru')).text(), css = (/\/assets\/css\/dg-all\.css\?v=\w+/.exec(page) || [])[0];
        for (const u of [css, '/dn16?lang=ru', '/search?q=dukkha&langs=ru']) if (u) {
            const cut = [1, 2, 3, 4].filter(() => require('child_process').spawnSync('curl', ['-s', '--compressed', '--max-time', '60', '-o', '/dev/null', BASE + u]).status).length;
            h.ok(!cut, `${u} came cut ${cut} times of 4`);
        }
    },
    async theme(h) {
        await h.text('/mn10?lang=ru');
        const dark = () => h.ev(() => { const c = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number); return c[0] + c[1] + c[2] < 200; });
        await h.press('.dg-menu-btn'); await h.press(h.p.locator('#dg-drawer').getByText(/^Тёмная$|^Темная$/)); h.ok(await dark(), 'dark theme: the page is light');
        await h.p.reload({ waitUntil: 'domcontentloaded' }); await h.drawn(); h.ok(await dark(), 'the dark theme is forgotten after a reload');
        await h.press('.dg-menu-btn'); await h.press(h.p.locator('#dg-drawer').getByText(/^Светлая$/)); h.ok(!await dark(), 'light theme: the page is dark');
    },
    'windows of a text': windowsOf('reader', '/sn56.11?lang=ru'),
    'windows of the results': windowsOf('results', '/kacchapa?lang=ru'),
    // two columns: the Pāḷi stays left and the translation right, also after a line without a translation or without the Pāḷi
    async columns(h) {
        await h.p.addInitScript(() => localStorage.setItem('viewMode', 'columns'));
        for (const path of ['/sn1.34?lang=ru', '/sn1.34?lang=en', '/sn40.10?lang=ru', '/dn32?lang=en']) {
            await h.text(path);
            await h.p.addStyleTag({ content: '*{content-visibility:visible!important}' }); await h.w(300);   // paragraphs off the screen have guessed heights
            const r = await h.ev(() => {
                const box = document.querySelector('#sutta').getBoundingClientRect(), mid = box.left + box.width / 2, bad = []; let end = -1e9, gaps = 0;
                for (const e of document.querySelectorAll('#sutta.column-view article span[id]')) {
                    const [p, t] = ['.pli-lang', '.right-column'].map(c => { const x = e.querySelector(':scope > ' + c), b = x && x.getBoundingClientRect(); return b && b.height ? b : null; });
                    if (!p && !t) continue;
                    if (!p || !t) gaps++;
                    if ((p && p.left > mid - 20) || (t && t.left < mid - 60) || (p || t).top < end - 10) bad.push(e.id);
                    end = Math.max(p ? p.bottom : 0, t ? t.bottom : 0);
                }
                return { bad, gaps, on: !!document.querySelector('#sutta.column-view') };
            });
            h.ok(r.on, path + ': not in columns'); h.ok(r.gaps || /en$/.test(path), path + ': no line without a translation, nothing is checked');
            h.ok(!r.bad.length, `${path}: ${r.bad.length} lines out of their column: ${r.bad.slice(0, 6).join(', ')}`);
        }
    },
    // what was open over a page goes with it
    async leaving(h) {
        for (const [n, open] of [['preview', openPreview], ['find', h => h.find()], ['tooltip', h => h.press('.scope-info-star')]]) {
            await h.p.goto(BASE + '/?lang=ru', { waitUntil: 'load' }); await h.w(500);
            await h.go('/kacchapa?lang=ru'); await h.listed(); await open(h); await h.go('/mn11?lang=ru'); await h.drawn(); await h.w(500);
            h.ok(!await h.shown('.fdg-popup, .dg-find-panel, .tooltip'), n + ' stayed over the next page');
        }
        await h.text('/mn10?lang=ru'); await h.find('sutta'); await h.go('/mn11?lang=ru'); await h.p.waitForFunction(() => window.dgReaderSlug === 'mn11', null, { timeout: 15000 }); await h.w(900);
        h.ok(!await h.shown('.dg-find-panel'), 'find stayed over the next text');
        await h.back(2500); const title = await h.ev(() => document.querySelector('#sutta h1').textContent);
        h.ok(/^\/mn10/.test(h.path()) && /Satipaṭṭhāna/.test(title), `Back to the text find was opened on: ${h.path()} shows ${title.slice(0, 40)}`);
    }
};

(async () => {
    const browser = await engine.launch(ENGINE === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
    let failed = 0, n = 0; const t0 = Date.now();
    for (const dev of Object.keys(DEVICES)) {
        if (arg('dev', dev) !== dev) continue;
        for (const [name, run] of Object.entries(DAY)) {
            if (ONLY.length && !ONLY.some(o => name.includes(o))) continue;
            const ctx = await browser.newContext(DEVICES[dev]); const p = await ctx.newPage(); const h = hands(p, dev === 'phone'); const t = Date.now();
            p.on('pageerror', e => /ResizeObserver loop/.test(e.message) || h.errs.push('page error: ' + e.message.split('\n')[0]));
            p.on('response', r => { if (r.status() >= 400 && !(r.status() === 503 && ENGINE === 'webkit') && !r.fromServiceWorker() && r.url().startsWith(BASE) && !/favicon|\/api\/log/.test(r.url())) h.errs.push(`${r.status()} ${r.url().replace(BASE, '')}`); });
            try { await run(h); } catch (e) { h.errs.push('stopped: ' + e.message.replace(/\s+/g, " ").slice(0, 260)); }
            const wide = await h.ev(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => 0); if (wide > 2) h.errs.push(`the page scrolls sideways by ${wide}px`);
            if (h.errs.length && process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${dev}-${name.replace(/\W+/g, '-')}.png` }).catch(() => {});
            await ctx.close(); n++; if (h.errs.length) failed++;
            console.log(`${h.errs.length ? 'FAIL' : 'ok  '} ${dev.padEnd(7)} ${name} (${Math.round((Date.now() - t) / 1000)} s)${[...new Set(h.errs)].map(e => '\n       ' + e).join('')}`);
        }
    }
    await browser.close();
    console.log(`\nday: ${n - failed}/${n} ok, ${Math.round((Date.now() - t0) / 1000)} s (${BASE})`);
    process.exit(failed ? 1 : 0);
})();
