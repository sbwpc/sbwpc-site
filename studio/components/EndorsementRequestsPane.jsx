import {useClient} from 'sanity'
import {useCallback, useEffect, useMemo, useState} from 'react'
import {buildCsv, csvName} from './endorsementCsv'

// Responses to the Candidate Endorsement Request form. They are kept in the private member database, never in
// the public Sanity dataset. The server checks the person's Studio sign-in before it sends anything.
const LIST_URL = 'https://sbwpc.org/api/endorsement/list'
const SHEET_URL = 'https://docs.google.com/spreadsheets/d/1jbsFarHKY-RFJf5CsxsEb6UvcZSeiiafG_Yebjy8jEU/edit'

const wrap = {padding: '32px 40px', maxWidth: 820, lineHeight: 1.5, fontSize: 15}
const card = {border: '1px solid rgba(128,128,128,0.35)', borderRadius: 6, margin: '0 0 10px'}
const summary = {cursor: 'pointer', padding: '14px 18px', listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: '4px 14px', alignItems: 'baseline'}
const input = {width: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 15, borderRadius: 4, border: '1px solid rgba(128,128,128,0.55)', background: 'transparent', color: 'inherit', margin: '0 0 6px'}
const button = {display: 'inline-block', padding: '8px 16px', borderRadius: 4, background: '#5e3795', color: '#ffffff', fontWeight: 600, textDecoration: 'none', border: 0, cursor: 'pointer', fontSize: 15}
const quiet = {...button, background: 'transparent', color: 'inherit', border: '1px solid rgba(128,128,128,0.55)'}
const muted = {opacity: 0.7}

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', {timeZone: 'America/Los_Angeles', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : 'Date unknown')

function Request({row}) {
  const title = row.candidate || 'Name not given'
  return (
    <details style={card}>
      <summary style={summary}>
        <strong style={{fontSize: 16}}>{title}</strong>
        {row.office ? <span>{row.office}</span> : null}
        <span style={{...muted, marginLeft: 'auto'}}>{when(row.submitted_at || row.received_at)}</span>
      </summary>
      <dl style={{margin: 0, padding: '0 18px 14px'}}>
        {row.answers.map((x, i) => (
          <div key={i} style={{margin: '0 0 10px'}}>
            <dt style={{...muted, fontSize: 13}}>{x.q}</dt>
            <dd style={{margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>
              {x.a ? (/^https?:\/\/\S+$/.test(x.a) ? <a href={x.a} target="_blank" rel="noopener noreferrer">{x.a}</a> : /^\S+@\S+\.\S+$/.test(x.a) ? <a href={`mailto:${x.a}`}>{x.a}</a> : x.a) : <span style={muted}>No answer</span>}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

export function EndorsementRequestsPane() {
  // The Studio signs in with a token (see sanity.config.js). The server checks it with Sanity,
  // so only people who can sign in to this Studio can see the requests.
  const client = useClient({apiVersion: '2025-02-19'})
  const [rows, setRows] = useState(null)
  const [problem, setProblem] = useState('')
  const [query, setQuery] = useState('')

  const load = useCallback(async () => {
    setProblem('')
    setRows(null)
    const token = client.config().token
    if (!token) {
      setProblem('Your Studio sign-in is out of date. Sign out of the Studio, sign in again, and reload this screen.')
      setRows([])
      return
    }
    try {
      const res = await fetch(LIST_URL, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({token})})
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.message || 'We could not load the requests just now. Try again in a minute.')
      setRows(body.rows)
    } catch (err) {
      setProblem(err.message || 'We could not load the requests just now. Try again in a minute.')
      setRows([])
    }
  }, [client])

  useEffect(() => {
    load()
  }, [load])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!rows || !q) return rows || []
    return rows.filter((r) => [r.candidate, r.office, r.email, ...r.answers.map((a) => a.a)].some((v) => String(v || '').toLowerCase().includes(q)))
  }, [rows, query])

  // Saves the requests that are showing right now (so a search narrows the file too).
  const download = useCallback(() => {
    const blob = new Blob([buildCsv(shown)], {type: 'text/csv;charset=utf-8'})
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = csvName()
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, [shown])

  return (
    <div style={wrap}>
      <h1 style={{margin: '0 0 10px', fontSize: 28}}>Endorsement requests</h1>
      <p style={{margin: '0 0 14px', fontSize: 17}}>
        What candidates send through the request form on the website. Newest first. Only people who can sign in to this editor can see them. They are never shown on the public website.
      </p>
      <p style={{margin: '0 0 22px', display: 'flex', gap: 10, flexWrap: 'wrap'}}>
        <button type="button" onClick={load} style={button}>
          Refresh
        </button>
        <button type="button" onClick={download} disabled={shown.length === 0} style={{...quiet, ...(shown.length === 0 ? {opacity: 0.5, cursor: 'not-allowed'} : {})}}>
          Download CSV
        </button>
        <a href={SHEET_URL} target="_blank" rel="noopener noreferrer" style={{...quiet, textDecoration: 'none'}}>
          Open the Google Sheet
        </a>
      </p>

      {problem ? <p style={{margin: '0 0 14px', color: '#b3261e'}} role="alert">{problem}</p> : null}
      {rows === null ? <p style={muted}>Loading...</p> : null}
      {rows && rows.length > 0 ? (
        <>
          <label htmlFor="er-search" style={{display: 'block', margin: '0 0 4px', ...muted}}>
            Search by name, office or anything they wrote
          </label>
          <input id="er-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} style={input} />
          <p style={{margin: '0 0 14px', ...muted}} aria-live="polite">
            {shown.length === rows.length ? `${rows.length} ${rows.length === 1 ? 'request' : 'requests'}` : `${shown.length} of ${rows.length} requests`}
            {'. Download CSV saves the ones listed here.'}
          </p>
          {shown.map((r) => (
            <Request key={r.id} row={r} />
          ))}
        </>
      ) : null}
      {rows && rows.length === 0 && !problem ? <p>No requests yet. New ones appear here a few seconds after a candidate sends the form.</p> : null}
    </div>
  )
}
