// composeCensus on a word that occurs in translations only (Gemini review 2026-12-13, item 2):
// the matched lines are counted, so the order is by them, not by ids. Run: node test/mcp-census.js
const assert = require('assert');
const { composeCensus } = require('../core/mcp-server.js');
const seg = (pali) => ({ root_text: pali });
const data = {
    mn1: { category: 'dhamma', titles: { root: 'A' }, segments: [seg('x')] },
    mn2: { category: 'dhamma', titles: { root: 'B' }, segments: [seg('x'), seg('y'), seg('z')] },
    mn3: { category: 'dhamma', titles: { root: 'C' }, segments: [seg('x'), seg('y')] },
};
let r = composeCensus(data, 'черепаха');
assert.ok(r.notInPali);
assert.deepStrictEqual(r.kept.map(x => [x.id, x.hits]), [['mn2', 3], ['mn3', 2], ['mn1', 1]]);
// a Pali word keeps counting occurrences in the Pali
data.mn1.segments = [seg('kacchapo kacchapa')];
r = composeCensus(data, 'kacchap');
assert.ok(!r.notInPali);
assert.deepStrictEqual(r.kept.map(x => [x.id, x.hits]), [['mn1', 2], ['mn2', 0], ['mn3', 0]]);
console.log('MCP CENSUS OK');
