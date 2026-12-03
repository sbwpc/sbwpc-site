// Logic for the "Waiting to publish" screen: find every entry with a draft, check each one
// the way the normal Publish button does, and publish a chosen set in one all-or-nothing step.
// No React and no Studio imports here, so a test can run it on its own.

const DRAFTS = 'drafts.'

export const publishedId = (id) => (String(id).startsWith(DRAFTS) ? String(id).slice(DRAFTS.length) : String(id))

// ---------- Is the draft any different from what is live? ----------
const SYSTEM = new Set(['_id', '_rev', '_updatedAt', '_createdAt'])
const content = (doc) => Object.fromEntries(Object.entries(doc).filter(([k]) => !SYSTEM.has(k)))
const stable = (v) =>
  Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${stable(v[k])}`)
          .join(',')}}`
      : JSON.stringify(v)

// True when the draft says exactly what the live entry already says (an edit that was undone).
export const sameAsLive = (draft, live) => Boolean(live) && stable(content(draft)) === stable(content(live))

const titleOf = (doc) => {
  for (const k of ['title', 'name', 'candidate', 'office']) {
    if (typeof doc[k] === 'string' && doc[k].trim()) return doc[k].trim()
  }
  return ''
}

// ---------- Read ----------
// Every draft of the given entry types, newest edit first, with the live copy beside it.
export async function loadWaiting(client, types) {
  const raw = client.withConfig({perspective: 'raw', useCdn: false})
  const drafts = await raw.fetch('*[_id in path("drafts.**") && _type in $types]', {types})
  const live = drafts.length ? await raw.fetch('*[_id in $ids]', {ids: drafts.map((d) => publishedId(d._id))}) : []
  const liveById = new Map(live.map((d) => [d._id, d]))
  return drafts
    .map((draft) => {
      const id = publishedId(draft._id)
      const copy = liveById.get(id) || null
      return {
        id,
        draftId: draft._id,
        type: draft._type,
        title: titleOf(draft),
        path: typeof draft.path === 'string' ? draft.path : '',
        updatedAt: draft._updatedAt,
        isNew: !copy,
        unchanged: sameAsLive(draft, copy),
        draft,
        live: copy,
        problems: null, // filled in by checkRows
      }
    })
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
}

// ---------- Check ----------
// validate(draft, willExist) resolves to a list of problems: [{path, message}]. An empty list means ready.
// Results are remembered per draft revision, so a draft is only checked again after it is edited.
// A check that fails or takes too long blocks only its own row, and is not remembered, so Refresh tries it again.
// onRow(result) is called as each row finishes, so the screen can fill in one entry at a time.
export const SLOW_CHECK = 'This took too long to check. Open it and use its own Publish button.'
export const FAILED_CHECK = 'This could not be checked. Open it and use its own Publish button.'

const withTimeout = (promise, ms) => {
  let timer
  const slow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('slow')), ms) })
  return Promise.race([promise, slow]).finally(() => clearTimeout(timer))
}

export async function checkRows(rows, validate, {willExist, cache, onRow, timeoutMs = 60000} = {}) {
  const exists = willExist || new Set(rows.map((r) => r.id))
  const out = new Array(rows.length)
  let next = 0
  const worker = async () => {
    while (next < rows.length) {
      const i = next++
      const row = rows[i]
      const key = `${row.draftId}:${row.draft._rev}`
      let problems = cache?.get(key)
      if (!problems) {
        try {
          problems = await withTimeout(Promise.resolve().then(() => validate(row.draft, exists)), timeoutMs)
          cache?.set(key, problems)
        } catch (err) {
          problems = [{path: '', message: err?.message === 'slow' ? SLOW_CHECK : FAILED_CHECK}]
        }
      }
      out[i] = {...row, problems}
      try { onRow?.(out[i]) } catch { /* a screen update must never stop the checks */ }
    }
  }
  await Promise.all(Array.from({length: Math.min(3, rows.length)}, worker))
  return out
}

// ---------- Publish ----------
// One transaction: either every chosen entry goes live or none does.
// The guard on each draft makes the whole batch fail if the draft was edited after we read it.
export function buildTransaction(client, rows) {
  const tx = client.transaction()
  for (const row of rows) {
    const {_rev, _updatedAt, ...body} = row.draft
    tx.patch(row.draftId, {ifRevisionID: _rev, unset: ['_publishGuard']})
    tx.createOrReplace({...body, _id: row.id, _createdAt: row.live?._createdAt || row.draft._createdAt})
    tx.delete(row.draftId)
  }
  return tx
}

// Reads the drafts again, checks the chosen ones strictly (an entry another chosen entry points to counts as
// published), and publishes them. Returns {published: [ids], blocked: [rows with problems]}.
export async function publishChosen(client, {types, ids, validate}) {
  const fresh = await loadWaiting(client, types)
  const picked = fresh.filter((r) => ids.includes(r.id) && !r.unchanged)
  if (!picked.length) return {published: [], blocked: []}
  const checked = await checkRows(picked, validate, {willExist: new Set(picked.map((r) => r.id))})
  const blocked = checked.filter((r) => r.problems.length)
  if (blocked.length) return {published: [], blocked}
  await buildTransaction(client, checked).commit({visibility: 'sync'})
  return {published: checked.map((r) => r.id), blocked: []}
}

// Turns a validation marker list into the short problems shown beside an entry.
export function problemsFrom(markers) {
  return (markers || [])
    .filter((m) => m.level === 'error')
    .map((m) => ({
      path: (m.path || []).filter((p) => typeof p === 'string').join(' > '),
      message: m.message || m.item?.message || 'Something here needs fixing.',
    }))
}

export function friendlyError(err) {
  const text = String(err?.message || (typeof err === 'string' ? err : ''))
  if (/revision/i.test(text)) return 'A page was changed while you were looking at this list. Nothing was published. The list has been refreshed, so please look it over and try again.'
  if (/permission|unauthor|forbidden|not allowed/i.test(text)) return 'Your account is not allowed to publish. Nothing was published.'
  return `Nothing was published. ${text || 'Something went wrong. Try again in a minute.'}`
}
