// Live check of the 7 findings of the Gemini review of core/mcp-server.js (2026-12-13, Trello aK65KkMl) against a
// running MCP endpoint. Run: node test/mcp-review-live.js [https://test.dhamma.gift/mcp]
const assert = require('assert');
const URL_ = process.argv[2] || 'https://test.dhamma.gift/mcp';
async function call(name, args) {
    const r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const t = await r.text(), j = JSON.parse(t.startsWith('{') ? t : t.split('\n').find(l => l.startsWith('data: ')).slice(6));
    return JSON.parse(j.result.content[0].text);
}
const langsOf = (s) => new Set((s.segments || []).flatMap(g => Object.keys(g.translations || {})));
const checks = {
    async '1 translators counted over all chunks of 800'() {
        const d = await call('search', { query: 'dukkha', scope: 'all', limit: 'all' });
        assert.ok(d.metadata.returned > 800);
        assert.ok(Object.values(d.translations_available.en).some(n => n > 800), 'only the last chunk counted');
    },
    async '2 a translation word: matches count the lines, ordered by them'() {
        const d = await call('search', { query: 'черепаха', limit: 'all' });
        assert.ok(d.metadata.not_in_pali);
        assert.ok(d.suttas.every(s => s.matches > 0), 'matches 0');
        const dhamma = d.suttas.filter(s => s.category === 'dhamma').map(s => s.matches);
        assert.ok(dhamma.some((m, i) => i && m !== dhamma[0]), 'all counts equal: nothing to order by');
    },
    async '3 a translation word with include_translations has its lines'() {
        const d = await call('search', { query: 'черепаха', include_translations: true, langs: ['en'], limit: 5 });
        assert.ok(d.suttas.length && d.suttas.every(s => s.segments.length), 'empty segments');
    },
    async '4 ṃ = ṁ in the dictionary'() {
        const d = await call('dictionary', { word: 'saṅkhāraṃ', sources: ['dg'] });
        assert.ok(d.dg && d.dg.pali === 'saṅkhāra');
    },
    async '5 DPD stems per language'() {
        for (const lang of ['ru', 'en', 'ru']) assert.ok((await call('dictionary', { word: 'vammika', sources: ['dpd'], lang })).dpd.length, lang);
    },
    async '6 a named translator outside langs is kept'() {
        const t = await call('get_text', { suttaId: 'mn1', langs: ['ru'], translators: ['en_sujato'], around: 'mn1:3.2', window: 0 });
        assert.ok('en_sujato' in t.segments[0].translations);
        const c = await call('compare_translations', { segmentId: 'mn1:3.2', langs: ['ru'], translators: ['en_sujato'] });
        assert.ok(c.texts.some(x => x.lang === 'en' && x.translator === 'sujato'));
    },
    async '7 a pattern with translations answers (in the regex worker)'() {
        const d = await call('search', { query: 'kata.*taṇh', include_translations: true, langs: ['ru'], limit: 2 });
        assert.ok(!d.error && d.suttas.length && d.suttas.every(s => s.segments.length && langsOf(s).size));
    },
};
(async () => {
    let bad = 0;
    for (const [name, f] of Object.entries(checks)) {
        try { await f(); console.log('ok  ', name); } catch (e) { bad++; console.log('FAIL', name, '-', e.message); }
    }
    console.log(bad ? `${bad} FAILED` : 'MCP REVIEW OK'); process.exit(bad ? 1 : 0);
})();
