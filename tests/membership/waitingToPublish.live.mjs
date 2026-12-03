// Checks the Waiting to publish logic against the REAL Sanity API, in a scratch dataset.
// Run by hand, never as part of `npm test`:
//   SANITY_AUTH_TOKEN=... SCRATCH_DATASET=scratch-publish-test node waitingToPublish.live.mjs
// It refuses to touch the production dataset. It removes everything it creates.
import {createClient} from '../../studio/node_modules/@sanity/client/dist/index.js'
import {loadWaiting, buildTransaction, publishChosen, checkRows} from '../../studio/components/waitingToPublish.js'

const token = process.env.SANITY_AUTH_TOKEN
const dataset = process.env.SCRATCH_DATASET
if (!token || !dataset) { console.error('Set SANITY_AUTH_TOKEN and SCRATCH_DATASET.'); process.exit(2) }
if (dataset === 'production' || !/scratch|test/i.test(dataset)) { console.error('Refusing to run: the dataset name must contain "scratch" or "test" and must not be production.'); process.exit(2) }

let pass = 0, failed = 0
const ok = (name, cond, detail = '') => { cond ? pass++ : failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + detail}`) }

const client = createClient({projectId: 'coo0nu6y', dataset, apiVersion: '2025-02-19', token, useCdn: false, perspective: 'raw'})
const TYPES = ['page']
const ids = ['wp-about', 'wp-events', 'wp-new', 'wp-same']
const remove = (list) => { const tx = client.transaction(); list.forEach((id) => tx.delete(id)); return tx.commit({visibility: 'sync'}).catch(() => {}) }
const wipe = () => remove([...ids, ...ids.map((i) => `drafts.${i}`)])
const get = (id) => client.getDocument(id)

try {
  await wipe()
  console.log(`== Seeding ${dataset} ==`)
  await client.transaction()
    .createOrReplace({_id: 'wp-about', _type: 'page', title: 'About', _createdAt: '2026-01-05T00:00:00Z'})
    .createOrReplace({_id: 'wp-events', _type: 'page', title: 'Events'})
    .createOrReplace({_id: 'wp-same', _type: 'page', title: 'Same'})
    .createOrReplace({_id: 'drafts.wp-about', _type: 'page', title: 'About us', _createdAt: '2026-09-09T00:00:00Z'})
    .createOrReplace({_id: 'drafts.wp-events', _type: 'page', title: 'Events 2027'})
    .createOrReplace({_id: 'drafts.wp-new', _type: 'page', title: 'Brand new page', _createdAt: '2026-11-11T00:00:00Z'})
    .createOrReplace({_id: 'drafts.wp-same', _type: 'page', title: 'Same'})
    .commit({visibility: 'sync'})

  console.log('\n== Reading ==')
  const rows = await loadWaiting(client, TYPES)
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
  ok('four drafts are found', rows.length === 4, JSON.stringify(rows.map((r) => r.id)))
  ok('the new page is new', byId['wp-new']?.isNew === true)
  ok('the undone edit shows as unchanged', byId['wp-same']?.unchanged === true && byId['wp-about']?.unchanged === false)
  ok('titles and ids line up', byId['wp-about']?.title === 'About us' && byId['wp-about']?.draftId === 'drafts.wp-about')

  console.log('\n== A draft edited after the list was read ==')
  const stale = rows.filter((r) => ['wp-about', 'wp-events'].includes(r.id))
  await client.patch('drafts.wp-events').set({title: 'Events edited meanwhile'}).commit()
  let err = null
  try { await buildTransaction(client, stale).commit({visibility: 'sync'}) } catch (e) { err = e }
  ok('the batch is refused', Boolean(err), 'no error was thrown')
  ok('the error mentions the revision, so the friendly message applies', /revision/i.test(String(err?.message)), String(err?.message))
  ok('the other page did not go live either', (await get('wp-about')).title === 'About')
  ok('both drafts are still there', Boolean(await get('drafts.wp-about')) && Boolean(await get('drafts.wp-events')))

  console.log('\n== Publishing a chosen set ==')
  const validate = async () => []
  const res = await publishChosen(client, {types: TYPES, ids: ['wp-about', 'wp-events', 'wp-new', 'wp-same'], validate})
  ok('three entries are published, the undone one is skipped', res.published.sort().join() === 'wp-about,wp-events,wp-new', JSON.stringify(res))
  const [about, events, brandNew, same] = await Promise.all(['wp-about', 'wp-events', 'wp-new', 'wp-same'].map(get))
  ok('wp-about is live with the draft text', about?.title === 'About us')
  ok('wp-events is live with the latest draft text', events?.title === 'Events edited meanwhile', events?.title)
  ok('wp-new now exists', brandNew?.title === 'Brand new page')
  ok('the original creation date of wp-about is kept', about?._createdAt === '2026-01-05T00:00:00Z', about?._createdAt)
  ok('a new page keeps the draft creation date', brandNew?._createdAt === '2026-11-11T00:00:00Z', brandNew?._createdAt)
  ok('no leftover guard field on a live page', !('_publishGuard' in about) && !('_publishGuard' in events) && !('_publishGuard' in brandNew))
  ok('the published drafts are gone', !(await get('drafts.wp-about')) && !(await get('drafts.wp-events')) && !(await get('drafts.wp-new')))
  ok('the undone edit keeps its draft and is untouched live', Boolean(await get('drafts.wp-same')) && same?.title === 'Same')
  const after = await loadWaiting(client, TYPES)
  ok('the list now shows only the undone edit', after.length === 1 && after[0].id === 'wp-same' && after[0].unchanged === true, JSON.stringify(after.map((r) => r.id)))

  console.log('\n== A failing check stops everything ==')
  await client.transaction()
    .createOrReplace({_id: 'drafts.wp-about', _type: 'page', title: 'About us, take two'})
    .createOrReplace({_id: 'drafts.wp-events', _type: 'page', title: 'Events, take two'})
    .commit({visibility: 'sync'})
  const blockedRes = await publishChosen(client, {types: TYPES, ids: ['wp-about', 'wp-events'], validate: async (doc) => (doc._id === 'drafts.wp-events' ? [{path: 'title', message: 'Too long'}] : [])})
  ok('nothing is published when one entry fails its check', blockedRes.published.length === 0 && blockedRes.blocked.length === 1)
  ok('live pages are unchanged', (await get('wp-about')).title === 'About us' && (await get('wp-events')).title === 'Events edited meanwhile')

  console.log('\n== Many at once ==')
  const many = Array.from({length: 40}, (_, i) => `wp-bulk-${i}`)
  const seed = client.transaction()
  many.forEach((id, i) => { seed.createOrReplace({_id: id, _type: 'page', title: `Old ${i}`}); seed.createOrReplace({_id: `drafts.${id}`, _type: 'page', title: `New ${i}`}) })
  await seed.commit({visibility: 'sync'})
  const bulk = await publishChosen(client, {types: TYPES, ids: many, validate})
  ok('forty pages publish in one go', bulk.published.length === 40, String(bulk.published.length))
  const titles = await client.fetch('*[_id in $ids].title', {ids: many})
  ok('every live page has its new text', titles.length === 40 && titles.every((t) => t.startsWith('New ')))
  const draftsLeft = await client.fetch('count(*[_id in $ids])', {ids: many.map((i) => `drafts.${i}`)})
  ok('and no drafts remain', draftsLeft === 0, String(draftsLeft))
  await remove(many)
} catch (e) {
  failed++
  console.log(`FAIL  unexpected error  -> ${e?.message || e}`)
} finally {
  await wipe()
  const left = await client.fetch('count(*[_id match "wp-*" || _id match "drafts.wp-*"])')
  ok('the scratch dataset is left clean', left === 0, String(left))
}

console.log(`\n${pass} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
