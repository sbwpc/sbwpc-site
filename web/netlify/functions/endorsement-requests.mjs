// The "Endorsement requests" screen in the Sanity Studio reads its list from here.
// Only a signed-in member of the SBWPC Sanity project gets the list, and only when the call comes from our
// own Studio. The responses are kept in the private member database, never in the public Sanity dataset.
import {json, fail, readJson, log} from '../lib/http.mjs'
import {db, dbReady, must} from '../lib/db.mjs'
import {studioOrigin, cors, withCors, projectMember} from '../lib/studio-auth.mjs'

const SIGN_IN = 'Your Studio sign-in is out of date. Sign out of the Studio, sign in again, and reload this screen.'

export default async (req) => {
  const origin = studioOrigin(req)
  if (!origin) return fail(403, 'This request did not come from the Sanity Studio.')
  if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors(origin)})
  const reply = (res) => withCors(res, origin)
  if (!dbReady()) return reply(fail(503, 'The responses list is not switched on yet.'))
  let body
  try { body = await readJson(req, 4000) } catch { return reply(fail(400, 'We could not read the request.')) }
  try {
    const who = await projectMember(String(body.token || '').trim())
    if (!who.ok) {
      log('endorsement_requests.denied', {why: who.why})
      return reply(fail(who.status, who.status === 401 ? SIGN_IN : 'This Sanity account cannot see endorsement requests.'))
    }
    const rows = await must(
      db()
        .from('endorsement_requests')
        .select('id, submitted_at, received_at, candidate, office, email, answers')
        .order('submitted_at', {ascending: false, nullsFirst: false})
        .order('received_at', {ascending: false})
        .limit(500),
    )
    log('endorsement_requests.ok', {count: rows.length})
    return reply(json({ok: true, rows}))
  } catch (err) {
    log('endorsement_requests.failed', {message: err.message})
    // The database file for this screen has not been run yet
    if (/could not find the table|does not exist/i.test(err.message)) return reply(fail(503, 'The responses list is not switched on yet.'))
    return reply(fail(502, 'We could not load the requests just now. Try again in a minute.'))
  }
}

export const config = {path: '/api/endorsement/list', method: ['POST', 'OPTIONS'], rateLimit: {windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain']}}
