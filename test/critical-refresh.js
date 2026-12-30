// The critical CSS brings itself up to date after a stylesheet edit (core/critical-css.js). node test/critical-refresh.js
const assert = require('assert');
const { cutCss, rulesLine, splitRulesLine, refreshCritical } = require('../core/critical-css.js');
const sheet = text => [{ text, url: 'http://localhost/assets/css/a.css', label: 'a.css' }];
const v1 = '.used { color: red; }\n.unused { color: blue; }\n@media (max-width: 640px) { .used { top: 1px; } .unused { top: 2px; } }\n@keyframes spin { 0% { top: 0; } }\n';
const file = rulesLine([v1]) + cutCss(sheet(v1), n => n.prelude === '.used');
const { css, known } = splitRulesLine(file);
assert(!css.includes('dg-rules') && known.size === 4);
assert.strictEqual(refreshCritical(css, known, sheet(v1)), css); // nothing edited: the same cut
const v2 = v1.replace('red', 'green').replace('.used { top: 1px; }', '') + '/* note */ .fresh { background: url(x.png); animation: spin 1s; }\n';
const r = refreshCritical(css, known, sheet(v2));
assert(r.includes('color: green') && !r.includes('red'));      // an edited value is the new one
assert(!r.includes('top: 1px'));                               // a deleted rule is gone
assert(r.includes('.fresh') && r.includes('/assets/css/x.png') && r.includes('@keyframes spin')); // a new rule is in
assert(!r.includes('.unused'));                                // what the screen did not use stays out
assert.strictEqual(splitRulesLine('.a{}').known, null);        // a cut from before this
console.log('CRITICAL REFRESH OK');
