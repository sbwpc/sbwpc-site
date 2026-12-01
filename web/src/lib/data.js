// Content loader. Reads from Sanity when SANITY_PROJECT_ID is set,
// otherwise from the local seed file (seed/data.ndjson) so the site can
// be built and previewed before the Sanity project exists.
import fs from 'node:fs'
import path from 'node:path'
import {AsyncLocalStorage} from 'node:async_hooks'
import {createClient} from '@sanity/client'
import imageUrlBuilder from '@sanity/image-url'

const projectId = process.env.SANITY_PROJECT_ID || import.meta.env.SANITY_PROJECT_ID
const dataset = process.env.SANITY_DATASET || import.meta.env.SANITY_DATASET || 'production'
export const useSanity = Boolean(projectId)

const client = useSanity
  ? createClient({projectId, dataset, apiVersion: '2026-09-01', useCdn: false, perspective: 'published'})
  : null
const builder = client ? imageUrlBuilder(client) : null

// Draft preview: the /preview/ pages run inside previewStore (see src/middleware.js), and loadAll()
// then reads unpublished drafts live with a read token instead of the published copy built into the site.
export const previewStore = new AsyncLocalStorage()
const previewToken = () => process.env.SANITY_READ_TOKEN || ''
// Where the Studio previews things, kept next to the loader so the live pages and the preview share one rule.
export function explainersAfter(pages, page) {
  const EX = 'advocacy/explainers/'
  const list = pages.filter((p) => p.path?.startsWith(EX) && p.path.length > EX.length)
  const i = list.findIndex((x) => x.path === page.path)
  if (i < 0 || list.length < 2) return []
  return Array.from({length: Math.min(3, list.length - 1)}, (_, k) => list[(i + 1 + k) % list.length])
}
export const previewReady = () => Boolean(previewToken())

// '/elections/past/#top' -> 'elections/past' ('/' -> 'home'). Returns null for outside links and mailto:, tel: and # links.
export function pathOf(url) {
  let p = String(url || '').trim().replace(/^https?:\/\/(www\.)?sbwpc\.org(?=\/|$)/i, '')
  if (!p.startsWith('/')) return null
  p = p.split('#')[0].split('?')[0].replace(/^\/+|\/+$/g, '')
  return p === '' ? 'home' : p
}

// Archived pages (the "Archived" switch on a page in the Studio) are left out of the site, and every menu and
// footer link that points at one is dropped, so editors never have to touch the menus. Switch the page back on
// and the links return by themselves. A top-level menu item whose own page is archived keeps its dropdown.
function withoutArchived(settings, archived) {
  if (!archived.size) return settings
  const live = (url) => {
    const p = pathOf(url)
    return !(p && archived.has(p))
  }
  const nav = (settings.nav || [])
    .map((item) => ({...item, url: live(item.url) ? item.url : undefined, children: (item.children || []).filter((c) => live(c.url))}))
    .filter((item) => item.children.length > 0 || item.url)
  const footerColumns = (settings.footerColumns || [])
    .map((col) => ({...col, links: (col.links || []).filter((l) => live(l.url))}))
    .filter((col) => col.links.length > 0)
  return {...settings, nav, footerColumns}
}

function shape(docs) {
  const by = (t) => docs.filter((d) => d._type === t)
  const sortOrder = (a, b) => (a.order ?? 999) - (b.order ?? 999)
  const allPages = by('page')
  const archivedPages = allPages.filter((p) => p.archived === true)
  const archived = new Set(archivedPages.map((p) => p.path).filter(Boolean))
  return {
    settings: withoutArchived(docs.find((d) => d._type === 'siteSettings') || {}, archived),
    pages: allPages.filter((p) => p.archived !== true),
    archivedPages,
    archivedPaths: archived,
    posts: by('post').sort((a, b) => (b.date || '').localeCompare(a.date || '')),
    events: by('event').sort((a, b) => (a.start || '').localeCompare(b.start || '')),
    people: by('person').sort(sortOrder),
    committees: by('committee').sort(sortOrder),
    positions: by('position').sort(sortOrder),
    endorsements: by('endorsement').sort(sortOrder),
    actions: by('action').sort(sortOrder),
    opportunities: by('opportunity').sort(sortOrder),
    albums: by('album').sort((a, b) => (b.date || '').localeCompare(a.date || '')),
    letters: by('letter').sort((a, b) => (b.date || '').localeCompare(a.date || '')),
  }
}

let cache
export async function loadAll() {
  if (previewStore.getStore()) return loadDrafts()
  if (cache) return cache
  let docs
  if (useSanity) {
    docs = await client.fetch(`*[!(_id in path("drafts.**")) && !(_type match "system.*") && !(_type match "sanity.*")]`)
  } else {
    const file = path.resolve(process.cwd(), '../seed/data.ndjson')
    docs = fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
  }
  cache = shape(docs)
  return cache
}

// Never cached: every preview request sees the latest saved draft.
async function loadDrafts() {
  if (!previewReady()) throw new Error('Preview is not switched on yet.')
  const draftClient = createClient({projectId: projectId || 'coo0nu6y', dataset, apiVersion: '2026-09-01', useCdn: false, perspective: 'drafts', token: previewToken()})
  const docs = await draftClient.fetch(`*[!(_type match "system.*") && !(_type match "sanity.*")]`)
  return shape(docs)
}

export const now = () => new Date()

export function upcomingEvents(events) {
  const t = now().getTime()
  return events.filter((e) => new Date(e.end || e.start).getTime() >= t - 6 * 3600e3)
}
export function pastEvents(events) {
  const t = now().getTime()
  return events.filter((e) => new Date(e.end || e.start).getTime() < t - 6 * 3600e3).reverse()
}

// ---------- Images ----------
// Seed images live in seed/images and are copied to public/media (with
// resized webp variants) by scripts/prepare-media.mjs.
const WIDTHS = [480, 960, 1600, 2400]
let mediaIndex
function localIndex() {
  if (!mediaIndex) {
    try {
      mediaIndex = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/media/index.json'), 'utf8'))
    } catch {
      mediaIndex = {}
    }
  }
  return mediaIndex
}

export function img(image, {width = 1600, aspect} = {}) {
  if (!image) return null
  const alt = image.alt || ''
  const ref = image._sanity_asset
  if (ref && ref.startsWith('image@file://./images/')) {
    const name = ref.replace('image@file://./images/', '')
    const meta = localIndex()[name]
    if (!meta) return {src: `/media/${name}`, alt}
    const widths = meta.widths.filter((w) => w <= Math.max(width * 2, 480))
    const best = widths[widths.length - 1] || meta.widths[0]
    return {
      src: `/media/${meta.base}-${best}.webp`,
      srcset: meta.widths.map((w) => `/media/${meta.base}-${w}.webp ${w}w`).join(', '),
      width: meta.width,
      height: meta.height,
      alt,
      caption: image.caption,
    }
  }
  if (ref && ref.startsWith('image@http')) return {src: ref.slice(6), alt, caption: image.caption}
  if (image.asset && builder) {
    const b = (w) => {
      let x = builder.image(image).width(w).auto('format').quality(80)
      if (aspect) x = x.height(Math.round(w / aspect)).fit('crop')
      return x.url()
    }
    const [, dims] = (image.asset._ref || '').match(/-(\d+x\d+)-/) || []
    const [w0, h0] = dims ? dims.split('x').map(Number) : []
    return {
      src: b(width),
      srcset: WIDTHS.filter((w) => !w0 || w <= w0).map((w) => `${b(w)} ${w}w`).join(', '),
      width: w0,
      height: aspect && w0 ? Math.round(w0 / aspect) : h0,
      alt,
      caption: image.caption,
    }
  }
  return null
}

// ---------- Files (PDFs uploaded in the Studio) ----------
// 'file-abc123-pdf' -> https://cdn.sanity.io/files/<project>/<dataset>/abc123.pdf
export function fileUrl(file) {
  const ref = file?.asset?._ref || ''
  const m = ref.match(/^file-(.+)-([a-z0-9]+)$/i)
  return m ? `https://cdn.sanity.io/files/${projectId || 'coo0nu6y'}/${dataset}/${m[1]}.${m[2]}` : null
}

// ---------- Links ----------
export function href(url) {
  if (!url) return '#'
  return url
}
export function isExternal(url) {
  return /^https?:\/\//.test(url || '') && !/^https?:\/\/(www\.)?sbwpc\.org/.test(url)
}

// ---------- Dates ----------
const TZ = 'America/Los_Angeles'
export function fmtDate(d, opts = {}) {
  if (!d) return ''
  const date = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T12:00:00-07:00') : new Date(d)
  return date.toLocaleDateString('en-US', {timeZone: TZ, month: 'long', day: 'numeric', year: 'numeric', ...opts})
}
export function fmtTime(d) {
  if (!d) return ''
  const date = new Date(d)
  const s = date.toLocaleTimeString('en-US', {timeZone: TZ, hour: 'numeric', minute: '2-digit'})
  return s === '12:00 AM' ? '' : s
}
export function eventParts(e) {
  const start = new Date(e.start)
  return {
    month: start.toLocaleDateString('en-US', {timeZone: TZ, month: 'short'}),
    day: start.toLocaleDateString('en-US', {timeZone: TZ, day: 'numeric'}),
    weekday: start.toLocaleDateString('en-US', {timeZone: TZ, weekday: 'long'}),
    date: fmtDate(e.start),
    time: e.timeText || [fmtTime(e.start), fmtTime(e.end)].filter(Boolean).join(' to '),
  }
}

export function slugify(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}
