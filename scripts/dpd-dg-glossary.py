#!/usr/bin/env python3
"""Adds the Dhamma.Gift glossary to the reader's standalone DPD files, as an extra entry - never in place of DPD's.

    scripts/dpd-dg-glossary.py <dir with dpd_i2h.js, dpd_ebts.js, ru/dpd_ebts.js> <dg-docs src/data/glossary.json (or the built glossary index.html)>

Owner 2026-11-05: the glossary's own words and a link to the sutta segment it comes from - not the Pali quote. The link is
a plain relative address (/an10.114:2.1), so the site and the app open it, online and offline.

For every glossary term an entry "<term> (DG)" goes into both dpd_ebts files, and it is put first in dpd_i2h for every
form whose DPD headwords include the term (lemma without its number: "akusala 1" is "akusala"). A term DPD has no
headword for (a phrase, "adinnādānā veramaṇī") gets its own form. DPD's entries stay exactly as they were. The files are
written back compact (no indentation) - the same data, a smaller file to download and parse.
"""
import json
import re
import sys
from pathlib import Path

LD_RE = re.compile(r'<script[^>]*type=["\']?application/ld\+json["\']?[^>]*>(.*?)</script>', re.S)
HEAD_RE = re.compile(r'^\s*(?:var|let|const)?\s*(dpd_\w+)\s*=\s*', re.S)


def norm(s):
    return s.strip().lower().replace('ṃ', 'ṁ')


def lemma_base(headword):
    return norm(re.sub(r'\s+\d+(\.\d+)?$', '', headword))


def homonym(headword):
    """DPD's homonym: «sota 1.1» stream, «sota 2.1» ear -> '1', '2'. Only the dotted numbers are different words; «dukkha 1..4»
    are senses of one word (dukkho is still dukkha), '' as for a lemma without a number."""
    m = re.search(r'\s(\d+)\.\d+$', headword)
    return m[1] if m else ''


# DPD splits these into words the project reads as one: samatha 1 «stilling» and 2 «evenness» - the sheet renders samatha
# «balance, evenness», and the suttas' samatho is DPD's 1
ONE_WORD = {'samatha'}


def read_js(path):
    text = path.read_text(encoding='utf-8')
    m = HEAD_RE.match(text)
    if not m:
        sys.exit(f'{path}: no "dpd_... =" at the start')
    body = text[m.end():].rstrip().rstrip(';')
    return m.group(1), json.loads(body)


def write_js(path, name, data):
    path.write_text(f'var {name} = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';', encoding='utf-8')


def load_glossary(path):
    """[{name, ru, en, link}] from dg-docs' src/data/glossary.json (synced daily from the Google Sheet), or from the built
    glossary page's JSON-LD (older input)."""
    text = Path(path).read_text(encoding='utf-8')
    if path.endswith('.json'):
        data = json.loads(text)
        out = []
        for t in data.get('terms', []):
            canon = t.get('canon') or {}
            # every place the term is defined (canon.where), the main link first; all of them (owner 2026-11-13: at most 4
            # hid most of dukkha's 9; the most any term has is 12, a line and a half)
            where = ['/' + w.lstrip('/') for w in (canon.get('where') or []) if w]
            link = canon.get('link') or ''
            links = ([link] if link else []) + [w for w in where if w != link]
            # a special definition (the sheet's «Definition type»; before dg-docs read that column, the note's own start)
            kind = t.get('kind') or ('special: ' + ('assutavā puthujjano bhāsati' if 'обыватель' in t['dgNote'][:60] else 'ariyassa vinaye')
                                     if (t.get('dgNote') or '').startswith('Особое определение') else '')
            out.append({'name': t.get('pali', ''), 'ru': t.get('ru', ''), 'en': t.get('en', '') or t.get('ru', ''), 'links': links, 'kind': kind,
                        'metaphors': t.get('metaphors') or [], 'assada': t.get('assada') or [], 'definition': canon.get('definition') or ''})
        return out
    for m in LD_RE.finditer(text):
        try:
            data = json.loads(m.group(1))
        except ValueError:
            continue
        if data.get('@type') == 'DefinedTermSet':
            out = []
            for t in data.get('hasDefinedTerm', []):
                alt = t.get('alternateName') or []
                url = ((t.get('subjectOf') or {}).get('url') or '')
                mm = re.match(r'^https?://[^/]+(/[^?#\s]+)', url)
                out.append({'name': t.get('name', ''), 'ru': alt[0] if alt else '', 'en': alt[1] if len(alt) > 1 else (alt[0] if alt else ''),
                            'links': [mm.group(1)] if mm else []})
            return out
    sys.exit(f'{path}: neither glossary.json nor a page with a DefinedTermSet')


# Owner 2026-11-13: the canon's special definitions (ariyassa vinaye) go in like the others, but marked, so nobody takes
# them for the word's ordinary sense. The mark is the Pali phrase itself, as on the dg-docs glossary badge.
SPECIAL = ('ariyassa vinaye', 'assutavā puthujjano bhāsati')


def entry(meaning, links, lang, kind=''):
    out = f'<b>{meaning}</b>' if meaning else ''
    mark = kind.removeprefix('special: ').strip()
    special = mark in SPECIAL
    if special:
        # «ariyassa vinaye:» already says the links are where the canon redefines the word: no «опред.» (owner 2026-11-13)
        out += f' <i class="dg-special">{mark}</i>:'
    shown, seen = [], set()
    for seg in links:
        sutta = seg.lstrip('/').split(':')[0]   # the text only (mn9); the segment stays in the address
        if sutta in seen:
            continue                            # one link per text: its first place
        seen.add(sutta)
        # class dg-seg: the reader keeps it a link (paliLookup.js linkify) and opens it in the reader itself
        shown.append(f'<a class="dg-seg" href="{seg}" target="_top">{sutta}</a>')
    if shown:
        # "def." / "опред." in italics says what the links are: the suttas where the term is defined (owner 2026-11-05)
        out += (' ' if special else f' <i class="dg-def">{kind_label("def", lang)}</i> ') + ', '.join(shown)
    return out


def seg_links(refs):
    shown, seen = [], set()
    for seg in refs:
        seg = '/' + seg.lstrip('/')
        sutta = seg.lstrip('/').split(':')[0]
        if sutta not in seen:
            seen.add(sutta)
            shown.append(f'<a class="dg-seg" href="{seg}" target="_top">{sutta}</a>')
    return ', '.join(shown)


# Styles inline (no paliLookup.css rule): a CSS change would change the page bundle and switch the critical CSS off on
# prod until it is cut again; the dictionary files themselves reach prod without a restart. A mid amber reads on both themes.
META_BOX = 'margin:4px 0 2px;padding:3px 8px;border-left:3px solid #c98a2b;background:rgba(201,138,43,.12);border-radius:4px'
META_KIND = 'color:#b8862e'
# Owner 2026-11-21: «ko assādo, ko ādīnavo, kiṁ nissaraṇaṁ» - a kind of definition (the sheet's column U), its own line
ASSADA = 'Assāda · ādīnava · nissaraṇa'


# Every label the two dictionaries show, in one place (owner 2026-12-01: «централизованно править»): the reader's lookup
# (this script's html) and the Dictionary card (ddg-ui static/ui.js reads labels from dg-glossary.json). Change a word here
# and both follow with the next dictionary build. A kind not listed (adhivacana, seyyathāpi, yathā) is shown as it is.
LABELS = {
    'no formula': {'ru': 'метафора', 'en': 'metaphor'},   # the sheet's kind for a metaphor with no marker word (taṇhā sibbinī)
    'def': {'ru': 'опред.', 'en': 'def.'},
    'metaphors': {'ru': 'Метафоры', 'en': 'Metaphors'},
    'imagesOf': {'ru': 'Метафоры с этим словом', 'en': 'Metaphors with this word'},
    'defsOf': {'ru': 'Входит в определения', 'en': 'In the definitions of'},
}


def kind_label(kind, lang):
    return LABELS.get(kind, {}).get(lang, kind)


# Owner 2026-11-21: a word's metaphors (adhivacana, later seyyathāpi/evameva, yathā, no formula) as one collapsed line under
# its definition: the kind in italics, the image, the suttas; open shows them all.
def metaphors_html(items, lang, label=None):
    if not items:
        return ''
    # the assāda formula's lines are long and its label names the three: no preview; the metaphors' summary lists the images
    preview = '' if label else ': ' + ', '.join(m['text'] for m in items)
    label = label or kind_label('metaphors', lang)
    rows = ''.join(f'<div><i style="{META_KIND}">{kind_label(m["kind"], lang)}</i> <b>{m["text"]}</b> {seg_links(m.get("refs") or [])}</div>' for m in items)
    return (f'<details class="dg-meta" style="{META_BOX}"><summary style="cursor:pointer">'
            f'<i style="{META_KIND}">{label}</i> ({len(items)}){preview}</summary>{rows}</details>')


def image_line(kind, meaning, gloss, refs, text='', lang='en'):
    # on the image's own entry: «adhivacana → kāya тело mn23» (the image stands for that meaning); a phrase image shows
    # itself first, «seyyathāpi pabbatasaṅkhepe udakarahado… → catuttha jhāna»
    shown = f' {text}' if ' ' in text else ''
    return f'<div class="dg-meta-of"><i style="{META_KIND}">{kind_label(kind, lang)}</i>{shown} → <b>{meaning}</b> {gloss} {seg_links(refs)}</div>'


def image_lines(lines, lang):
    """A word's metaphors seen from the image side. One line as it is; more fold into one line like the word's own
    metaphors (owner 2026-11-24: purisa is in 18 - folded, all of them can be shown)."""
    rows = ''.join(image_line(k, mn, gr if lang == 'ru' else ge, r, tx, lang) for k, tx, mn, gr, ge, r in lines)
    if len(lines) < 2:
        return rows
    label = kind_label('imagesOf', lang)
    terms = ', '.join(dict.fromkeys(mn for _, _, mn, _, _, _ in lines))
    return (f'<details class="dg-meta" style="{META_BOX}"><summary style="cursor:pointer">'
            f'<i style="{META_KIND}">{label}</i> ({len(lines)}) → {terms}</summary>{rows}</details>')


# Owner 2026-11-24: every word of a metaphor that belongs to the image (pabbatasaṅkhepa, udakarahada, nivāta…) leads to it,
# not only a one-word image; pronouns, particles, numbers and the like do not (vā, ca, tā, sabbā, evaṁ, cha).
NOT_IMAGE = ('ind.', 'pron.', 'sandhi.', 'card.', 'ordin.', 'prefix.')
stem = lambda w: re.sub(r'[aāiīuūeoṁṃ]+$', '', w)
first_sense = lambda h: re.search(r'\s(\d+)(?:\.(\d+))?$', h) is None or bool(re.search(r'\s1(?:\.1)?$', h))
NAME_RE = re.compile(r"^\w+\. (?:\(\w+\) )?(?:\w+ )?(?:name of|family name|monk's name)")


def image_bases(text, i2h, ebts, nig, by_base, only=None):
    """The DPD lemma of each of the image's own words (DPD's part of speech says which words are not). One per word: a
    form can belong to several (nadī: nadi «roared», nadī «river»; kāyo: kā, kāya), the one the word itself spells wins,
    then the one with most senses."""
    out = []
    pos = lambda h: re.sub(r'<[^>]+>', '', ebts.get(h, ''))
    for w in re.findall(r'[^\W\d_]+', text.lower()):
        raw = [h for h in i2h.get(w.replace('ṁ', nig), []) if not h.endswith(' (DG)')]
        # a person's name is never the image or the definition (gotama, tissa, kī, the nun dhammā)
        hws = [h for h in raw if not NAME_RE.search(pos(h))]
        if raw and not hws:
            continue
        keep = [lemma_base(h) for h in hws if (pos(h).startswith(only) if only else not pos(h).startswith(NOT_IMAGE))]
        if not hws and norm(w) in by_base:
            keep = [norm(w)]   # the image written as its lemma (vammika, gaṇḍa): not a form of its own in DPD
        if not keep:
            continue
        prefix = lambda b: next((i for i, (x, y) in enumerate(zip(w, b)) if x != y), min(len(w), len(b)))
        b = max(dict.fromkeys(keep), key=lambda b: (b == w, prefix(b), keep.count(b)))
        # the same lemma (or the word as written: ahaṁ «I», not aha «day») is first of all a pronoun, number or particle
        # (eka, dutiya, añña, tissa):
        # the word cannot be told apart, so it leads nowhere (owner 2026-12-02: «куча лишних слов»)
        # Only DPD's first sense counts: puṇḍarīka/uppala are also huge numbers, assu also a particle - rarely.
        # (as written only a pronoun: sukhaṁ, dukkhaṁ are also DPD adverbs, and stay nouns)
        if any(first_sense(h) and (lemma_base(h) == b and pos(h).startswith(NOT_IMAGE) or lemma_base(h) == norm(w) and pos(h).startswith('pron.'))
               for h in hws):
            continue
        if b not in out:
            out.append(b)
            fams = {homonym(h) for h in hws if lemma_base(h) == b}
            WORD_HOMONYM[b, text] = fams.pop() if len(fams) == 1 else None   # soto: sota 1 only; sotaṁ: 1 or 2
    return out


WORD_HOMONYM = {}   # (lemma base, the text it was found in) -> its one homonym number, None when the form is either


def term_homonyms(base, gloss, by_fam, ebts):
    """The homonyms a glossary term is (sota «ear» -> {'2'}, not the stream's '1'), by its English gloss in DPD's meaning;
    None when the lemma has one homonym or the gloss tells none apart (owner 2026-12-01: ear metaphors on «soto», stream)."""
    fams = {f: hws for (b, f), (_, hws) in by_fam.items() if b == base}
    if len(fams) < 2 or base in ONE_WORD:
        return None
    words = [w for w in re.findall(r'[a-z]{3,}', (gloss or '').lower())][:3]
    mean = lambda h: re.sub(r'\[.*', '', re.sub(r'<[^>]+>', '', ebts.get(h, '')))
    hit = {f for f, hws in fams.items() if any(re.search(rf'\b{w}\b', mean(h)) for h in hws for w in words)}
    return hit if 0 < len(hit) < len(fams) else None


# Owner 2026-11-24/28: a word inside another term's definition shows that definition on its own entry, as the
# metaphors do (kāmupādāna -> upādāna, cakkhu -> samudda, gīta -> ruṇṇa), no counting («1 из 12»). Only the words a
# definition lists - nouns and adjectives; its formula (vuccati, hoti, bhikkhave, ayaṁ, ekacca…) does not lead to it.
DEF_POS = ('masc.', 'fem.', 'nt.', 'adj.')
DEF_FORMULA = {'bhikkhu', 'aya', 'ekacca', 'so', 'sa', 'para', 'dve', 'satta', 'bhante', 'mā', 'katha', 'atthi', 'āyati',
               'pubba', 'āvuso', 'gahapati', 'brāhmaṇa', 'ānanda', 'mahārāja', 'kaccāna', 'sāriputta', 'yāva', 'katama',
               # the address and the question frame, not the definition: «vuttaṁ bhagavatā» put vutta under passaddhi (owner 2026-12-01),
               # «bhikkhave» was in 363 definitions, «…pe…» (pa) in 107
               'bhikkhave', 'bhikkhuno', 'pa', 'vutta', 'bhagavatā', 'bhagavā', 'bhagavant',
               # owner 2026-12-02: the scene and the address «очень путает», «такой, столько, некий» and the function words
               # lead nowhere. Not santa (santaṁ paṇītaṁ: nibbāna), not paṭhama/purima/pacchima, not the metaphors' words.
               'āyasmā', 'nisinna', 'ārāma', 'thera', 'sādhu', 'rañño',
               'evarūpa', 'tathārūpa', 'itthannāma', 'yāvant', 'bahu', 'ettāvant', 'anekavihita',
               'samāna', 'ārabbha', 'attanā', 'attānaṁ', 'saya', 'vata', 'ala', 'santika', 'passa', 'manasi', 'dassanāya'}


def def_lines(lines, lang):
    """«опред. → upādāna поддерживание mn9»: the definitions this word is part of; two or more fold into one line."""
    rows = ''.join(f'<div class="dg-def-of"><i style="{META_KIND}">{kind.removeprefix("special: ") if kind else kind_label("def", lang)}</i>'
                   f' → <b>{mn}</b> {gr if lang == "ru" else ge} {seg_links(r[:1])}</div>' for kind, mn, gr, ge, r in lines)
    if len(lines) < 2:
        return rows
    label = kind_label('defsOf', lang)
    return (f'<details class="dg-meta" style="{META_BOX}"><summary style="cursor:pointer">'
            f'<i style="{META_KIND}">{label}</i> ({len(lines)}) → {", ".join(mn for _, mn, _, _, _ in lines)}</summary>{rows}</details>')


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    base = Path(sys.argv[1])
    terms = load_glossary(sys.argv[2])

    n_i2h, i2h = read_js(base / 'dpd_i2h.js')
    n_en, ebts_en = read_js(base / 'dpd_ebts.js')
    n_ru, ebts_ru = read_js(base / 'ru' / 'dpd_ebts.js')

    # A run on files that already carry the glossary starts from DPD alone: a term removed or renamed in the sheet must
    # not stay behind
    for d in (ebts_en, ebts_ru):
        for k in [k for k in d if k.endswith(' (DG)')]:
            del d[k]
    for form in list(i2h):
        kept = [h for h in i2h[form] if not h.endswith(' (DG)')]
        if kept:
            i2h[form] = kept
        else:
            del i2h[form]

    by_base = {}   # lemma base -> the forms (i2h keys) whose headwords include it
    by_fam = {}    # (lemma base, homonym number) -> (its forms, its headwords)
    for form, headwords in i2h.items():
        for hw in headwords:
            by_base.setdefault(lemma_base(hw), set()).add(form)
            fs, hs = by_fam.setdefault((lemma_base(hw), homonym(hw)), (set(), set()))
            fs.add(form); hs.add(hw)
    fam_forms = lambda b, fams: set().union(*(by_fam[b, f][0] for f in fams)) if fams else by_base.get(b, set())

    # the forms are written the way the file writes them (DPD's export uses ṃ; the glossary may use either)
    nig = 'ṃ' if any('ṃ' in k for k in list(i2h)[:5000]) else 'ṁ'

    added = linked_forms = own_forms = with_link = images = 0
    # an image word -> the metaphors it is in, for the word's own entry (a click on vammika shows «adhivacana → kāya»,
    # on udakarahado every metaphor with a udakarahada); each metaphor gets the forms of all its image words, so the
    # Dictionary card (ddg-ui, dg-glossary.json) finds it the same way
    of_image = {}
    for t in terms:
        for m in t.get('metaphors') or []:
            line = (m['kind'], m['text'], t['name'], (t.get('ru') or '').split(',')[0].strip(),
                    (t.get('en') or '').split(',')[0].strip(), m.get('refs') or [])
            forms = set()
            # the part in brackets is the passage the image comes from - the meaning side (kammaṁ khettaṁ, viññāṇaṁ bījaṁ,
            # taṇhā sneho): its words are other terms, not the image; taṇhā under kamma's «khetta» was wrong (owner 2026-12-01)
            text = re.sub(r'\([^)]*\)', ' ', m['text'])
            for b in image_bases(text, i2h, ebts_en, nig, by_base):
                if b == norm(t['name']):
                    continue   # the word itself in its own metaphor (kāyo purisassa samuddo under kāya)
                d = of_image.setdefault(b, {'forms': set(), 'lines': [], 'fam': []})
                fam = WORD_HOMONYM.get((b, text))
                if line not in d['lines']:
                    d['lines'].append(line)
                    d['fam'].append(fam)   # the same order as the lines
                own = fam_forms(b, {fam} if fam is not None else None) | {b}   # the lemma too: the card is searched by it
                d['forms'] |= own
                forms |= {norm(f) for f in own if f}
            m['forms'] = sorted(forms)
    of_def = {}   # a word -> the definitions it is part of
    def_fam = {}  # its homonym in each of them, in the same order
    for t in terms:
        line = (t.get('kind') or '', t['name'], (t.get('ru') or '').split(',')[0].strip(), (t.get('en') or '').split(',')[0].strip(), t.get('links') or [])
        for b in image_bases(t.get('definition') or '', i2h, ebts_en, nig, by_base, DEF_POS):
            if b != norm(t['name']) and b not in DEF_FORMULA:
                of_def.setdefault(b, []).append(line)
                def_fam.setdefault(b, []).append(WORD_HOMONYM.get((b, t.get('definition') or '')))
    names = {(t.get('name') or '').strip() for t in terms}
    for t in terms:
        name = (t.get('name') or '').strip()
        if not name:
            continue
        ru, en = t.get('ru') or '', t.get('en') or t.get('ru') or ''
        links = [l.strip() for l in (t.get('links') or []) if l and l.strip()]
        key = f'{name} (DG)'
        # the term's homonym: sota «ear» is not the stream of taṇhā's «soto», nor on its forms (owner 2026-12-01)
        tb = norm(name)
        fams = term_homonyms(tb, en, by_fam, ebts_en) if tb in by_base else None
        img = of_image.get(tb, {})
        own = [l for l, f in zip(img.get('lines', []), img.get('fam', [])) if l[2] != name and (fams is None or f is None or f in fams)]
        dfs = [l for l, f in zip(of_def.get(tb, []), def_fam.get(tb, [])) if l[1] != name and (fams is None or f is None or f in fams)]
        ebts_en[key] = entry(en, links, 'en', t.get('kind') or '') + metaphors_html(t.get('assada'), 'en', ASSADA) + metaphors_html(t.get('metaphors'), 'en') + image_lines(own, 'en') + def_lines(dfs, 'en')
        ebts_ru[key] = entry(ru, links, 'ru', t.get('kind') or '') + metaphors_html(t.get('assada'), 'ru', ASSADA) + metaphors_html(t.get('metaphors'), 'ru') + image_lines(own, 'ru') + def_lines(dfs, 'ru')
        added += 1
        with_link += bool(links)
        forms = fam_forms(norm(name), fams) if norm(name) in by_base else set()
        if not forms:
            forms = {norm(name).replace('ṁ', nig)}
            own_forms += 1
        for form in forms:
            lst = i2h.setdefault(form, [])
            if key not in lst:
                lst.insert(0, key)
                linked_forms += 1

    # a word that is not a glossary term of its own but is in metaphors or definitions gets an entry of its own, first for its forms
    defs = 0
    nnames = {norm(n) for n in names}
    for img in dict.fromkeys(list(of_image) + list(of_def)):
        forms = (of_image.get(img) or {}).get('forms') or by_base.get(img, set())
        if img in nnames or not forms:
            continue
        key = f'{img} (DG)'
        lines = (of_image.get(img) or {}).get('lines', [])
        ebts_en[key] = image_lines(lines, 'en') + def_lines(of_def.get(img, []), 'en')
        ebts_ru[key] = image_lines(lines, 'ru') + def_lines(of_def.get(img, []), 'ru')
        images += bool(lines)
        defs += img in of_def
        for form in {f.replace('ṁ', nig) for f in forms if f}:
            # a form that is another word's own dictionary spelling is that word (āyasmā «venerable», not āya «income»
            # in the ablative: owner 2026-12-02 clicked āyasmā and got «āya → samajīvitā»; ahaṁ «I», not aha «day») when that
            # word is a pronoun or one of the frame words above. Not by the stem: DPD lists devāna, mātu, agginā as words too.
            if any(lemma_base(h) == norm(form) != img and (lemma_base(h) in DEF_FORMULA or ebts_en.get(h, '').startswith('pron.'))
                   for h in i2h.get(form, []) if not h.endswith(' (DG)')):
                continue
            # a glossary term's own spelling is that term, not another word: santi «peace» shows santi, not santa «calm»
            # too (owner 2026-12-02). The same word in another spelling stays (vedanā / vedana, saddhā / saddha).
            f0 = norm(form)
            if f0 in nnames and not (stem(f0).startswith(stem(img)) or stem(img).startswith(stem(f0))):
                continue
            lst = i2h.setdefault(form, [])
            if key not in lst:
                lst.insert(0, key)
    write_js(base / 'dpd_i2h.js', n_i2h, i2h)
    if sys.argv[2].endswith('.json'):
        # the glossary with each metaphor's image forms, for the Dictionary card (the job copies it to dg-glossary.json)
        data = json.loads(Path(sys.argv[2]).read_text(encoding='utf-8'))
        mf = {(t['name'], m['text']): m['forms'] for t in terms for m in t.get('metaphors') or []}
        for t in data.get('terms', []):
            for m in t.get('metaphors') or []:
                if mf.get((t.get('pali', ''), m['text'])):
                    m['forms'] = mf[(t.get('pali', ''), m['text'])]
        # the card shows the same as the reader from these: the labels, and each word's definitions it is part of (by its forms)
        data['labels'] = LABELS
        data['defOf'] = [{'forms': sorted({norm(f) for f in by_base.get(b, set()) | {b} if f}),
                          'of': [{'kind': k.removeprefix('special: '), 'pali': mn, 'ru': gr, 'en': ge, 'refs': [x.lstrip('/') for x in r[:1]]} for k, mn, gr, ge, r in lines]}
                         for b, lines in of_def.items()]
        Path(sys.argv[2]).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    write_js(base / 'dpd_ebts.js', n_en, ebts_en)
    write_js(base / 'ru' / 'dpd_ebts.js', n_ru, ebts_ru)
    print(f'DG glossary: {added} terms ({with_link} with a segment link), first in {linked_forms} forms, '
          f'{own_forms} terms without a DPD headword got their own form; {images} metaphor images got an entry of their own; '
          f'{len(of_def)} words show the definitions they are in ({defs} of them with an entry of their own)')


if __name__ == '__main__':
    main()
