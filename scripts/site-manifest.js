#!/usr/bin/env node
// The signed list of this site's files that the apps (Dhamma.Gift, Uposatha, Dict) may take without a new build: dg-apps
// src/site-updater.js reads SITE/app-site-manifest.json, checks the signature with the public key built into the apps, takes
// nothing unless the site's history contains the commit the app was built from, and takes only files whose SHA-256 is
// listed here. No list, an old list or a bad signature = the apps take nothing (they keep their own copies).
//
// Run AFTER every deploy (git pull + pm2 restart: the server regenerates some files, the bundles, at start):
//   node scripts/site-manifest.js --origin https://dhamma.gift            (prod;  writes ./app-site-manifest.json)
//   node scripts/site-manifest.js --origin https://test.dhamma.gift       (test)
// Another site (dict.dhamma.gift, a static tree) names its own roots, its git checkout and where the list goes:
//   node scripts/site-manifest.js --origin https://dict.dhamma.gift --git /var/www/ddg-ui --out /var/www/ddg-ui/app-site-manifest.json \
//        --root /=/var/www/ddg-ui --root https://dhamma.gift/assets/=/var/www/dg-node-prod/public/overrides
// --key: the private key (default /root/.secrets/site-manifest-signing.pem; never copied anywhere, never printed).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { servedBytes } = require('../core/min-js');

const REPO = path.join(__dirname, '..');
const args = process.argv.slice(2);
function opt(name, fallback) { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; }
function opts(name) { return args.flatMap((a, i) => (a === '--' + name ? [args[i + 1]] : [])); }

const ORIGIN = opt('origin', 'https://dhamma.gift');
const KEY = opt('key', '/root/.secrets/site-manifest-signing.pem');
const GIT = opt('git', REPO);
const OUT = opt('out', path.join(REPO, 'app-site-manifest.json'));
// URL prefix -> directories, first one wins (dg-fastify.js mounts these the same way: public/overrides before the legacy tree).
const ROOTS = opts('root').length
    ? opts('root').map((r) => { const at = r.indexOf('='); return [r.slice(0, at), [r.slice(at + 1)]]; })
    : [
        ['/assets/', ['public/overrides', 'siteroot/assets']],
        // Not siteroot/read: /read misses go through proxyToOld, which the test host does not answer (a listed file that does
        // not come stops the whole update in the app).
        ['/read/', ['public/overrides/read']],
        ['/reader/', ['reader', 'configs/reader']],
        ['/nodejs/res/', ['search', 'configs/search']],
        ['/settings/', ['settings']],
        // the offline layer (app.js, offline-status.js, db-worker.js, core-bundle.js...): the apps take it too (Sippa 2026-11-12)
        ['/offline/', ['public/offline']],
        // the contents and the Pātimokkha (toc.js, home.css...): the apps take them too (owner 2026-11-13: not a new build for them)
        ['/spa/', ['public/spa']],
    ].map(([prefix, dirs]) => [prefix, dirs.map((d) => path.join(REPO, d))]);
const TYPES = /\.(js|mjs|css|svg|png|webp|ico|woff2?|json|mp3|html)$/;
// editions: the legacy tree's editions viewer data, on F1 only (f3 has no offline-data): no app takes it
const SKIP_DIRS = new Set(['texts', 'shots', 'bak', 'unusedcode', 'node_modules', 'editions']);
// Answered by a route of their own, not by the file on disk (dg-fastify.js): never listed, so never taken.
const ROUTED = new Set(['/reader/mode-table.json', '/assets/js/translators.json',
    // built on each host with its own time stamp (npm run build-offline): F1's hash never matched f3's file, and one file that
    // does not match stops the apps' whole update («Не удалось», owner 2026-11-13, DG 615)
    '/offline/build-id.json',
    // written by the site's server on its first page (externalizeMainScript), for the site's page only: the apps keep the
    // script inline, and a host signing before its first page would list last build's copy
    '/assets/js/dg-main.js',
    // host-only files no app takes: each host writes its own sitemap state; textinfo* is the legacy tree's server-side data
    // (build-search-db.js). Listed, they differed between f3 and F1 and buried a real mismatch in noise (2026-12-01).
    '/settings/sitemap-state.json', '/assets/js/textinfo.json', '/assets/js/textinfoBak.js']);
const MAX_BYTES = 8 * 1024 * 1024;   // DgSite.put's limit

const hashes = {};
for (const [prefix, dirs] of ROOTS) {
    for (const dir of dirs) {
        (function walk(abs, rel) {
            let entries;
            try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { return; }
            for (const e of entries) {
                if (e.name.startsWith('.')) continue;
                const a = path.join(abs, e.name);
                let st;
                try { st = fs.statSync(a); } catch (err) { continue; }   // a dangling link
                if (st.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(a, rel + e.name + '/'); continue; }
                const url = prefix + rel + e.name;
                if (!TYPES.test(e.name) || st.size > MAX_BYTES || ROUTED.has(url) || url in hashes) continue;
                // Pages served by dg-fastify rewrite their links (cache-busters), so only a static site's pages are listed.
                if (e.name.endsWith('.html') && !opts('root').length) continue;
                // our own scripts as the site sends them, minified (core/min-js.js)
                const sha = crypto.createHash('sha256').update(servedBytes(a)).digest('hex');
                hashes[url] = sha;
                // A directory's page is asked for by the directory (/ru/ for /ru/index.html).
                if (e.name === 'index.html' && !((prefix + rel) in hashes)) hashes[prefix + rel] = sha;
            }
        })(dir, '');
    }
}

// The apps' pages as their sources, the bytes /app-src/<key> sends (dg-fastify.js, core/app-page-sources.js)
if (!opts('root').length) {
    for (const [key, file] of Object.entries(require('../core/app-page-sources.js'))) {
        try { hashes['/app-src/' + key] = crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, file))).digest('hex'); } catch (e) { /* not on this host */ }
    }
}

// The translators' names: the route sends configs/reader/translators.json, not the legacy copy the walk would find at this address
// (ROUTED above). Listed by the served file, or an app with the new database shows a new translator's id for a name (owner 2026-12-28).
if (!opts('root').length) {
    hashes['/assets/js/translators.json'] = crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, 'configs/reader/translators.json'))).digest('hex');
}

const git = (...a) => execFileSync('git', ['-C', GIT, ...a], { encoding: 'utf8' }).trim();
const [commit, commitTime] = git('log', '-1', '--format=%H %ct').split(' ');
const list = {
    origin: ORIGIN,
    commit,
    commitTime: Number(commitTime),
    // The app's own commit must be in here for it to take anything (src/site-updater.js, siteIsNewer).
    contains: git('rev-list', '--max-count=1000', 'HEAD').split('\n').map((c) => c.slice(0, 12)),
    generated: new Date().toISOString(),
    hashes,
};
const signed = JSON.stringify(list);
const key = crypto.createPrivateKey(fs.readFileSync(KEY));
const sig = crypto.sign('sha256', Buffer.from(signed), { key, dsaEncoding: 'ieee-p1363' });
// The same check the apps make (WebCrypto ECDSA P-256 / SHA-256, r||s), so a list that would be refused is never published.
if (!crypto.verify('sha256', Buffer.from(signed), { key: crypto.createPublicKey(key), dsaEncoding: 'ieee-p1363' }, sig)) {
    throw new Error('the signature does not verify');
}
fs.writeFileSync(OUT + '.tmp', JSON.stringify({ signed, sig: sig.toString('base64') }));
fs.renameSync(OUT + '.tmp', OUT);
console.log(`${OUT}: ${Object.keys(hashes).length} files of ${ORIGIN} at ${commit.slice(0, 12)}, signed`);
