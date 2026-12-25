#!/usr/bin/env node
// The browser checks of the reader in one run, one after another (never two at a time: they share the server with readers).
//
//   node test/ui/run.js [https://test.dhamma.gift]            everything, before a rollout of the reader
//   node test/ui/run.js https://dhamma.gift --night           what a night needs: reader-smoke, the day, the quote preview
//   ... --telegram                                            a message only when something failed twice
//
// A failed suite runs once more: a page that was slow once is not a bug. Log: DG_UI_LOG or logs/ui-checks.log.
const { spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = (/^https?:/.test(process.argv[2] || '') ? process.argv[2] : 'https://test.dhamma.gift').replace(/\/$/, '');
const has = f => process.argv.includes(f);
const NIGHT = ['../reader-smoke.js', 'day.js', 'preview.js'];
const SUITES = has('--night') ? NIGHT : [...NIGHT, 'open-line.js', 'mode-switch.js', 'find-next.js', 'compare.js'];
const LOG = process.env.DG_UI_LOG || path.join(__dirname, '../../logs/ui-checks.log');

const run = s => spawnSync(process.execPath, [path.join(__dirname, s), BASE], { encoding: 'utf8', timeout: 45 * 60e3, maxBuffer: 1 << 26 });
const bad = out => out.split('\n').filter((l, i, a) => /^(FAIL|\s{4,}\S)/.test(l) && !/^\s+at /.test(l));
os.setPriority(10);   // the readers' requests first: the machine serves the site too (the browsers inherit it)
const t0 = Date.now(), failed = [];
let log = `==== ${new Date().toISOString()} ${BASE}\n`;
for (const s of SUITES) {
    const t = Date.now(), name = path.basename(s, '.js');
    let r = run(s), again = '';
    if (r.status) { log += `-- ${name}, first try\n${r.stdout}${r.stderr}\n`; again = ' (second try)'; r = run(s); }
    const out = r.stdout + r.stderr, last = r.stdout.trim().split('\n').pop();
    console.log(`${r.status === 0 ? 'ok  ' : 'FAIL'} ${name.padEnd(13)} ${String(Math.round((Date.now() - t) / 1000)).padStart(4)} s  ${last}${again}`);
    log += `-- ${name}${again}\n${out}\n`;
    if (r.status !== 0) { failed.push(name); console.log(bad(out).map(l => '       ' + l.trim()).join('\n') || out.slice(-600)); }
}
const verdict = failed.length ? `failed: ${failed.join(', ')}` : 'all ok';
console.log(`\n${verdict}, ${Math.round((Date.now() - t0) / 60000)} min`);
fs.mkdirSync(path.dirname(LOG), { recursive: true });
fs.appendFileSync(LOG, log + verdict + '\n');

if (failed.length && has('--telegram')) {
    const c = JSON.parse(fs.readFileSync('/var/www/telegram_bot/config.dgift_bot.json', 'utf8'));
    const text = `🔴 Ночная проверка чтения, ${BASE}: не прошли ${failed.join(', ')}\n\n${bad(log).slice(-12).map(l => l.trim()).join('\n')}\n\nПодробно: ${LOG}`;
    fetch(`https://api.telegram.org/bot${c.TOKEN}/sendMessage`, { method: 'POST', body: new URLSearchParams({ chat_id: [].concat(c.ADMIN_ID)[0], text: text.slice(0, 3900) }) })
        .catch(e => console.error('telegram: ' + e.message));
}
process.exitCode = failed.length ? 1 : 0;
