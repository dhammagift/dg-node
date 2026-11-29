// Other numberings -> our ids (public/overrides/js/dg-text-router.js resolveRef, configs/reader/refs.json). node test/refs.js
const { DgTextRouter } = require('../public/overrides/js/dg-text-router.js');
const T = require('../configs/reader/refs.json');
const want = {
    'sn5.12.2.1': 'sn56.11', 'SN 5.12.2.1': 'sn56.11', 'sn-5-12-2-1': 'sn56.11', 'sn 5 12 2 1': 'sn56.11', 'mn1.1.10': 'mn10',
    'an-3-2-1-3': 'an3.53', 'kn-snp-1-1': 'snp1.1', 'dn1.2': 'dn2',
    'SN v 421': 'sn56.11:1.1', 'S.V.421': 'sn56.11:1.1', 'S v 421f': 'sn56.11:1.1', 'D ii 47': 'dn14:3.23.1', 'M i 56': 'mn10:2.1',
    'Vin ii 105': 'pli-tv-kd15:1.1.1',
    'Mv I.1.1': 'pli-tv-kd1:1.1.1', 'Mv 1.6.10': 'pli-tv-kd1:6.10.1', 'mv i 6 10': 'pli-tv-kd1:6.10.1', 'Mv X': 'pli-tv-kd10',
    'Cv V.1': 'pli-tv-kd15:1.1.1', 'Cv XII': 'pli-tv-kd22', 'Cv I': 'pli-tv-kd11',
    // PTS only with a roman volume, as the PTS writes it (owner); words go to the search
    'sn5.421': null, 'Mv XI': null, 'Cv XIII': null, 'kacchapa': null, 'sn56.11': null, 'mn': null, 'parajika 1': null,
};
let bad = 0;
for (const [k, w] of Object.entries(want)) {
    const r = DgTextRouter.resolveRef(k, T), got = r ? r.id + (r.segment ? ':' + r.segment : '') : null;
    if (got !== w) { console.error('FAIL', JSON.stringify(k), got, '!=', w); bad++; }
}
for (const k of ['SN v 421', 'sn5.12.2.1', 'Mv I.1.1', 'D ii 47']) if (!DgTextRouter.looksLikeRef(k)) { console.error('FAIL looksLikeRef', k); bad++; }
for (const k of ['kacchapa', 'dukkha vedana', 'mn']) if (DgTextRouter.looksLikeRef(k)) { console.error('FAIL looksLikeRef', k); bad++; }
console.log(bad ? `REFS FAIL ${bad}` : 'REFS OK');
process.exitCode = bad ? 1 : 0;
