// Shared by the server functions the Sanity Studio calls from the browser.
// The Studio sends the person's own Sanity session token. We ask Sanity who it belongs to and check that
// person is a member of the SBWPC Sanity project. The token is never stored or logged.
import {env} from './http.mjs'

const API = '2021-06-07'
const ALLOWED = new Set(['https://sbwpc.sanity.studio', 'http://localhost:3333'])
const base = () => env('SANITY_API_BASE') || 'https://api.sanity.io'
const projectId = () => env('SANITY_PROJECT_ID') || 'coo0nu6y'

// The calling Studio's address if it is one of ours, otherwise an empty string
export const studioOrigin = (req) => {
  const origin = req.headers.get('origin') || ''
  return ALLOWED.has(origin) ? origin : ''
}

export const cors = (origin) => ({
  'access-control-allow-origin': origin,
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '600',
  vary: 'origin',
})

export const withCors = (res, origin) => {
  const headers = new Headers(res.headers)
  for (const [k, v] of Object.entries(cors(origin))) headers.set(k, v)
  return new Response(res.body, {status: res.status, headers})
}

const sanity = (path, token) => fetch(`${base()}/v${API}${path}`, {headers: {authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(8000)})

// {ok: true, email} for a signed-in member of the SBWPC Sanity project, otherwise {ok: false, status, why}
export async function projectMember(token) {
  if (token.length < 20 || /\s/.test(token)) return {ok: false, status: 401, why: 'malformed_token'}
  const me = await sanity('/users/me', token)
  if (!me.ok) return {ok: false, status: 401, why: 'sanity_session'}
  const who = await me.json()
  const proj = await sanity(`/projects/${encodeURIComponent(projectId())}`, token)
  if (!proj.ok) return {ok: false, status: 403, why: 'not_project_member'}
  return {ok: true, email: String(who.email || '').toLowerCase()}
}
