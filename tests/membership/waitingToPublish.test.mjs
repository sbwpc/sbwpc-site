// The "Waiting to publish" screen logic. No server, database or Sanity account needed.
// A small fake of the Sanity client stands in for the real one. The real one is checked separately
// against a scratch dataset. All content is made up.
import {
  publishedId,
  sameAsLive,
  loadWaiting,
  checkRows,
  SLOW_CHECK,
  FAILED_CHECK,
  buildTransaction,
  publishChosen,
  problemsFrom,
  friendlyError,
} from '../../studio/components/waitingToPublish.js'

let pass = 0, failed = 0
const ok = (name, cond, detail = '') => { cond ? pass++ : failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + detail}`) }

const TYPES = ['page', 'candidate', 'siteSettings']

// ---------- A fake client that behaves like the parts of Sanity this screen uses ----------
function fakeClient(docs) {
  const store = new Map(docs.map((d) => [d._id, structuredClone(d)]))
  const calls = {fetch: [], configs: [], commits: [], txOps: []}
  const self = {
    store,
    calls,
    withConfig(cfg) { calls.configs.push(cfg); return self },
    async fetch(query, params = {}) {
      calls.fetch.push({query, params})
      if (query.includes('path("drafts.**")')) {
        return [...store.values()].filter((d) => d._id.startsWith('drafts.') && params.types.includes(d._type)).map((d) => structuredClone(d))
      }
      if (query.includes('_id in $ids')) {
        return [...store.values()].filter((d) => params.ids.includes(d._id)).map((d) => structuredClone(d))
      }
      throw new Error(`unexpected query: ${query}`)
    },
    transaction() {
      const ops = []
      const tx = {
        patch(id, p) { ops.push({op: 'patch', id, ...p }); return tx },
        createOrReplace(doc) { ops.push({op: 'createOrReplace', doc}); return tx },
        delete(id) { ops.push({op: 'delete', id}); return tx },
        async commit(opts) {
          calls.commits.push(opts)
          calls.txOps.push(ops)
          // All or nothing: check every guard first, then apply.
          for (const o of ops) {
            if (o.op === 'patch') {
              const cur = store.get(o.id)
              if (!cur) throw new Error(`Document "${o.id}" not found`)
              if (o.ifRevisionID && cur._rev !== o.ifRevisionID) throw new Error(`Mutation(s) failed - revision ID mismatch for "${o.id}"`)
            }
          }
          for (const o of ops) {
            if (o.op === 'createOrReplace') store.set(o.doc._id, {...o.doc, _rev: 'new-' + o.doc._id, _updatedAt: '2026-12-03T00:00:00Z'})
            if (o.op === 'delete') store.delete(o.id)
          }
          return {results: ops.map((o) => ({id: o.id || o.doc._id, operation: o.op}))}
        },
      }
      return tx
    },
  }
  return self
}

const live = (id, type, extra = {}) => ({_id: id, _type: type, _rev: `r-${id}`, _createdAt: '2026-01-01T00:00:00Z', _updatedAt: '2026-06-01T00:00:00Z', ...extra})
const draft = (id, type, extra = {}) => ({_id: `drafts.${id}`, _type: type, _rev: `d-${id}`, _createdAt: '2026-09-01T00:00:00Z', _updatedAt: '2026-12-01T10:00:00Z', ...extra})

const never = async () => []                                   // a validator that finds nothing wrong
const none = new Set()

console.log('== Ids ==')
ok('a draft id maps to its live id', publishedId('drafts.about') === 'about')
ok('a live id stays as it is', publishedId('about') === 'about')
ok('only a leading drafts. prefix is removed', publishedId('drafts.drafts.x') === 'drafts.x' && publishedId('my.drafts.x') === 'my.drafts.x')

console.log('\n== Is the draft different from live? ==')
const L = live('about', 'page', {title: 'About', body: [{_key: 'a', text: 'Hi'}], meta: {x: 1, y: [1, 2]}})
ok('same content, different system fields: same', sameAsLive({_id: 'drafts.about', _rev: 'zzz', _updatedAt: 'later', _createdAt: 'other', _type: 'page', title: 'About', body: [{_key: 'a', text: 'Hi'}], meta: {y: [1, 2], x: 1}}, L))
ok('key order inside an object does not matter', sameAsLive({_type: 'page', meta: {y: [1, 2], x: 1}, body: [{text: 'Hi', _key: 'a'}], title: 'About'}, L))
ok('a changed word is different', !sameAsLive({_type: 'page', title: 'About us', body: [{_key: 'a', text: 'Hi'}], meta: {x: 1, y: [1, 2]}}, L))
ok('array order matters', !sameAsLive({_type: 'page', title: 'About', body: [{_key: 'a', text: 'Hi'}], meta: {x: 1, y: [2, 1]}}, L))
ok('an extra field is different', !sameAsLive({_type: 'page', title: 'About', extra: true, body: [{_key: 'a', text: 'Hi'}], meta: {x: 1, y: [1, 2]}}, L))
ok('a missing field is different', !sameAsLive({_type: 'page', title: 'About'}, L))
ok('no live copy is never the same', sameAsLive({_type: 'page'}, null) === false && sameAsLive({_type: 'page'}, undefined) === false)
ok('null and a missing field are not confused', !sameAsLive({_type: 'page', a: null}, {_type: 'page'}))

console.log('\n== Reading the list ==')
{
  const c = fakeClient([
    live('about', 'page', {title: 'About', path: 'about'}),
    draft('about', 'page', {title: 'About us', path: 'about', _updatedAt: '2026-12-01T09:00:00Z'}),
    draft('maya-lopez', 'candidate', {name: 'Maya Lopez', _updatedAt: '2026-12-02T08:00:00Z'}),
    live('events', 'page', {title: 'Events', path: 'events'}),
    draft('events', 'page', {title: 'Events', path: 'events', _updatedAt: '2026-11-30T09:00:00Z'}),
    draft('stray', 'somethingElse', {title: 'Not ours'}),
    live('plain', 'page', {title: 'Plain'}),
  ])
  const rows = await loadWaiting(c, TYPES)
  ok('every draft of a known type is listed, others are not', rows.length === 3 && !rows.some((r) => r.id === 'stray'), JSON.stringify(rows.map((r) => r.id)))
  ok('newest edit first', rows.map((r) => r.id).join() === 'maya-lopez,about,events', rows.map((r) => r.id).join())
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
  ok('a draft with no live copy is new', byId['maya-lopez'].isNew === true && byId['maya-lopez'].live === null)
  ok('a draft with a live copy is not new', byId.about.isNew === false && byId.about.live._id === 'about')
  ok('an undone edit shows as unchanged', byId.events.unchanged === true)
  ok('a real edit is not unchanged', byId.about.unchanged === false && byId['maya-lopez'].unchanged === false)
  ok('the row id is the live id and keeps the draft id', byId.about.id === 'about' && byId.about.draftId === 'drafts.about')
  ok('title comes from the title field, then name', byId.about.title === 'About us' && byId['maya-lopez'].title === 'Maya Lopez')
  ok('path is carried when the entry has one', byId.about.path === 'about' && byId['maya-lopez'].path === '')
  ok('problems start unknown, not empty', rows.every((r) => r.problems === null))
  ok('it reads the raw perspective with no CDN', c.calls.configs.length >= 1 && c.calls.configs.every((x) => x.perspective === 'raw' && x.useCdn === false), JSON.stringify(c.calls.configs))
  ok('it asks for live copies only of the ids it needs', c.calls.fetch[1].params.ids.sort().join() === 'about,events,maya-lopez', c.calls.fetch[1].params.ids.join())
}
{
  const c = fakeClient([live('about', 'page', {title: 'About'})])
  const rows = await loadWaiting(c, TYPES)
  ok('nothing waiting gives an empty list', rows.length === 0)
  ok('and skips the second query', c.calls.fetch.length === 1)
}
{
  const c = fakeClient([draft('a', 'page', {_updatedAt: '2026-12-01T10:00:00Z'}), draft('b', 'page', {_updatedAt: '2026-12-01T10:00:00Z', title: '  Padded  '}), draft('c', 'page', {office: 'Mayor'})])
  const rows = await loadWaiting(c, TYPES)
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
  ok('an untitled entry gets an empty title (the screen names it)', byId.a.title === '')
  ok('a title is trimmed', byId.b.title === 'Padded')
  ok('the office is a last-resort title', byId.c.title === 'Mayor')
}

console.log('\n== Checking each entry ==')
{
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => ({id: n, draftId: `drafts.${n}`, draft: {_id: `drafts.${n}`, _rev: `rev-${n}`}, problems: null}))
  let running = 0, peak = 0, calls = 0
  const slow = async (doc, willExist) => {
    calls++; running++; peak = Math.max(peak, running)
    await new Promise((r) => setTimeout(r, 10))
    running--
    return doc._id === 'drafts.c' ? [{path: 'title', message: 'Required'}] : []
  }
  const cache = new Map()
  const out = await checkRows(rows, slow, {cache})
  ok('every row comes back, in the same order', out.map((r) => r.id).join('') === 'abcdef')
  ok('at most three checks run at once', peak <= 3 && peak >= 2, `peak ${peak}`)
  ok('a problem lands on the right row', out[2].problems.length === 1 && out[2].problems[0].message === 'Required' && out.filter((r) => r.problems.length).length === 1)
  ok('the input rows are not changed', rows.every((r) => r.problems === null))
  const before = calls
  await checkRows(rows, slow, {cache})
  ok('a second pass uses the saved results', calls === before, `${calls} vs ${before}`)
  const edited = rows.map((r) => (r.id === 'a' ? {...r, draft: {...r.draft, _rev: 'rev-a-2'}} : r))
  await checkRows(edited, slow, {cache})
  ok('an edited draft (new revision) is checked again, and only that one', calls === before + 1, `${calls} vs ${before}`)
}
{
  const rows = [{id: 'a', draftId: 'drafts.a', draft: {_id: 'drafts.a', _rev: '1'}}, {id: 'b', draftId: 'drafts.b', draft: {_id: 'drafts.b', _rev: '1'}}]
  const seen = []
  await checkRows(rows, async (doc, willExist) => { seen.push([...willExist].sort().join()); return [] })
  ok('with no list given, every row counts as going live', seen.every((s) => s === 'a,b'), seen.join('|'))
  const boom = async (doc) => { if (doc._id === 'drafts.a') throw new Error('network'); return [] }
  const out = await checkRows(rows, boom)
  ok('a check that throws blocks that row only', out[0].problems.length === 1 && /could not be checked/i.test(out[0].problems[0].message) && out[1].problems.length === 0)
  const empty = await checkRows([], never)
  ok('no rows is fine', Array.isArray(empty) && empty.length === 0)
}

{
  const mk = (n) => ({id: n, draftId: `drafts.${n}`, draft: {_id: `drafts.${n}`, _rev: '1'}})
  const rows = ['a', 'b', 'c', 'd'].map(mk)
  const seen = []
  await checkRows(rows, async () => [], {onRow: (r) => seen.push(r.id)})
  ok('each row is reported as it finishes', seen.sort().join('') === 'abcd' && seen.length === 4, seen.join())
  const hang = async (doc) => (doc._id === 'drafts.b' ? new Promise(() => {}) : [])
  const t0 = Date.now()
  const out = await checkRows(rows, hang, {timeoutMs: 40})
  ok('a check that never finishes cannot hold up the others', Date.now() - t0 < 1500 && out[1].problems[0].message === SLOW_CHECK && out.filter((r) => r.problems.length === 0).length === 3, `${Date.now() - t0}ms`)
  let calls = 0
  const flaky = async () => { calls++; if (calls === 1) throw new Error('network'); return [] }
  const cache = new Map()
  const first = await checkRows([mk('x')], flaky, {cache})
  const second = await checkRows([mk('x')], flaky, {cache})
  ok('a failed check is not remembered, so Refresh tries again', first[0].problems[0].message === FAILED_CHECK && second[0].problems.length === 0 && calls === 2, `${calls}`)
  const thrower = await checkRows([mk('y')], async () => { throw new Error('boom') }, {onRow: () => { throw new Error('screen blew up') }})
  ok('a screen update that throws does not stop the checks', thrower.length === 1)
  const sync = await checkRows([mk('z')], () => { throw new Error('sync throw') })
  ok('a validator that throws at once is handled like one that rejects', sync[0].problems[0].message === FAILED_CHECK)
}

console.log('\n== The publish step ==')
{
  const c = fakeClient([live('about', 'page', {title: 'About', _createdAt: '2026-01-05T00:00:00Z'}), draft('about', 'page', {title: 'About us', _createdAt: '2026-09-09T00:00:00Z'}), draft('maya-lopez', 'candidate', {name: 'Maya Lopez'})])
  const rows = await loadWaiting(c, TYPES)
  const ops = buildTransaction(c, rows.filter((r) => r.id === 'about'))
  ok('buildTransaction returns the transaction to commit', typeof ops.commit === 'function')
  await ops.commit({visibility: 'sync'})
  const list = c.calls.txOps[0]
  ok('each entry is guarded, replaced, then its draft deleted, in that order', list.map((o) => o.op).join() === 'patch,createOrReplace,delete', list.map((o) => o.op).join())
  ok('the guard names the draft and the revision that was read', list[0].id === 'drafts.about' && list[0].ifRevisionID === 'd-about')
  ok('the live copy gets the live id', list[1].doc._id === 'about')
  ok('system fields are not copied over', !('_rev' in list[1].doc) && !('_updatedAt' in list[1].doc))
  ok('the original creation date of the live page is kept', list[1].doc._createdAt === '2026-01-05T00:00:00Z', list[1].doc._createdAt)
  ok('the content is the draft content', list[1].doc.title === 'About us' && list[1].doc._type === 'page')
  ok('the draft is deleted', list[2].id === 'drafts.about')
}
{
  const c = fakeClient([draft('maya-lopez', 'candidate', {name: 'Maya Lopez', _createdAt: '2026-11-11T00:00:00Z'})])
  const rows = await loadWaiting(c, TYPES)
  await buildTransaction(c, rows).commit({visibility: 'sync'})
  ok('a brand new entry takes the draft creation date', c.store.get('maya-lopez')._createdAt === '2026-11-11T00:00:00Z')
}

console.log('\n== Publishing a chosen set ==')
{
  const seed = () => fakeClient([
    live('about', 'page', {title: 'About'}), draft('about', 'page', {title: 'About us'}),
    live('events', 'page', {title: 'Events'}), draft('events', 'page', {title: 'Events 2027'}),
    draft('maya-lopez', 'candidate', {name: 'Maya Lopez'}),
    live('same', 'page', {title: 'Same'}), draft('same', 'page', {title: 'Same'}),
  ])
  // all three real edits
  {
    const c = seed()
    const res = await publishChosen(c, {types: TYPES, ids: ['about', 'events', 'maya-lopez', 'same'], validate: never})
    ok('all three real edits are published', res.published.sort().join() === 'about,events,maya-lopez' && res.blocked.length === 0, JSON.stringify(res))
    ok('the live copies now say what the drafts said', c.store.get('about').title === 'About us' && c.store.get('events').title === 'Events 2027' && c.store.get('maya-lopez').name === 'Maya Lopez')
    ok('the published drafts are gone', !c.store.has('drafts.about') && !c.store.has('drafts.events') && !c.store.has('drafts.maya-lopez'))
    ok('an undone edit is skipped and left alone', c.store.has('drafts.same') && !res.published.includes('same'))
    ok('it is one transaction, committed once', c.calls.commits.length === 1 && c.calls.commits[0].visibility === 'sync', JSON.stringify(c.calls.commits))
  }
  // only some chosen
  {
    const c = seed()
    const res = await publishChosen(c, {types: TYPES, ids: ['events'], validate: never})
    ok('only the chosen entries go live', res.published.join() === 'events' && c.store.get('about').title === 'About' && c.store.has('drafts.about') && c.store.has('drafts.maya-lopez'))
  }
  // an id that is not waiting
  {
    const c = seed()
    const res = await publishChosen(c, {types: TYPES, ids: ['nothing-here'], validate: never})
    ok('an id that is not waiting publishes nothing and does not commit', res.published.length === 0 && res.blocked.length === 0 && c.calls.commits.length === 0)
    const res2 = await publishChosen(c, {types: TYPES, ids: [], validate: never})
    ok('an empty choice publishes nothing', res2.published.length === 0 && c.calls.commits.length === 0)
  }
  // one problem blocks the whole batch
  {
    const c = seed()
    const before = JSON.stringify([...c.store.entries()])
    const validate = async (doc) => (doc._id === 'drafts.events' ? [{path: 'title', message: 'Title is too long'}] : [])
    const res = await publishChosen(c, {types: TYPES, ids: ['about', 'events', 'maya-lopez'], validate})
    ok('one failing entry stops the whole batch', res.published.length === 0 && res.blocked.length === 1 && res.blocked[0].id === 'events', JSON.stringify(res.blocked.map((b) => b.id)))
    ok('the blocked entry carries its message', res.blocked[0].problems[0].message === 'Title is too long')
    ok('nothing was committed and nothing changed', c.calls.commits.length === 0 && JSON.stringify([...c.store.entries()]) === before)
  }
  // a reference to another entry being published together
  {
    const c = seed()
    let sawExist = null
    const validate = async (doc, willExist) => { if (doc._id === 'drafts.about') sawExist = [...willExist].sort().join(); return [] }
    await publishChosen(c, {types: TYPES, ids: ['about', 'maya-lopez'], validate})
    ok('an entry that points at another chosen entry sees it as published', sawExist === 'about,maya-lopez', sawExist)
  }
  {
    const c = seed()
    let sawExist = null
    const validate = async (doc, willExist) => { sawExist = [...willExist].sort().join(); return [] }
    await publishChosen(c, {types: TYPES, ids: ['about'], validate})
    ok('an entry left out is not counted as going live', sawExist === 'about', sawExist)
  }
  // the draft was edited after the list was shown
  {
    const c = seed()
    const before = JSON.stringify([...c.store.entries()].filter(([k]) => !k.startsWith('drafts.about')))
    const validate = async (doc) => {
      if (doc._id === 'drafts.about') c.store.set('drafts.about', {...c.store.get('drafts.about'), title: 'Edited meanwhile', _rev: 'd-about-2'})
      return []
    }
    let err = null
    try { await publishChosen(c, {types: TYPES, ids: ['about', 'events', 'maya-lopez'], validate}) } catch (e) { err = e }
    ok('an edit made while checking makes the whole batch fail', err && /revision/i.test(err.message), String(err))
    ok('and none of the others went live either', c.store.get('events').title === 'Events' && !c.store.has('maya-lopez') && c.store.has('drafts.events') && c.store.has('drafts.maya-lopez'))
    ok('the page that was edited meanwhile is untouched', c.store.get('about').title === 'About' && c.store.get('drafts.about').title === 'Edited meanwhile')
    ok('the friendly message says nothing was published', /nothing was published/i.test(friendlyError(err)))
    void before
  }
  // a draft discarded after the list was shown
  {
    const c = seed()
    const validate = async (doc) => { if (doc._id === 'drafts.about') c.store.delete('drafts.about'); return [] }
    let err = null
    try { await publishChosen(c, {types: TYPES, ids: ['about', 'events'], validate}) } catch (e) { err = e }
    ok('a draft discarded while checking makes the batch fail and changes nothing', err && c.store.get('events').title === 'Events' && c.store.has('drafts.events'), String(err))
  }
}

console.log('\n== Turning validation results into short messages ==')
{
  const out = problemsFrom([
    {level: 'error', path: ['body', {_key: 'k1'}, 'text'], message: 'Required'},
    {level: 'warning', path: ['title'], message: 'A little long'},
    {level: 'info', path: ['x'], message: 'FYI'},
    {level: 'error', path: [], message: ''},
    {level: 'error', path: ['seo', 'title'], item: {message: 'From item'}},
  ])
  ok('only errors are kept', out.length === 3, JSON.stringify(out))
  ok('warnings do not block publishing', !out.some((p) => p.message === 'A little long'))
  ok('the path is words joined with >, keys and numbers dropped', out[0].path === 'body > text' && out[2].path === 'seo > title', JSON.stringify(out.map((p) => p.path)))
  ok('a message with no text still says something', out[1].message === 'Something here needs fixing.')
  ok('the item message is used when there is no message', out[2].message === 'From item')
  ok('no markers means no problems', problemsFrom([]).length === 0 && problemsFrom(null).length === 0 && problemsFrom(undefined).length === 0)
}

console.log('\n== Friendly errors ==')
ok('a revision error', /changed while you were looking/i.test(friendlyError(new Error('Mutation(s) failed - revision ID mismatch'))))
ok('a permission error', /not allowed to publish/i.test(friendlyError(new Error('Insufficient permissions; permission "update" required'))))
ok('an unauthorized error', /not allowed to publish/i.test(friendlyError({message: 'Unauthorized - Session not found'})))
ok('anything else keeps its text and says nothing was published', friendlyError(new Error('Request timed out')) === 'Nothing was published. Request timed out')
ok('an empty error still reads as a sentence', /^Nothing was published\. Something went wrong/.test(friendlyError(new Error(''))) && /^Nothing was published\./.test(friendlyError(undefined)))
ok('no friendly message uses a dash or non-ASCII character', [friendlyError(new Error('revision')), friendlyError(new Error('permission')), friendlyError(new Error('x')), friendlyError(null)].every((m) => /^[\x20-\x7e]+$/.test(m) && !m.includes('--')))

console.log(`\n${pass} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
