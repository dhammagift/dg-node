// The folder of own translations (scripts/my-translations.js) on a small database: node test/my-translations.js
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { sync } = require('../scripts/my-translations.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-my-')), dbPath = path.join(tmp, 't.db'), dir = path.join(tmp, 'mine');
const db = new DatabaseSync(dbPath);
db.exec(`CREATE TABLE suttas (id TEXT PRIMARY KEY); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE texts (sutta_id TEXT, segment_id TEXT, ord INTEGER, kind TEXT, lang TEXT, translator TEXT, source TEXT, txt TEXT);
  CREATE VIRTUAL TABLE fts USING fts5(txt, content='texts', content_rowid='rowid', tokenize='trigram remove_diacritics 1');
  INSERT INTO suttas VALUES ('dn1');
  INSERT INTO texts VALUES ('dn1','dn1:1.1',0,'root',NULL,NULL,NULL,'a'),('dn1','dn1:1.2',1,'root',NULL,NULL,NULL,'b'),('dn1','dn1:1.1',0,'translation','en','sujato','sc','theirs');`);
const mine = () => db.prepare("SELECT segment_id, ord, lang, translator, txt FROM texts WHERE source = 'mine' ORDER BY translator, ord").all().map(r => Object.values(r).join('|'));
const found = w => db.prepare('SELECT count(*) c FROM fts WHERE fts MATCH ?').get(`"${w}"`).c;
const put = (n, o) => { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), typeof o === 'string' ? o : JSON.stringify(o)); };
const run = () => sync(dbPath, dir, () => {});
assert.strictEqual(run().files, 0);                                        // no folder: nothing
put('sub/dn1_translation-en-anna.json', { 'dn1:1.2': 'second tortoise', 'dn1:1.1': 'first', 'dn1:9.9': 'nowhere' });
let r = run();
assert.deepStrictEqual(mine(), ['dn1:1.1|0|en|anna|first', 'dn1:1.2|1|en|anna|second tortoise']); // the text's order
assert(r.problems.length === 1 && /dn1:9\.9/.test(r.problems[0]) && found('tortoise') === 1);
put('sub/dn1_translation-en-anna.json', { 'dn1:1.2': 'second turtle' });
r = run(); assert(!r.problems.length && found('tortoise') === 0 && found('turtle') === 1);       // changed
assert(run().unchanged);
put('dn1_translation-en-sujato.json', { 'dn1:1.1': 'x' }); put('dn2_translation-en-anna.json', {}); put('notes.json', {}); put('dn1_translation-ru-olga.json', '{oops');
r = run(); assert(r.problems.length === 4 && mine().length === 1);           // said, not taken
assert.strictEqual(db.prepare("SELECT txt FROM texts WHERE translator = 'sujato'").get().txt, 'theirs');
fs.rmSync(dir, { recursive: true }); run();
assert(mine().length === 0 && found('turtle') === 0);                        // the folder gone, its lines gone
db.exec("INSERT INTO fts(fts) VALUES ('integrity-check')");
db.close(); fs.rmSync(tmp, { recursive: true });
console.log('MY TRANSLATIONS OK');
