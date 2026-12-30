// The cut of the critical CSS, shared by scripts/critical-css.js (a browser says which rules a screen uses) and by
// dg-fastify.js, which brings a cut up to date by itself after a stylesheet edit (refreshCritical).
const crypto = require('crypto');

// The block structure of a stylesheet: top-level and nested statements with their text ranges.
// { start, end, prelude, kind: 'rule'|'at', children } - comments and strings skipped, no deps.
function scan(css) {
    const root = { children: [] }, stack = [root];
    let i = 0, stmtStart = 0;
    const skipWs = () => { stmtStart = i; };
    while (i < css.length) {
        const c = css[i];
        if (c === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i + 2); i = e < 0 ? css.length : e + 2; if (css.slice(stmtStart, i).trim().startsWith('/*')) stmtStart = i; continue; }
        if (c === '"' || c === "'") { i++; while (i < css.length && css[i] !== c) { if (css[i] === '\\') i++; i++; } i++; continue; }
        if (c === '{') {
            const prelude = css.slice(stmtStart, i).trim();
            const node = { start: stmtStart, prelude, kind: prelude.startsWith('@') ? 'at' : 'rule', children: [], bodyStart: i + 1 };
            stack[stack.length - 1].children.push(node);
            stack.push(node);
            i++; skipWs(); continue;
        }
        if (c === '}') {
            const node = stack.pop();
            if (node && node !== root) { node.end = i + 1; }
            if (!stack.length) stack.push(root);
            i++; skipWs(); continue;
        }
        if (c === ';' && stack[stack.length - 1].kind !== 'rule') {
            const text = css.slice(stmtStart, i + 1).trim();
            if (text.startsWith('@')) stack[stack.length - 1].children.push({ start: stmtStart, end: i + 1, prelude: text, kind: 'statement', children: [] });
            i++; skipWs(); continue;
        }
        i++;
    }
    // a rule nested in a rule (CSS nesting) keeps its parent as the unit
    return root;
}

const absolutize = (css, sheetUrl) => css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) =>
    /^(data:|https?:|\/|#)/.test(u) ? m : `url(${q}${new URL(u, sheetUrl).pathname}${q})`);
const stripComments = t => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n');

// sheets: [{ text, url (absolute), label }] in cascade order; keep(node, sheet, wrappers) says whether a rule stays.
// Each kept rule comes with its @media/@supports wrappers; all @font-face go along, @keyframes only if a kept rule uses them.
function cutCss(sheets, keep) {
    let out = '';
    const keyframes = [];
    for (const s of sheets) {
        const take = (node, at) => {
            if (node.kind === 'rule') return keep(node, s, at) ? s.text.slice(node.start, node.end) : '';
            if (node.kind === 'statement') return ''; // @charset/@import: meaningless or already inlined in a <style>
            const kf = /^@(?:-webkit-)?keyframes\s+([\w-]+)/i.exec(node.prelude);
            if (kf) { keyframes.push([kf[1], s.text.slice(node.start, node.end)]); return ''; }
            if (/^@(font-face|property|counter-style)/i.test(node.prelude)) return s.text.slice(node.start, node.end);
            const inner = node.children.map(c => take(c, [...at, node.prelude])).join('');
            return inner ? `${node.prelude}{${inner}}` : '';
        };
        const part = stripComments(scan(s.text).children.map(n => take(n, [])).join(''));
        if (part.trim()) out += `/* ${s.label} */\n` + absolutize(part, s.url) + '\n';
    }
    const kept = keyframes.filter(([name]) => new RegExp(`animation(-name)?\\s*:[^;}]*\\b${name}\\b`).test(out));
    if (kept.length) out += '/* @keyframes the rules above use */\n' + stripComments(kept.map(k => k[1]).join('\n')) + '\n';
    return out;
}

// A rule by its selector and wrappers, not its declarations: edited values are still the same rule.
const ruleKey = (node, at) => crypto.createHash('md5')
    .update([...at, node.prelude].map(p => stripComments(p).replace(/\s+/g, ' ').trim()).join('|')).digest('base64url').slice(0, KEY);
function ruleKeys(css) {
    const keys = new Set();
    const walk = (node, at) => {
        if (node.kind === 'rule') keys.add(ruleKey(node, at));
        else if (node.children.length && !/^@(-webkit-)?keyframes/i.test(node.prelude)) node.children.forEach(c => walk(c, [...at, node.prelude]));
    };
    scan(css).children.forEach(n => walk(n, []));
    return keys;
}

// Every rule there was at the time of the cut, kept in the cut's file as one comment line (never sent to a visitor).
const KEY = 6;
const rulesLine = texts => `/* dg-rules ${[...new Set(texts.flatMap(t => [...ruleKeys(t)]))].sort().join('')} */\n`;
function splitRulesLine(text) {
    const m = /^\/\* dg-rules ([\w-]*) \*\/\n/.exec(text);
    return m ? { css: text.slice(m[0].length), known: new Set(m[1].match(new RegExp(`.{${KEY}}`, 'g'))) } : { css: text, known: null };
}

// The stylesheets changed since the cut: the same rules are taken again from the new text, with their new values, plus
// every rule the stylesheets did not have then - nobody has seen whether the screen uses it, so it stays in.
function refreshCritical(oldCut, knownKeys, sheets) {
    const used = ruleKeys(oldCut);
    return cutCss(sheets, (node, s, at) => { const k = ruleKey(node, at); return used.has(k) || !knownKeys.has(k); });
}

module.exports = { cutCss, rulesLine, splitRulesLine, refreshCritical };
