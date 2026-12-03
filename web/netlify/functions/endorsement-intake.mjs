// Receives Candidate Endorsement Request form responses from the Google Sheet and saves them in the private database.
// The Sheet's script (handoff/endorsement-responses/google-sheet-script.gs) sends each new response here with a
// shared secret in the x-intake-secret header. The secret lives in Netlify (ENDORSEMENT_INTAKE_SECRET) and in the
// Sheet's script settings, never in the code. Without it, or with a wrong one, nothing is saved.
// Sending the same response twice is safe: it is saved once.
import {createHash, timingSafeEqual} from 'node:crypto'
import {json, fail, readJson, log, env} from '../lib/http.mjs'
import {db, dbReady} from '../lib/db.mjs'

const MAX_ROWS = 50
const MAX_QUESTIONS = 40
const MAX_QUESTION = 500
const MAX_ANSWER = 5000

const text = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max)
const digest = (s) => createHash('sha256').update(s).digest()
const sameSecret = (a, b) => timingSafeEqual(digest(a), digest(b))
const pick = (answers, re) => answers.find((x) => re.test(x.q) && x.a)?.a || ''

// One response from the Sheet, cleaned up and ready to save. Null when there is nothing to save.
export function shape(row) {
  const answers = (Array.isArray(row?.answers) ? row.answers : [])
    .slice(0, MAX_QUESTIONS)
    .map((x) => ({q: text(x?.q, MAX_QUESTION), a: text(x?.a, MAX_ANSWER)}))
    .filter((x) => x.q)
  if (!answers.some((x) => x.a)) return null
  const when = new Date(row?.submittedAt)
  const submitted = Number.isNaN(when.getTime()) ? null : when.toISOString()
  const key = createHash('sha256').update(JSON.stringify([submitted, answers])).digest('hex').slice(0, 40)
  return {
    source_key: key,
    submitted_at: submitted,
    candidate: pick(answers, /full name/i) || pick(answers, /candidate/i) || null,
    office: pick(answers, /office|position sought/i) || null,
    email: pick(answers, /e-?mail/i) || null,
    answers,
  }
}

export default async (req) => {
  const secret = env('ENDORSEMENT_INTAKE_SECRET')
  if (!secret || !dbReady()) return fail(503, 'Not switched on yet.')
  if (!sameSecret(req.headers.get('x-intake-secret') || '', secret)) {
    log('endorsement_intake.denied')
    return fail(401, 'Not allowed.')
  }
  let body
  try { body = await readJson(req, 300000) } catch { return fail(400, 'We could not read the request.') }
  if (!Array.isArray(body?.rows) || body.rows.length > MAX_ROWS) return fail(400, `Send between 0 and ${MAX_ROWS} responses at a time.`)
  const rows = body.rows.map(shape)
  let saved = 0
  let already = 0
  let skipped = 0
  try {
    for (const row of rows) {
      if (!row) { skipped++; continue }
      const {error} = await db().from('endorsement_requests').insert(row)
      if (!error) saved++
      else if (error.code === '23505') already++
      else throw new Error('database: ' + (error.message || error.code || 'unknown error'))
    }
  } catch (err) {
    log('endorsement_intake.failed', {message: err.message})
    return fail(502, 'We could not save that just now.', {saved, already, skipped})
  }
  log('endorsement_intake.ok', {saved, already, skipped})
  return json({ok: true, saved, already, skipped})
}

export const config = {path: '/api/endorsement/intake', method: 'POST', rateLimit: {windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain']}}
