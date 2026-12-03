// Endorsement request responses: the intake from the Google Sheet and the list the Studio reads.
// Uses the simulated Sanity and the local database. All people are made up.
import {startSite} from './site.mjs'

const site = await startSite()
const {origin, sql} = site
const STUDIO = 'https://sbwpc.sanity.studio'
const SECRET = 'test-intake-secret-0123456789'
let pass = 0, failed = 0
const ok = (name, cond, detail = '') => { cond ? pass++ : failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + detail}`) }

const intake = (body, secret = SECRET, raw) => fetch(origin + '/api/endorsement/intake', {method: 'POST', headers: {'content-type': 'application/json', ...(secret == null ? {} : {'x-intake-secret': secret})}, body: raw ?? JSON.stringify(body)})
const list = (token, headers = {origin: STUDIO}) => fetch(origin + '/api/endorsement/list', {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify({token})})

// The nine questions the real form asks, in order
const Q = ['Email Address', 'I would like to go through the endorsement process', "Candidate's Full Name", 'Phone Number', 'Website if any', 'Office/Position Sought (e.g., School Board, City Council)', 'Have you been endorsed by the SBWPC for this office before?', 'Please include District, City, or County', 'Election Date']
const response = (when, name, office, email = 'ana@example.org') => ({
  submittedAt: when,
  answers: Q.map((q, i) => ({q, a: [email, 'Please send me a questionnaire', name, '805-555-0100', '', office, 'No', 'Santa Barbara', '11/2/2027'][i]})),
})

console.log('== Intake from the Sheet ==')
let r = await intake({rows: []}, null)
ok('a call with no secret is refused', r.status === 401)
r = await intake({rows: []}, 'wrong-secret')
ok('a call with the wrong secret is refused', r.status === 401)
r = await intake({rows: [response('2026-12-01T17:22:05.000Z', 'Ana Test', 'City Council')]}, 'wrong-secret')
ok('nothing is saved after a refused call', (await sql('select count(*)::int as n from public.endorsement_requests'))[0].n === 0)
r = await intake({rows: []})
let out = await r.json()
ok('the right secret with no responses is a clean connection test', r.status === 200 && out.ok && out.saved === 0, JSON.stringify(out))

r = await intake({rows: [response('2026-12-01T17:22:05.000Z', 'Ana Test', 'City Council')]})
out = await r.json()
ok('a response is saved', r.status === 200 && out.saved === 1 && out.already === 0, JSON.stringify(out))
let row = (await sql('select * from public.endorsement_requests'))[0]
ok('the candidate, office and email are pulled out for the list', row.candidate === 'Ana Test' && row.office === 'City Council' && row.email === 'ana@example.org', JSON.stringify(row))
ok('every answer is kept, in order, with its question', row.answers.length === 9 && row.answers[2].q === "Candidate's Full Name" && row.answers[8].a === '11/2/2027')
ok('the time submitted is kept', new Date(row.submitted_at).toISOString() === '2026-12-01T17:22:05.000Z')

r = await intake({rows: [response('2026-12-01T17:22:05.000Z', 'Ana Test', 'City Council')]})
out = await r.json()
ok('sending the same response again saves it once', out.saved === 0 && out.already === 1 && (await sql('select count(*)::int as n from public.endorsement_requests'))[0].n === 1, JSON.stringify(out))
r = await intake({rows: [response('2026-12-01T17:22:05.000Z', 'Ana Test', 'School Board')]})
out = await r.json()
ok('a different response at the same second is a new response', out.saved === 1, JSON.stringify(out))

r = await intake({rows: [{submittedAt: '2026-12-02T01:00:00.000Z', answers: [{q: 'Email Address', a: ''}, {q: "Candidate's Full Name", a: '   '}]}, {answers: 'nope'}, null]})
out = await r.json()
ok('responses with nothing in them are skipped, not saved', r.status === 200 && out.saved === 0 && out.skipped === 3, JSON.stringify(out))
r = await intake({rows: [{submittedAt: 'not a date', answers: [{q: "Candidate's Full Name", a: 'Bea Test'}]}]})
out = await r.json()
row = (await sql(`select * from public.endorsement_requests where candidate = 'Bea Test'`))[0]
ok('an unreadable date is saved as no date', out.saved === 1 && row.submitted_at === null, JSON.stringify(row))
r = await intake({rows: [{submittedAt: '2026-12-03T01:00:00.000Z', answers: [{q: "Candidate's Full Name", a: 'x'.repeat(9000)}, {q: 'Q'.repeat(900), a: 'y'}]}]})
row = (await sql(`select * from public.endorsement_requests where candidate like 'xxxx%'`))[0]
ok('very long text is cut to a safe length', row && row.answers[0].a.length === 5000 && row.answers[1].q.length === 500, row ? row.answers.map((a) => a.a.length) : 'no row')

r = await intake({rows: Array.from({length: 51}, (_, i) => response('2026-12-04T00:00:00.000Z', 'Many ' + i, 'X'))})
ok('more than 50 responses in one call is refused', r.status === 400)
r = await intake(null, SECRET, '{not json')
ok('unreadable input is refused', r.status === 400)
r = await intake({rows: 'x'})
ok('input that is not a list is refused', r.status === 400)
r = await fetch(origin + '/api/endorsement/intake', {method: 'GET', headers: {'x-intake-secret': SECRET}})
ok('only POST is accepted', r.status === 405)

console.log('\n== Switched off ==')
process.env.ENDORSEMENT_INTAKE_SECRET = ''
r = await intake({rows: []}, 'anything')
ok('with no secret set in Netlify the intake answers "not switched on" and accepts nothing, even an empty secret', r.status === 503)
r = await intake({rows: []}, '')
ok('an empty secret never matches an empty setting', r.status === 503)
process.env.ENDORSEMENT_INTAKE_SECRET = SECRET

console.log('\n== The list in the Studio ==')
await sql('delete from public.endorsement_requests')
await intake({rows: [response('2026-11-20T18:00:00.000Z', 'Older Candidate', 'School Board'), response('2026-12-01T17:22:05.000Z', 'Newer Candidate', 'City Council'), {submittedAt: 'bad', answers: [{q: "Candidate's Full Name", a: 'Undated Candidate'}]}]})
r = await list('MEMBER-notadmin-0000000000000')
out = await r.json()
ok('a signed-in member of the Sanity project gets the list', r.status === 200 && out.ok && out.rows.length === 3, JSON.stringify(out).slice(0, 200))
ok('newest first, undated last', out.rows.map((x) => x.candidate).join(',') === 'Newer Candidate,Older Candidate,Undated Candidate', out.rows.map((x) => x.candidate).join(','))
ok('each entry carries its questions and answers', out.rows[0].answers.length === 9 && out.rows[0].answers[0].q === 'Email Address')
ok('the reply allows the Studio and only the Studio to read it', r.headers.get('access-control-allow-origin') === STUDIO)
r = await list('OUTSIDER-luke-000000000000000')
ok('a Sanity account outside the SBWPC project is refused', r.status === 403)
r = await list('NOT-A-REAL-SESSION-000000000')
ok('an unknown or expired Sanity session is refused', r.status === 401)
r = await list('short')
ok('a malformed token is refused', r.status === 401)
r = await list('MEMBER-luke-0000000000000000', {origin: 'https://evil.example'})
ok('a request from another website is refused', r.status === 403 && !r.headers.get('access-control-allow-origin'))
r = await list('MEMBER-luke-0000000000000000', {})
ok('a request with no origin is refused', r.status === 403)
r = await fetch(origin + '/api/endorsement/list', {method: 'OPTIONS', headers: {origin: STUDIO, 'access-control-request-method': 'POST'}})
ok('the browser pre-check from the Studio is answered', r.status === 204 && r.headers.get('access-control-allow-origin') === STUDIO)
const denied = JSON.stringify([await (await list('OUTSIDER-luke-000000000000000')).json(), await (await list('short')).json()])
ok('refusals say nothing about which check failed or what is stored', !/not_project|sanity_session|malformed|endorsement_requests|candidate/i.test(denied), denied)

await sql('alter table public.endorsement_requests rename to endorsement_requests_away')
r = await list('MEMBER-luke-0000000000000000')
ok('before the database file has been run the screen is told "not switched on", not a server error', r.status === 503 && (await r.json()).message === 'The responses list is not switched on yet.')
await sql('alter table public.endorsement_requests_away rename to endorsement_requests')

console.log('\n== The database keeps it private ==')
const shim = `http://localhost:54330/rest/v1/endorsement_requests?select=*`
let res = await fetch(shim, {headers: {apikey: 'public-anon-key'}})
ok('the public key cannot read the table', res.status >= 400, res.status)
res = await fetch(shim, {headers: {apikey: 'x', authorization: 'Bearer ' + ['h', Buffer.from(JSON.stringify({sub: '00000000-0000-0000-0000-000000000001', role: 'authenticated', email: 'luke@coolhandlook.com'})).toString('base64url'), 's'].join('.')}})
ok('a signed-in member-system admin cannot read the table either', res.status >= 400, res.status)
res = await fetch(shim.replace('?select=*', ''), {method: 'POST', headers: {apikey: 'public-anon-key', 'content-type': 'application/json'}, body: JSON.stringify({source_key: 'sneaky', answers: []})})
ok('the public key cannot write to it', res.status >= 400 && (await sql(`select count(*)::int as n from public.endorsement_requests where source_key = 'sneaky'`))[0].n === 0, res.status)

console.log(`\n${pass} passed, ${failed} failed`)
await site.close()
process.exit(failed ? 1 : 0)
