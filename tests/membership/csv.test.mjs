// The CSV download on the Endorsement requests screen. No server or database needed.
// All people are made up.
import {buildCsv, csvName, pacific, safe, cell} from '../../studio/components/endorsementCsv.js'

let pass = 0, failed = 0
const ok = (name, cond, detail = '') => { cond ? pass++ : failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + detail}`) }

// A small, correct CSV reader so the test checks what a spreadsheet would see.
function parse(text) {
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\r' && text[i + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++ }
    else field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

const row = (id, when, candidate, office, email, answers) => ({id, submitted_at: when, received_at: when, candidate, office, email, answers})

console.log('== Dates ==')
ok('winter time is Pacific standard', pacific('2026-12-02T01:38:00.000Z') === '2026-12-01 17:38', pacific('2026-12-02T01:38:00.000Z'))
ok('summer time is Pacific daylight', pacific('2027-07-01T19:05:00.000Z') === '2027-07-01 12:05', pacific('2027-07-01T19:05:00.000Z'))
ok('midnight shows as 00, not 24', pacific('2026-12-02T08:00:00.000Z') === '2026-12-02 00:00', pacific('2026-12-02T08:00:00.000Z'))
ok('a missing or broken date is left blank', pacific(null) === '' && pacific('not a date') === '')
ok('the file is named for today in Pacific time', csvName(new Date('2026-12-02T07:59:00.000Z')) === 'endorsement-requests-2026-12-01.csv' && csvName(new Date('2026-12-02T08:01:00.000Z')) === 'endorsement-requests-2026-12-02.csv')

console.log('\n== Cells ==')
ok('plain text stays plain', cell('City Council') === 'City Council')
ok('a comma puts the cell in quotes', cell('Santa Barbara, CA') === '"Santa Barbara, CA"')
ok('a quote is doubled inside quotes', cell('She said "yes"') === '"She said ""yes"""')
ok('a line break stays inside one cell', cell('one\ntwo') === '"one\ntwo"' && cell('one\r\ntwo') === '"one\r\ntwo"')
ok('missing values become empty cells', cell(null) === '' && cell(undefined) === '')
ok('an equals sign at the start is made harmless', safe('=HYPERLINK("http://evil.example","click")') === `'=HYPERLINK("http://evil.example","click")`)
ok('plus and minus at the start are made harmless', safe('+cmd|calc') === "'+cmd|calc" && safe('-cmd|calc') === "'-cmd|calc" && safe('-2+3') === "'-2+3", safe('-2+3'))
ok('an at sign at the start is made harmless', safe('@SUM(1+1)') === "'@SUM(1+1)")
ok('a tab or return at the start is made harmless', safe('\t=1+1') === "'\t=1+1" && safe('\r=1+1') === "'\r=1+1")
ok('a phone number with a plus is left alone', safe('+1 (805) 555-0100') === '+1 (805) 555-0100' && safe('805-555-0100') === '805-555-0100')
ok('a formula that only looks like a number is not left alone', safe('+1+cmd|calc') === "'+1+cmd|calc")

console.log('\n== The file ==')
const q = ['Email Address', "Candidate's Full Name", 'Phone Number', 'Office/Position Sought', 'Why do you want to run?']
const a = row('1', '2026-12-02T01:38:00.000Z', 'Ana Test', 'City Council', 'ana@example.org', [
  {q: q[0], a: 'ana@example.org'}, {q: q[1], a: 'Ana Test'}, {q: q[2], a: '+1 805-555-0100'}, {q: q[3], a: 'City Council'}, {q: q[4], a: 'Housing, schools, and "safe streets".\nSecond line.'},
])
const b = row('2', '2026-11-20T18:00:00.000Z', 'Bo Example', 'School Board', 'bo@example.org', [
  {q: q[0], a: 'bo@example.org'}, {q: q[1], a: 'Bo Example'}, {q: q[3], a: 'School Board'}, {q: q[4], a: '=1+1'},
])
const text = buildCsv([a, b])
ok('the file starts with the Excel byte order mark', text.charCodeAt(0) === 0xfeff)
ok('lines end with a return and line feed', text.endsWith('\r\n') && !/(^|[^\r])\n/.test(text.slice(1).replace(/"(?:[^"]|"")*"/g, '""')))
const t = parse(text.slice(1))
ok('there is one header line and one line per request', t.length === 3, String(t.length))
ok('the first four columns lead the header', t[0].slice(0, 4).join('|') === 'Submitted (Pacific time)|Candidate|Office|Email', t[0].slice(0, 4).join('|'))
ok('every question is a column, in form order', t[0].slice(4).join('|') === q.join('|'), t[0].slice(4).join('|'))
ok('every line has the same number of cells', t.every((r) => r.length === t[0].length), t.map((r) => r.length).join(','))
ok('the first request reads back the same', t[1][0] === '2026-12-01 17:38' && t[1][1] === 'Ana Test' && t[1][2] === 'City Council' && t[1][3] === 'ana@example.org')
ok('a phone number keeps its plus', t[1][4 + 2] === '+1 805-555-0100', t[1][6])
ok('commas, quotes and line breaks read back the same', t[1][4 + 4] === 'Housing, schools, and "safe streets".\nSecond line.', JSON.stringify(t[1][8]))
ok('a response that skipped a question has an empty cell there', t[2][4 + 2] === '')
ok('a formula typed into an answer is made harmless', t[2][4 + 4] === "'=1+1", t[2][8])

console.log('\n== When the form changes ==')
const c = row('3', '2027-01-05T20:00:00.000Z', 'Cy Sample', '', 'cy@example.org', [
  {q: q[0], a: 'cy@example.org'}, {q: 'Do you have a campaign website?', a: 'https://cy.example.org'}, {q: q[1], a: 'Cy Sample'},
])
const t2 = parse(buildCsv([c, a]).slice(1))
ok('a newer question gets its own column and older ones stay', t2[0].includes('Do you have a campaign website?') && q.every((x) => t2[0].includes(x)), t2[0].join('|'))
ok('older responses are empty under the newer question', t2[2][t2[0].indexOf('Do you have a campaign website?')] === '')
const dup = row('4', '2027-01-06T20:00:00.000Z', 'Di Dup', '', '', [{q: 'Reference', a: 'one'}, {q: 'Reference', a: 'two'}])
const t3 = parse(buildCsv([dup]).slice(1))
ok('a question asked twice becomes two columns', t3[0].slice(4).join('|') === 'Reference|Reference (2)' && t3[1].slice(4).join('|') === 'one|two', JSON.stringify(t3))

console.log('\n== Edges ==')
const none = parse(buildCsv([]).slice(1))
ok('no requests gives just the header', none.length === 1 && none[0].join('|') === 'Submitted (Pacific time)|Candidate|Office|Email')
const noDate = parse(buildCsv([row('5', null, 'No Date', '', '', [])]).slice(1))
ok('a request with no date still gets a line', noDate.length === 2 && noDate[1][0] === '' && noDate[1][1] === 'No Date')
const shownOnly = parse(buildCsv([b]).slice(1))
ok('only the rows passed in are in the file (so a search narrows it)', shownOnly.length === 2 && shownOnly[1][1] === 'Bo Example')
ok('the file is plain text with no stray characters besides the byte order mark', /^[\x20-\x7e\r\n\t]*$/.test(text.slice(1)))

console.log(`\n${pass} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
