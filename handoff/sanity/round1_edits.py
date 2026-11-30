#!/usr/bin/env python3
"""SBWPC website edits, round 1 (11/30/26): the content changes that live in Sanity.

The code side of round 1 (board email pop-up fix, editable footer blurb, the Archived switch)
ships in the website code and must be deployed first. This script then changes the content.

What it does
  1. Site settings: fills in the new About SBWPC footer blurb; moves Letters and Statements from the
     Take Action menu to the Advocacy menu; removes Serve on a Board from the Get Involved menu.
  2. Positions page: the top button now jumps to the Our Position Papers section.
  3. Endorsements: moves Laura Capps, Melinda Greene and Kyle Slattery to the 2026 General list
     (Santa Barbara County, listed first) and deletes the three No Endorsement cards
     (City of Santa Barbara Mayor, City Council District 4, SBCC Trustee Area 7).
  4. Campaign finance page: replaces the Mayor and Council candidate filing sections with six cards that
     link to the official public portals.
  5. Archives seven pages (the Archived switch): News, Explainers, Election Center, Governor's Race,
     Candidate Forums, Civic Action Center, Past Elections. Nothing is deleted.
  6. Board of Directors: each pop-up emails the member's own @sbwpc.org address.
  7. Photos: legislator interviews page, Cosmopolitics 2026 page and Contact page (see PHOTOS below).

Safe by design
  - Dry run by default. Nothing is written without --apply.
  - Skips any page, setting or endorsement that has an unpublished draft (someone is mid-edit in the Studio) and
    says so. Publish or discard that draft, then run the script again.
  - Board members with a draft still get their email: it is set on the live record and on the draft, and nothing
    else in the draft is touched, so nobody's unpublished edits are lost.
  - Each change checks the document's current revision, so a concurrent edit makes the write fail
    instead of being overwritten.
  - Safe to run twice: changes that are already in place are skipped.
  - Everything goes in one transaction, so the site rebuilds once.

Usage
  python3 round1_edits.py                                  # dry run, shows the plan (no token needed)
  SANITY_WRITE_TOKEN=xxxx python3 round1_edits.py          # dry run that also checks for drafts
  SANITY_WRITE_TOKEN=xxxx python3 round1_edits.py --apply  # writes
  python3 round1_edits.py --write-test-data out.json       # patched copy of the dataset for local site tests

The token is a Sanity API token with Editor access (sanity.io/manage, project coo0nu6y, API, Tokens).
"""
import copy, json, mimetypes, os, sys, urllib.error, urllib.parse, urllib.request, uuid

PROJECT, DATASET, API = 'coo0nu6y', 'production', 'v2024-01-01'
HOST = f'https://{PROJECT}.api.sanity.io/{API}'
TOKEN = os.environ.get('SANITY_WRITE_TOKEN', '')
APPLY = '--apply' in sys.argv


def arg(name, default=None):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


IMAGES = arg('--images', '/Volumes/RAID/SBWPC org')
TEST_OUT = arg('--write-test-data')

# ---------------------------------------------------------------- wording and data

FOOTER_ABOUT = (
    "Founded in 1987, the Santa Barbara Women's Political Committee (SBWPC) is a non-partisan, feminist "
    "political action committee serving Santa Barbara County, California. We endorse candidates and ballot "
    "measures that support gender, race and LGBTQ+ equality, help women prepare to run for office, and "
    "advocate on local and state policy."
)

# Pages that go to Archived pages. Past Elections goes with the three county candidates moving first.
ARCHIVE = [
    'page-news',
    'page-advocacy-explainers',
    'page-elections',
    'page-elections-governors-race',
    'page-elections-candidate-forums',
    'page-take-action',
    'page-elections-past',
]

# Board emails, from handoff/sbwpc-email-accounts.csv (the Nov 13 list). Vicki Allen is not on that list, so her
# address is left alone until someone confirms she has one.
BOARD_EMAILS = {
    'Christina Pizarro': 'christina@sbwpc.org',
    'Denise Ellis': 'denise@sbwpc.org',
    'Marisol Alarcon': 'marisol@sbwpc.org',
    'Lisa Guravitz': 'lisa@sbwpc.org',
    'Rachel Aarons': 'rachel@sbwpc.org',
    'Els Andersen': 'els@sbwpc.org',
    'ej Borah': 'ej@sbwpc.org',
    'Lynn Carter': 'lynn@sbwpc.org',
    'Elsa Granados': 'elsa@sbwpc.org',
    'Sandy Kievman': 'sandy@sbwpc.org',
    'Elizabeth Owen': 'liz@sbwpc.org',
    'Yolanda Perez': 'yolanda@sbwpc.org',
    'Cherry Stockton': 'cherry@sbwpc.org',
    'Pam Flynt Tambo': 'pam@sbwpc.org',
    'Diana Villanueva': 'diana@sbwpc.org',
}

MOVE_TO_GENERAL = [('Laura Capps', 1), ('Melinda Greene', 2), ('Kyle Slattery', 3)]
DELETE_NO_ENDORSEMENT = [
    ('City of Santa Barbara', 'Mayor'),
    ('City of Santa Barbara', 'City Council District 4'),
    ('Santa Barbara City College', 'Trustee Area 7'),
]

PORTALS = [
    ('County of Santa Barbara', 'County', 'Candidate and committee filings for Santa Barbara County offices and measures.',
     'Open the County portal', 'https://www.southtechhosting.com/SantaBarbaraCounty/CampaignDocsWebRetrieval/'),
    ('State of California', 'State', 'Filings for statewide candidates, ballot measures and committees, through Cal-Access.',
     'Open Cal-Access', 'https://cal-access.sos.ca.gov/Campaign/'),
    ('City of Santa Barbara', 'City', 'Filings for City of Santa Barbara candidates and committees, through NetFile.',
     'Open the NetFile portal', 'https://netfile.com/public/csb/campaign'),
    ('City of Goleta', 'City', 'Filings for City of Goleta candidates and committees, through NetFile.',
     'Open the NetFile portal', 'https://netfile.com/public/GOL/campaign'),
    ('City of Carpinteria', 'City', 'Filings for City of Carpinteria candidates and committees.',
     'Open the City portal', 'https://www.southtechhosting.com/CarpinteriaCity/CampaignDocsWebRetrieval/'),
    ('Federal', 'Federal', 'Federal candidate, committee and campaign finance data from the Federal Election Commission.',
     'Open FEC data', 'https://www.fec.gov/data/'),
]

# Photos. 'file' is looked up in --images. Each entry says which document and which image slot to change.
#   path 'hero.image' replaces the page header photo.  mode 'logomark' removes the photo so the SBWPC logo mark shows.
PHOTOS = [
    {'doc': 'page-advocacy-legislator-interviews', 'path': 'hero.image', 'file': 'Young Democrats.jpeg',
     'alt': 'Salud Carbajal with a group of young women in front of the U.S. Supreme Court'},
    {'doc': 'event-cosmopolitics-2026', 'path': 'hero.image', 'file': 'SBWPC-2026-Cosmopolitics-Fiona-Ma.jpg',
     'alt': 'Fiona Ma speaking with guests at Cosmopolitics 2026'},
    {'doc': 'page-contact', 'path': 'hero.image', 'file': 'Hannah Beth Jackson.png', 'fit': 'contain',
     'alt': 'Hannah-Beth Jackson in a Wonder Woman shirt and red cape, flexing her arm'},
]

# ---------------------------------------------------------------- plumbing


def key():
    return uuid.uuid4().hex[:12]


def http(method, url, body=None, headers=None, auth=True):
    req = urllib.request.Request(url, data=body, method=method)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    if auth and TOKEN:
        req.add_header('Authorization', 'Bearer ' + TOKEN)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise SystemExit(f'Sanity said {e.code}: {e.read().decode()[:600]}')


def query(groq, raw=False, **params):
    q = {'query': groq}
    for k, v in params.items():
        q['$' + k] = json.dumps(v)
    # Published documents only, unless raw is asked for. With a token the API would otherwise hand back drafts too,
    # and the script would edit someone's unpublished work.
    q['perspective'] = 'raw' if raw else 'published'
    return http('GET', f'{HOST}/data/query/{DATASET}?' + urllib.parse.urlencode(q), auth=raw or bool(TOKEN))['result']


report = []  # (status, text)


def note(status, text):
    report.append((status, text))


def drafts_exist(ids):
    if not TOKEN:
        return set()
    found = query('*[_id in $ids]._id', raw=True, ids=['drafts.' + i for i in ids])
    return {d.replace('drafts.', '') for d in found}


# ---------------------------------------------------------------- the edits (each takes a document dict and returns the new one)


def photo_done(d, ph):
    cur = d
    for part in ph['path'].split('.'):
        cur = (cur or {}).get(part)
    return bool(cur) and cur.get('alt') == ph['alt']


def edit_settings(d):
    d['footerAbout'] = FOOTER_ABOUT
    nav = d.get('nav', [])
    take = next((n for n in nav if n.get('label') == 'Take Action'), None)
    adv = next((n for n in nav if n.get('label') == 'Advocacy'), None)
    inv = next((n for n in nav if n.get('label') == 'Get Involved'), None)
    letters_url = '/take-action/letters-and-statements'
    if take and adv:
        moved = [c for c in take.get('children', []) if c.get('url') == letters_url]
        if moved:
            take['children'] = [c for c in take['children'] if c.get('url') != letters_url]
        if not any(c.get('url') == letters_url for c in adv.get('children', [])):
            adv.setdefault('children', []).append({'_key': key(), '_type': 'link', 'label': 'Letters and Statements', 'url': letters_url})
    if inv:
        inv['children'] = [c for c in inv.get('children', []) if c.get('url') != '/take-action/boards-and-commissions']
    return d


def edit_positions(d):
    for b in d.get('hero', {}).get('buttons', []):
        if b.get('url') == '#position-papers':
            b['url'] = '#position-library'  # the "Our Position Papers" section; #position-papers is the policy approach section
    return d


def edit_campaign_finance(d):
    drop = {'6aaa0402', 'd88ed256', 'a6cfac0f', 'd67ce2cf'}  # Mayor, Council 4, 5 and 6 candidate filings
    secs = d.get('sections', [])
    if any(s.get('anchor') == 'filings' and s.get('heading') == 'Find candidate filings' for s in secs):
        return d
    keep = [s for s in secs if s['_key'] not in drop]
    if len(keep) == len(secs):
        return d
    cards = [
        {'_key': key(), '_type': 'card', 'title': t, 'kicker': k, 'body': b,
         'links': [{'_key': key(), '_type': 'link', 'label': lab, 'style': 'primary', 'url': url}]}
        for t, k, b, lab, url in PORTALS
    ]
    new = {'_key': key(), '_type': 'sectionCards', 'anchor': 'filings', 'eyebrow': 'Official public portals',
           'heading': 'Find candidate filings',
           'intro': 'Each jurisdiction keeps its own public record. Choose where the race is held to see its current filings.',
           'columns': 3, 'tone': 'white', 'variant': 'bordered', 'cards': cards}
    d['sections'] = [new] + keep
    return d


# ---------------------------------------------------------------- build the plan


def main():
    ops = []  # (doc id, new doc) for published documents to patch
    deletes = []  # ids to delete
    assets = {}  # photo index -> asset id (filled on apply)

    ids = ['siteSettings', 'page-about-positions', 'page-elections-campaign-finance'] + ARCHIVE + [p['doc'] for p in PHOTOS]
    docs = {d['_id']: d for d in query('*[_id in $ids]', ids=ids)}
    people = query('*[_type == "person"]')
    endorse = query('*[_type == "endorsement"]')
    everything = query('*[!(_type match "system.*") && !(_type match "sanity.*")]') if TEST_OUT else None

    touched = set(ids) | {p['_id'] for p in people} | {e['_id'] for e in endorse}
    blocked = drafts_exist(sorted(touched))
    for b in sorted(blocked):
        if b.startswith('person-'):
            note('DRAFT', f'{b} has an unpublished draft. Only the email is set, on both the live record and the draft. Nothing else in the draft is touched.')
        else:
            note('SKIPPED', f'{b} has an unpublished draft in the Studio. Publish or discard the draft, then run this again.')
    if not TOKEN:
        note('NOTE', 'No token set, so unpublished drafts were not checked. Set SANITY_WRITE_TOKEN to check them.')

    person_drafts = {}
    if TOKEN and blocked:
        for d in query('*[_id in $ids]', raw=True, ids=['drafts.' + i for i in sorted(blocked) if i.startswith('person-')]):
            person_drafts[d['_id'].replace('drafts.', '', 1)] = d

    def plan(doc_id, fn, label):
        d = docs.get(doc_id)
        if not d:
            note('MISSING', f'{doc_id} not found ({label})')
            return None
        if doc_id in blocked:
            return None
        new = fn(copy.deepcopy(d))
        if new != d:
            ops.append((doc_id, d, new))
            note('CHANGE', label)
        else:
            note('ALREADY', f'{label} (nothing to do)')
        return new

    # 1-4
    plan('siteSettings', edit_settings, 'Site settings: footer blurb, Letters and Statements moved to Advocacy, Serve on a Board removed from Get Involved')
    plan('page-about-positions', edit_positions, 'Positions page: top button jumps to Our Position Papers')
    plan('page-elections-campaign-finance', edit_campaign_finance, 'Campaign finance page: candidate filing sections replaced by six official portal cards')

    # endorsements
    for name, order in MOVE_TO_GENERAL:
        e = next((x for x in endorse if x.get('candidate') == name), None)
        if not e:
            note('MISSING', f'Endorsement for {name} not found')
        elif e['_id'] in blocked:
            continue
        elif e.get('election') == '2026 General' and e.get('order') == order:
            note('ALREADY', f'{name} is already on the 2026 General list')
        else:
            n = copy.deepcopy(e)
            n['election'], n['order'] = '2026 General', order
            ops.append((e['_id'], e, n))
            note('CHANGE', f'Endorsements: {name} moves to 2026 General, {e.get("jurisdiction")}, listed first')
    for jur, office in DELETE_NO_ENDORSEMENT:
        e = next((x for x in endorse if x.get('election') == '2026 General' and x.get('jurisdiction') == jur and x.get('office') == office
                  and x.get('decision') == 'No Endorsement'), None)
        if not e:
            note('ALREADY', f'No Endorsement card for {jur} {office} is already gone')
        elif e['_id'] in blocked:
            continue
        else:
            deletes.append(e['_id'])
            note('DELETE', f'Endorsements: delete the No Endorsement card for {jur}, {office}')

    # archive
    for i in ARCHIVE:
        def arch(d):
            d['archived'] = True
            return d
        plan(i, arch, f'Archive page: {docs[i]["title"]} (/{docs[i].get("path")}/)' if i in docs else i)

    # board emails
    for p in people:
        want = BOARD_EMAILS.get(p.get('name'))
        if not want:
            if p.get('email') == 'info@sbwpc.org':
                note('LEFT', f'Board: {p["name"]} is not on the email list, still uses info@sbwpc.org. Confirm an address, then add them to BOARD_EMAILS.')
            continue
        changed = False
        if p.get('email') != want:
            n = copy.deepcopy(p)
            n['email'] = want
            ops.append((p['_id'], p, n))
            changed = True
        dr = person_drafts.get(p['_id'])
        if dr is not None and dr.get('email') != want:
            nd = copy.deepcopy(dr)
            nd['email'] = want
            ops.append((dr['_id'], dr, nd))
            changed = True
        if changed:
            note('CHANGE', f'Board: {p["name"]} pop-up emails {want}' + (' (also set on the unpublished draft)' if dr is not None else ''))

    # photos
    for ph in PHOTOS:
        d = docs.get(ph['doc'])
        if not d or ph['doc'] in blocked:
            continue
        path = os.path.join(IMAGES, ph['file'])
        if photo_done(d, ph):
            note('ALREADY', f'Photo: {d["title"]} header already has {ph["file"]}')
            continue
        if not os.path.exists(path):
            note('MISSING', f'Photo file not found: {path}')
            continue
        note('CHANGE', f'Photo: {d["title"]} header gets {ph["file"]}')

    # ---- show the plan
    print('\nSBWPC round 1: content plan')
    print('-' * 60)
    for status, text in report:
        print(f'{status:8} {text}')
    print('-' * 60)

    if TEST_OUT:
        out = {d['_id']: d for d in everything}
        for i, _, n in ops:
            out[i] = n
        for i in deletes:
            out.pop(i, None)
        for ph in PHOTOS:
            d = out.get(ph['doc'])
            if d and os.path.exists(os.path.join(IMAGES, ph['file'])):
                set_image(d, ph['path'], {'_type': 'imageWithAlt', 'alt': ph['alt'], '_sanity_asset': f'image@file://./images/{ph["file"]}'}, ph)
        json.dump(list(out.values()), open(TEST_OUT, 'w'))
        print(f'Wrote patched copy of the dataset to {TEST_OUT}')
        return

    if not APPLY:
        print('Dry run only. Add --apply to write these changes.')
        return
    if not TOKEN:
        raise SystemExit('Set SANITY_WRITE_TOKEN to apply.')

    # upload photos, then build one transaction
    muts = []
    for ph in PHOTOS:
        d = docs.get(ph['doc'])
        path = os.path.join(IMAGES, ph['file'])
        if not d or ph['doc'] in blocked or not os.path.exists(path) or photo_done(d, ph):
            continue
        ctype = mimetypes.guess_type(path)[0] or 'application/octet-stream'
        up = http('POST', f'{HOST}/assets/images/{DATASET}?filename=' + urllib.parse.quote(ph['file']),
                  body=open(path, 'rb').read(), headers={'Content-Type': ctype})
        asset_id = up['document']['_id']
        print(f'Uploaded {ph["file"]} -> {asset_id}')
        # photo edits go on top of whatever else is planned for the same document
        base = next((n for i, _, n in ops if i == ph['doc']), None)
        if base is None:
            base = copy.deepcopy(d)
            ops.append((ph['doc'], d, base))
        set_image(base, ph['path'], {'_type': 'imageWithAlt', 'alt': ph['alt'], 'asset': {'_type': 'reference', '_ref': asset_id}}, ph)
    for i, old, new in ops:
        sets = {k: v for k, v in new.items() if k not in ('_rev', '_updatedAt') and old.get(k) != v}
        unsets = [k for k in old if k not in new and not k.startswith('_')]
        patch = {'id': i, 'ifRevisionID': old['_rev']}
        if sets:
            patch['set'] = sets
        if unsets:
            patch['unset'] = unsets
        muts.append({'patch': patch})
    for i in deletes:
        muts.append({'delete': {'id': i}})
    if not muts:
        print('Nothing to write.')
        return
    res = http('POST', f'{HOST}/data/mutate/{DATASET}?returnIds=true', body=json.dumps({'mutations': muts}).encode(), headers={'Content-Type': 'application/json'})
    print(f'Done: {len(res.get("results", []))} changes written in one transaction ({res.get("transactionId")}).')
    print('The site rebuilds once from the Sanity webhook (about a minute).')


def set_image(doc, path, image, ph):
    """Put an image at hero.image. fit 'contain' shows the whole photo instead of cropping it."""
    a, b = path.split('.')
    doc.setdefault(a, {})
    old = doc[a].get(b) or {}
    if old.get('hotspot'):
        image['hotspot'], image['crop'] = old['hotspot'], old.get('crop')
    doc[a][b] = image
    if ph.get('fit'):
        doc[a]['imageFit'] = ph['fit']


if __name__ == '__main__':
    main()
