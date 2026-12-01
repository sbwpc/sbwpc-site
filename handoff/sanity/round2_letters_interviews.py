#!/usr/bin/env python3
"""SBWPC website edits, round 2 (12/1/26): legislator interviews and the letters library.

What it does
  1. Legislator interviews: creates (or rewrites) one page per interview under advocacy/legislator-interviews/
     (monique-limon, gregg-hart, salud-carbajal) from the three Word documents SBWPC sent
     (converted to Markdown in round2-source/), and adds a "Read the Interview" button to each card on
     the Legislator Interviews page.
  2. Letters library: uploads the H.R. 4176 letter PDF, creates the first "Letter to a legislator" document,
     and adds an "Automatic list" (Letters to legislators) section to the Letters and Statements page,
     right after the 2025 Advocacy Record.

The Studio needs the new "Letters to legislators" type (studio/schemas/documents.js) and the site needs the
Letters list (web/src/components/collections/Letters.astro). Deploy both before running this with --apply.

Safe by design
  - Dry run by default. Nothing is written without --apply.
  - Skips a page that has an unpublished draft (someone is mid-edit in the Studio).
  - Each patch checks the document's current revision, so a concurrent edit makes the write fail
    instead of being overwritten.
  - Safe to run twice: buttons and sections that are already in place are skipped, and a letter that already
    exists is never overwritten. The three interview pages ARE rewritten from round2-source/ on every run, so do not
    run it again after the client has edited those pages.
  - Everything goes in one transaction, so the site rebuilds once.

Usage
  python3 round2_letters_interviews.py                                 # dry run, no token needed
  SANITY_WRITE_TOKEN=xxxx python3 round2_letters_interviews.py         # dry run that also checks drafts
  SANITY_WRITE_TOKEN=xxxx python3 round2_letters_interviews.py --apply # writes

The token is a Sanity API token with Editor access (sanity.io/manage, project coo0nu6y, API, Tokens).
"""
import json, os, re, sys, urllib.error, urllib.parse, urllib.request, uuid

PROJECT, DATASET, API = 'coo0nu6y', 'production', 'v2024-01-01'
HOST = f'https://{PROJECT}.api.sanity.io/{API}'
TOKEN = os.environ.get('SANITY_WRITE_TOKEN', '')
APPLY = '--apply' in sys.argv
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'round2-source')

INTERVIEWS_PAGE = 'page-advocacy-legislator-interviews'
INTERVIEWS_SECTION = 'cedebb6e'  # the three cards
LETTERS_PAGE = 'page-take-action-letters-and-statements'
LETTERS_AFTER_SECTION = 'k08ebe56'  # 2025 Advocacy Record
BACK_URL = '/advocacy/legislator-interviews'

INTERVIEWS = [
    {
        'slug': 'monique-limon', 'card': '1ff8a7b5', 'file': 'monique-limon.md', 'skip': 2,
        'name': 'Monique Limón', 'office': 'California Senate President pro Tempore · District 21',
        'date': 'December 3, 2025', 'kicker': 'California State Senate \u00b7 Interviewed December 3, 2025',
        'body': ("Legislative and Advocacy Committee members Emily Zacarias and Amrita Salm met with the Senate President "
                 "pro Tempore for a look back at the year and ahead to 2026."),
        'seo': ("SBWPC's interview with California Senate President pro Tempore Monique Limón on mentoring, "
                "the state budget, federal policy, immigration and public advocacy."),
    },
    {
        'slug': 'gregg-hart', 'card': '96da2f59', 'file': 'gregg-hart.md', 'skip': 1,
        'name': 'Gregg Hart', 'office': 'California Assemblymember · District 37',
        'date': 'November 6, 2025', 'kicker': 'California State Assembly \u00b7 Interviewed November 6, 2025',
        'body': "Legislative & Advocacy Committee members Sue Derogatis and Anna DiStefano interviewed Assemblymember Hart.",
        'seo': ("SBWPC's interview with Assemblymember Gregg Hart on gender equity, the state budget, "
                "federal policy, offshore oil oversight and public information."),
    },
    {
        'slug': 'salud-carbajal', 'card': '4c5bde74', 'file': 'salud-carbajal.md', 'skip': 3,
        'name': 'Salud Carbajal', 'office': 'U.S. Representative · California District 24',
        'date': 'November 25, 2025', 'kicker': 'United States House of Representatives \u00b7 Interviewed November 25, 2025',
        'body': "SBWPC members Diana Villanueva, Lynn Carter and Jeannie Low met with Congressman Carbajal.",
        'seo': ("SBWPC's meeting with Congressman Salud Carbajal on congressional oversight, immigration enforcement, "
                "Vandenberg launches, Gaza, childcare, housing and voting rights."),
    },
]

# Plain typos in the Word documents. Everything else is left exactly as SBWPC wrote it.
TYPOS = [
    ('Villaneuva', 'Villanueva'),
    ('Gopvernment', 'Government'),
    ('an included humanitarian aid', 'and included humanitarian aid'),
    ('Marjorie Taylor Green', 'Marjorie Taylor Greene'),
    ('to the Congressmen the issue', 'to the Congressman the issue'),
    ('The bills would shift', 'The bill would shift'),
    ('(CCAAA) .', '(CCAAA).'),
    ('Republicans and Congress and seemingly', 'Republicans in Congress and seemingly'),
    ('Pro Tem Limon', 'Pro Tem Lim\u00f3n'),
    ('all hands-on deck', 'all hands on deck'),
    # The March 2024 Annex A entry stops mid-sentence in the Word file. Finished from the section topic.
    ('arguing such a pause would allow humanitarian aid to reach',
     'arguing such a pause would allow humanitarian aid to reach civilians in Gaza.'),
]

LETTER = {
    '_id': 'letter-hr-4176-no-secret-police-act',
    '_type': 'letter',
    'title': 'H.R. 4176 (Goldman) No Secret Police Act of 2025',
    'date': '2025-08-21',
    'billNumber': 'H.R. 4176',
    'level': 'Federal',
    'stance': 'Support',
    'recipient': 'Rep. Dan Goldman',
    'summary': ("SBWPC signs on as a supporter of the No Secret Police Act, which would require immigration and border "
                "enforcement agents to display insignia and identification, so communities can hold them accountable "
                "and keep their due process rights."),
    'officialUrl': 'https://www.congress.gov/bill/119th-congress/house-bill/4176',
}
LETTER_PDF = os.path.join(SRC, 'hr-4176-no-secret-police-act.pdf')

LETTERS_SECTION = {
    '_type': 'sectionCollection',
    '_key': 'ltrlib01',
    'eyebrow': '04 / Letters library',
    'heading': 'Read the letters',
    'intro': "The original letters SBWPC sends to elected officials, newest first. New letters are added here as they go out.",
    'collection': 'letters',
    'tone': 'white',
    'anchor': 'letters',
}

# ---------------------------------------------------------------- Portable Text helpers

def key():
    return uuid.uuid4().hex[:8]


def fix_text(t):
    t = t.replace('\\$', '$').replace('\\|', '|').replace('\\*', '*')
    t = re.sub(r'\^(\w+)\^', r'\1', t)                  # 50^th^ -> 50th
    t = re.sub(r'(?<=\w)---(?=\w)', ', ', t)            # do---alone---to -> do, alone, to
    t = t.replace(' --- ', ' - ').replace(' -- ', ' - ').replace('---', ' - ')
    t = re.sub(r'\[\^(\d+)\]', r'[\1]', t)              # footnote marker
    for a, b in TYPOS:
        t = t.replace(a, b)
    return re.sub(r'[ \t]+', ' ', t).strip()


def spans(text, base=None):
    """Turn **bold** and *italic* into Portable Text spans."""
    base = base or []
    out, pos = [], 0
    for m in re.finditer(r'\*\*(.+?)\*\*|\*(.+?)\*', text):
        if m.start() > pos:
            out.append({'_type': 'span', '_key': key(), 'text': text[pos:m.start()], 'marks': list(base)})
        marks = base + (['strong'] if m.group(1) is not None else ['em'])
        out.append({'_type': 'span', '_key': key(), 'text': m.group(1) or m.group(2), 'marks': marks})
        pos = m.end()
    if pos < len(text):
        out.append({'_type': 'span', '_key': key(), 'text': text[pos:], 'marks': list(base)})
    return [s for s in out if s['text']] or [{'_type': 'span', '_key': key(), 'text': '', 'marks': []}]


def block(text, style='normal', list_item=None, base=None):
    b = {'_type': 'block', '_key': key(), 'style': style, 'markDefs': [], 'children': spans(fix_text(text), base)}
    if list_item:
        b['listItem'] = list_item
        b['level'] = 1
    return b


def paragraphs(path):
    raw = open(path, encoding='utf-8').read().replace('\r', '')
    raw = re.sub(r'```\{=html\}\s*<!-- -->\s*```', '\n\n@@BREAK@@\n\n', raw)
    return [re.sub(r'\s*\n\s*', ' ', p).strip() for p in re.split(r'\n\s*\n', raw) if p.strip()]


def convert(spec):
    """Markdown from Word to (main_body, annex_title, annex_body)."""
    paras = paragraphs(os.path.join(SRC, spec['file']))[spec['skip']:]
    notes = {}
    flow = []
    for p in paras:
        m = re.match(r'^\[\^(\d+)\]:\s*(.*)$', p)
        if m:
            notes[int(m.group(1))] = m.group(2)
        else:
            flow.append(p)

    main, annex, annex_title, in_annex, after_break = [], [], None, False, False
    for p in flow:
        if p == '@@BREAK@@':
            after_break = True
            continue
        target = annex if in_annex else main
        if re.match(r'^\*\*Annex A\*\*$', p):
            in_annex = True
            continue
        if in_annex and annex_title is None and re.match(r'^\*\*.+\*\*$', p):
            annex_title = fix_text(p.strip('*')).replace('2024-5', '2024-2025')
            continue
        t = re.match(r'^\*\*(Topic \d+:)\s*(.*?)\*\*\s*(.*)$', p)
        if t:
            head, rest = f'{t.group(1)} {t.group(2)}'.strip(), t.group(3)
            more = re.match(r'^(and trying[^:]*):\s*(.*)$', rest)
            if more:
                head, rest = f'{head} {more.group(1)}', more.group(2)
            target.append(block(head.rstrip(': '), 'h3'))
            rest = rest.lstrip(': ').strip()
            if rest:
                target.append(block(rest))
            continue
        n = re.match(r'^(\d+)\)\s+(.*)$', p)
        if n:
            target.append(block(n.group(2), list_item='number'))
            continue
        if p.startswith('- '):
            target.append(block(p[2:].strip(), list_item=None if after_break else 'bullet'))
            after_break = False
            continue
        if in_annex and re.match(r'^(•\s*)?[A-Z][a-z]+ (\d{1,2}, )?\d{4} --- ', p):
            p = p.lstrip('• ').strip()
            date, rest = p.split(' --- ', 1)
            target.append(block(f'**{date}** - {rest}'))
            continue
        target.append(block(p))
    if notes:
        main.append(block('Notes', 'h4'))
        for i in sorted(notes):
            main.append(block(f'[{i}] {notes[i]}'))
    return main, annex_title, annex


def page_doc(spec):
    main, annex_title, annex = convert(spec)
    sections = [{'_type': 'sectionText', '_key': key(), 'eyebrow': 'The interview', 'tone': 'white', 'body': main}]
    if annex:
        sections.append({'_type': 'sectionText', '_key': key(), 'eyebrow': 'Annex A', 'heading': annex_title or 'Annex A',
                         'tone': 'cream', 'body': annex})
    return {
        '_id': f'page-advocacy-legislator-interviews-{spec["slug"]}',
        '_type': 'page',
        'title': f'Interview with {spec["name"]}',
        'path': f'advocacy/legislator-interviews/{spec["slug"]}',
        'hero': {
            '_type': 'hero',
            'eyebrow': 'Advocacy / Legislator Interviews',
            'heading': spec['name'],
            'subheading': spec['office'],
            'body': spec['body'],
            'badges': ['Legislator interview', spec['date']],
            'buttons': [{'_type': 'link', '_key': key(), 'label': 'All legislator interviews', 'url': BACK_URL, 'style': 'secondary'}],
            'tone': 'navy',
        },
        'sections': sections,
        'seo': {'_type': 'seo', 'title': f'Interview with {spec["name"]}', 'description': spec['seo']},
    }


# ---------------------------------------------------------------- Sanity API

def api(path, data=None, method=None, headers=None, raw=False):
    req = urllib.request.Request(HOST + path, data=data, method=method or ('POST' if data is not None else 'GET'))
    if TOKEN:
        req.add_header('Authorization', f'Bearer {TOKEN}')
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            body = r.read()
            return body if raw else json.loads(body)
    except urllib.error.HTTPError as e:
        sys.exit(f'Sanity said {e.code}: {e.read().decode()[:600]}')


def query(groq, **params):
    qs = {'query': groq, 'perspective': 'raw'}
    qs.update({f'${k}': json.dumps(v) for k, v in params.items()})
    return api('/data/query/' + DATASET + '?' + urllib.parse.urlencode(qs))['result']


def main():
    if APPLY and not TOKEN:
        sys.exit('Set SANITY_WRITE_TOKEN first.')
    ids = [INTERVIEWS_PAGE, LETTERS_PAGE] + [f'page-advocacy-legislator-interviews-{i["slug"]}' for i in INTERVIEWS] + [LETTER['_id']]
    docs = {d['_id']: d for d in query('*[_id in $ids || _id in $drafts]', ids=ids, drafts=['drafts.' + i for i in ids])}
    drafts = [i for i in ids if 'drafts.' + i in docs]
    for d in drafts:
        print(f'SKIP: {d} has an unpublished draft. Publish or discard it in the Studio, then run again.')

    mutations = []

    # 1. Interview pages (createOrReplace is safe to repeat)
    for spec in INTERVIEWS:
        doc = page_doc(spec)
        if 'drafts.' + doc['_id'] in docs:
            continue
        words = sum(len(s.get('text', '').split()) for sec in doc['sections'] for b in sec['body'] for s in b['children'])
        print(f'Page  /{doc["path"]}  ({words} words, {len(doc["sections"])} section(s))')
        mutations.append({'createOrReplace': doc})

    # 2. "Read the Interview" buttons on the cards
    iv = docs.get(INTERVIEWS_PAGE)
    if iv and INTERVIEWS_PAGE not in drafts:
        section = next(s for s in iv['sections'] if s['_key'] == INTERVIEWS_SECTION)
        for spec in INTERVIEWS:
            card = next(c for c in section['cards'] if c['_key'] == spec['card'])
            cardref = f'sections[_key=="{INTERVIEWS_SECTION}"].cards[_key=="{spec["card"]}"]'
            if card.get('kicker') != spec['kicker']:
                print(f'Card  {spec["name"]}: date line now says "{spec["kicker"]}" (was "{card.get("kicker")}")')
                mutations.append({'patch': {'id': INTERVIEWS_PAGE, 'ifRevisionID': iv['_rev'], 'set': {cardref + '.kicker': spec['kicker']}}})
            details = card.get('details', [])
            published = next((d for d in details if d.get('label') == 'Published'), None)
            if published and not any(d.get('label') == 'Interviewed' for d in details):
                # The people-card layout shows "details" rows (not the kicker), so this is the row visitors see.
                print(f'Card  {spec["name"]}: add "Interviewed {spec["date"]}" row above Published')
                stat = {'_type': 'stat', '_key': key(), 'label': 'Interviewed', 'value': spec['date']}
                mutations.append({'patch': {'id': INTERVIEWS_PAGE, 'ifRevisionID': iv['_rev'],
                                            'insert': {'before': cardref + f'.details[_key=="{published["_key"]}"]', 'items': [stat]}}})
            if any(l.get('label') == 'Read the Interview' for l in card.get('links', [])):
                print(f'Card  {spec["name"]}: button already there, skipped')
                continue
            link = {'_type': 'link', '_key': key(), 'label': 'Read the Interview', 'style': 'primary',
                    'url': f'{BACK_URL}/{spec["slug"]}'}
            ref = f'sections[_key=="{INTERVIEWS_SECTION}"].cards[_key=="{spec["card"]}"].links[0]'
            print(f'Card  {spec["name"]}: add "Read the Interview" button')
            mutations.append({'patch': {'id': INTERVIEWS_PAGE, 'ifRevisionID': iv['_rev'], 'insert': {'before': ref, 'items': [link]}}})

    # 3. First letter + its PDF
    if LETTER['_id'] not in drafts:
        if APPLY:
            with open(LETTER_PDF, 'rb') as f:
                up = api(f'/assets/files/{DATASET}?filename=SBWPC-letter-HR-4176-No-Secret-Police-Act.pdf', f.read(),
                         headers={'Content-Type': 'application/pdf'})
            asset = up['document']['_id']
        else:
            asset = 'file-DRYRUN-pdf'
        letter = dict(LETTER, pdf={'_type': 'file', 'asset': {'_type': 'reference', '_ref': asset}})
        print(f'Letter {LETTER["title"]} (PDF {asset})' + ('  already exists, kept as is' if LETTER['_id'] in docs else ''))
        mutations.append({'createIfNotExists': letter})

    # 4. The automatic list on the Letters and Statements page
    lp = docs.get(LETTERS_PAGE)
    if lp and LETTERS_PAGE not in drafts:
        if any(s.get('collection') == 'letters' for s in lp['sections']):
            print('Letters page: list already there, skipped')
        else:
            print('Letters page: add the Letters to legislators list after the 2025 Advocacy Record')
            ref = f'sections[_key=="{LETTERS_AFTER_SECTION}"]'
            mutations.append({'patch': {'id': LETTERS_PAGE, 'ifRevisionID': lp['_rev'], 'insert': {'after': ref, 'items': [LETTERS_SECTION]}}})

    if not APPLY:
        print(f'\nDry run only. {len(mutations)} change(s) planned. Add --apply to write them.')
        return
    if not mutations:
        print('Nothing to do.')
        return
    res = api(f'/data/mutate/{DATASET}?returnIds=true', json.dumps({'mutations': mutations}).encode(),
              headers={'Content-Type': 'application/json'})
    print(f'Done. {len(res.get("results", []))} change(s) written in one transaction.')


if __name__ == '__main__':
    main()
