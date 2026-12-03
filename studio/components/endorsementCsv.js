// Builds the CSV file for the Endorsement requests screen.
// Kept free of React and the Studio so a test can run it on its own.

const ZONE = 'America/Los_Angeles'

// "2026-12-02 17:38" in Pacific time, or '' when there is no date.
export function pacific(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'})
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
}

// Plain phone-style text such as "+1 (805) 555-0100" is safe to leave alone.
const PLAIN_NUMBER = /^[+-]?[\d\s().-]*\d[\d\s().-]*$/

// Spreadsheets run a cell as a formula when it starts with = + - @ (or a tab or return).
// Candidates type these answers, so any cell that starts that way gets a leading apostrophe.
export function safe(value) {
  const s = String(value ?? '')
  if (/^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s)) return `'${s}`
  return s
}

// Wrap in quotes when the cell holds a comma, quote, or line break. Double any quotes inside.
export function cell(value) {
  const s = safe(value)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// The columns after the first four: every question asked, in the order the form asked them.
// A question that appears twice in one response gets "(2)" added so the columns stay apart.
function headers(rows) {
  const out = []
  const seen = new Set()
  for (const r of rows) {
    const count = new Map()
    for (const x of r.answers || []) {
      const n = (count.get(x.q) || 0) + 1
      count.set(x.q, n)
      const name = n === 1 ? x.q : `${x.q} (${n})`
      if (!seen.has(name)) {
        seen.add(name)
        out.push(name)
      }
    }
  }
  return out
}

export function buildCsv(rows) {
  const cols = headers(rows)
  const lines = [['Submitted (Pacific time)', 'Candidate', 'Office', 'Email', ...cols].map(cell).join(',')]
  for (const r of rows) {
    const byName = new Map()
    const count = new Map()
    for (const x of r.answers || []) {
      const n = (count.get(x.q) || 0) + 1
      count.set(x.q, n)
      byName.set(n === 1 ? x.q : `${x.q} (${n})`, x.a)
    }
    lines.push([pacific(r.submitted_at || r.received_at), r.candidate, r.office, r.email, ...cols.map((c) => byName.get(c))].map(cell).join(','))
  }
  // The byte order mark at the front makes Excel read accented letters correctly.
  return '﻿' + lines.join('\r\n') + '\r\n'
}

export function csvName(now = new Date()) {
  return `endorsement-requests-${pacific(now.toISOString()).slice(0, 10)}.csv`
}
