import {useClient, useSchema, useWorkspace, validateDocument} from 'sanity'
import {IntentLink} from 'sanity/router'
import {useToast} from '@sanity/ui/toast'
import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import documents from '../schemas/documents.js'
import {checkRows, friendlyError, loadWaiting, problemsFrom, publishChosen} from './waitingToPublish.js'

// Everything with edits that are not on the website yet, in one list, with one button to publish the ready ones.
// Each entry is checked the same way the normal Publish button checks it. Nothing is published unless all chosen
// entries pass, and the publish itself is a single step: all of them go live together or none do.
const TYPES = documents.map((d) => d.name)

const wrap = {padding: '32px 40px', maxWidth: 820, lineHeight: 1.5, fontSize: 15}
const card = {border: '1px solid rgba(128,128,128,0.35)', borderRadius: 6, margin: '0 0 10px', padding: '12px 16px', display: 'flex', gap: 12, alignItems: 'flex-start'}
const button = {display: 'inline-block', padding: '8px 16px', borderRadius: 4, background: '#5e3795', color: '#ffffff', fontWeight: 600, textDecoration: 'none', border: 0, cursor: 'pointer', fontSize: 15}
const quiet = {...button, background: 'transparent', color: 'inherit', border: '1px solid rgba(128,128,128,0.55)'}
const off = {opacity: 0.5, cursor: 'not-allowed'}
const muted = {opacity: 0.7}
const chip = {display: 'inline-block', padding: '1px 8px', borderRadius: 10, fontSize: 12, border: '1px solid rgba(128,128,128,0.55)'}

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', {timeZone: 'America/Los_Angeles', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : '')
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

export function WaitingToPublishPane() {
  const client = useClient({apiVersion: '2025-02-19'})
  const schema = useSchema()
  const workspace = useWorkspace()
  const toast = useToast()

  const [rows, setRows] = useState(null)
  const [selected, setSelected] = useState(() => new Set())
  const [problem, setProblem] = useState('')
  const [done, setDone] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const cache = useRef(new Map())
  const request = useRef(0)

  // Keep the newest client and workspace in a box, so loading does not start over each time the screen redraws.
  const latest = useRef({client, workspace})
  latest.current = {client, workspace}

  // The same checks the Publish button runs. "willExist" lets an entry point to another one that is being published with it.
  const validate = useCallback(async (doc, willExist) => {
    const {client: current, workspace: ws} = latest.current
    const probe = current.withConfig({perspective: 'raw', useCdn: false})
    const markers = await validateDocument({
      document: doc,
      workspace: ws,
      getDocumentExists: async ({id}) => (willExist.has(id) ? true : probe.fetch('defined(*[_id == $id][0]._id)', {id})),
    })
    return problemsFrom(markers)
  }, [])

  const load = useCallback(
    async ({keepMessages = false} = {}) => {
      const mine = ++request.current
      if (!keepMessages) {
        setProblem('')
        setDone('')
      }
      setConfirming(false)
      setRows(null)
      setSelected(new Set())
      try {
        const found = await loadWaiting(latest.current.client, TYPES)
        if (mine !== request.current) return
        setRows(found)
        const changed = found.filter((r) => !r.unchanged)
        await checkRows(changed, validate, {
          willExist: new Set(changed.map((r) => r.id)),
          cache: cache.current,
          onRow: (r) => {
            if (mine !== request.current) return
            setRows((prev) => (prev ? prev.map((x) => (x.id === r.id ? r : x)) : prev))
            if (r.problems.length === 0) setSelected((prev) => new Set(prev).add(r.id))
          },
        })
      } catch (err) {
        if (mine !== request.current) return
        setProblem(err?.message ? `We could not load the list. ${err.message}` : 'We could not load the list just now. Try again in a minute.')
        setRows([])
      }
    },
    [validate],
  )

  useEffect(() => {
    load()
  }, [load])


  const waiting = useMemo(() => (rows || []).filter((r) => !r.unchanged), [rows])
  const matching = useMemo(() => (rows || []).filter((r) => r.unchanged), [rows])
  const checking = waiting.some((r) => r.problems === null)

  // While entries are being checked or published, keep the screen drawing frames. Sanity's checks wait for an idle
  // moment between fields, and in the hosted Studio the browser only grants idle moments while the screen is drawing.
  // Without this, the first check of a big page took 20 to 30 seconds. With it, the whole list takes a few seconds.
  const busy = checking || publishing
  useEffect(() => {
    if (!busy) return undefined
    let on = true
    let id = 0
    const tick = () => {
      if (on) id = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      on = false
      cancelAnimationFrame(id)
    }
  }, [busy])
  const ready = waiting.filter((r) => r.problems && r.problems.length === 0)
  const chosen = ready.filter((r) => selected.has(r.id))
  const everyReadyChosen = chosen.length === ready.length

  const typeTitle = (type) => schema.get(type)?.title || type
  const label = (r) => r.title || `Untitled ${typeTitle(r.type).toLowerCase()}`

  const toggle = (id) =>
    setSelected((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })

  const publish = async () => {
    setPublishing(true)
    setProblem('')
    setDone('')
    setConfirming(false)
    try {
      const res = await publishChosen(client, {types: TYPES, ids: chosen.map((r) => r.id), validate})
      if (res.blocked.length) {
        setProblem(`Nothing was published. ${res.blocked.map((r) => `${label(r)}: ${r.problems[0].message}`).join(' ')}`)
      } else if (!res.published.length) {
        setProblem('Nothing was published because the list had changed. It has been refreshed.')
      } else {
        const msg = `Published ${plural(res.published.length, 'entry', 'entries')}. The website updates in about two minutes.`
        setDone(msg)
        toast.push({status: 'success', title: 'Published', description: 'The website updates in about two minutes.', duration: 8000})
      }
    } catch (err) {
      setProblem(friendlyError(err))
    } finally {
      setPublishing(false)
      await load({keepMessages: true})
    }
  }

  const buttonText = everyReadyChosen ? `Publish all ${chosen.length}` : `Publish ${chosen.length} selected`
  const cannot = checking || publishing || chosen.length === 0

  return (
    <div style={wrap}>
      <h1 style={{margin: '0 0 10px', fontSize: 28}}>Waiting to publish</h1>
      <p style={{margin: '0 0 14px', fontSize: 17}}>
        Pages and other entries with changes that are not on the website yet. Untick any that are not ready, then publish the rest together. The website updates about two minutes later.
      </p>
      <p style={{margin: '0 0 14px', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center'}}>
        {confirming ? (
          <>
            <span>This puts {plural(chosen.length, 'entry', 'entries')} on the website now.</span>
            <button type="button" onClick={publish} style={button}>
              Yes, publish
            </button>
            <button type="button" onClick={() => setConfirming(false)} style={quiet}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => setConfirming(true)} disabled={cannot} style={{...button, ...(cannot ? off : {})}}>
              {publishing ? 'Publishing...' : buttonText}
            </button>
            <button type="button" onClick={() => load()} disabled={publishing} style={quiet}>
              Refresh
            </button>
            {ready.length > 1 ? (
              <button type="button" onClick={() => setSelected(everyReadyChosen ? new Set() : new Set(ready.map((r) => r.id)))} disabled={publishing} style={quiet}>
                {everyReadyChosen ? 'Untick all' : 'Tick all ready'}
              </button>
            ) : null}
          </>
        )}
      </p>

      <div role="status" aria-live="polite">
        {done ? <p style={{margin: '0 0 14px', color: '#1b6e3c', fontWeight: 600}}>{done}</p> : null}
        {problem ? <p style={{margin: '0 0 14px', color: '#b3261e'}}>{problem}</p> : null}
        {rows === null ? <p style={muted}>Loading...</p> : null}
        {rows !== null && checking ? <p style={muted}>Checking each entry. This takes a few seconds.</p> : null}
      </div>

      {waiting.length > 0 ? (
        <p style={{margin: '0 0 14px', ...muted}}>
          {plural(waiting.length, 'entry is', 'entries are')} waiting. {ready.length === waiting.length ? 'All are ready.' : `${plural(ready.length, 'is', 'are')} ready.`}
        </p>
      ) : null}

      <ul style={{listStyle: 'none', margin: 0, padding: 0}}>
        {waiting.map((r) => {
          const blocked = r.problems && r.problems.length > 0
          return (
            <li key={r.id} style={card}>
              <input
                type="checkbox"
                checked={selected.has(r.id) && !blocked}
                disabled={blocked || r.problems === null || publishing}
                onChange={() => toggle(r.id)}
                aria-label={`Include ${label(r)}`}
                style={{marginTop: 5, width: 18, height: 18, appearance: 'auto', WebkitAppearance: 'checkbox', accentColor: '#5e3795', cursor: 'pointer', flex: 'none'}}
              />
              <div style={{minWidth: 0, flex: 1}}>
                <div style={{display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'baseline'}}>
                  <strong style={{fontSize: 16, overflowWrap: 'anywhere'}}>{label(r)}</strong>
                  <span style={chip}>{typeTitle(r.type)}</span>
                  <span style={muted}>{r.isNew ? 'New, never published' : 'Changed'}</span>
                  <IntentLink intent="edit" params={{id: r.id, type: r.type}} style={{marginLeft: 'auto'}}>
                    Open
                  </IntentLink>
                </div>
                <div style={{...muted, fontSize: 13}}>
                  {r.path ? `/${r.path}  ` : ''}Edited {when(r.updatedAt)}
                </div>
                {blocked ? (
                  <div style={{color: '#b3261e', marginTop: 6}}>
                    <strong>Fix this before it can be published:</strong>
                    {r.problems.slice(0, 3).map((p, i) => (
                      <div key={i}>
                        {p.path ? `${p.path}: ` : ''}
                        {p.message}
                      </div>
                    ))}
                    {r.problems.length > 3 ? <div>And {r.problems.length - 3} more. Open it to see them all.</div> : null}
                  </div>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>

      {rows !== null && waiting.length === 0 && !problem ? <p>Nothing is waiting. Everything you have edited is already on the website.</p> : null}

      {matching.length > 0 ? (
        <details style={{margin: '18px 0 0', ...muted}}>
          <summary style={{cursor: 'pointer'}}>{plural(matching.length, 'entry has', 'entries have')} a draft that matches the live version (nothing to publish)</summary>
          <ul style={{margin: '8px 0 0'}}>
            {matching.map((r) => (
              <li key={r.id}>
                {label(r)} ({typeTitle(r.type)})
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  )
}
