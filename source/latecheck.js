// Validation: a strict dose taken 30 min late. Compare the rest of the day on-time vs 30 min late.
const E = require('./engine.js');
const { HR, MIN } = E;
const day = new Date(2026, 11, 2).getTime();
const at = (h, m = 0) => day + h * HR + m * MIN;
const f = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
let fails = 0;
const ok = (name, cond) => { if (!cond) fails++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };

function daily() {
  return { alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [at(9, 30)], log: [
    { medId: 'e', kind: 'taken', t: at(9, 0), due: at(9, 0) }], meds: [
    { id: 'c', name: 'Med C', freq: { type: 'daily', count: 2, minGapH: 8 }, afterMealMin: 15, strict: true },
    { id: 'd', name: 'Med D', freq: { type: 'daily', count: 1 }, apart: { hours: 2, from: 'all' }, strict: true },
    { id: 'e', name: 'Med E', freq: { type: 'daily', count: 1 } },
    { id: 'f', name: 'Med F', freq: { type: 'fixed', times: ['20:30'] }, strict: true }] };
}
function surgery(bStrict) {
  return { alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [], log: [
    { medId: 'a', kind: 'taken', t: at(12), due: at(12) }], meds: [
    { id: 'a', name: 'Pain Med A', freq: { type: 'every', hours: 6 }, maxPerDay: 4 },
    { id: 'b', name: 'Pain Med B', freq: { type: 'every', hours: 6 }, apart: { hours: 3, from: ['a'] }, strict: bStrict, maxPerDay: 4 }] };
}
function compare(title, mk, medId, due, lateMin, checkAt) {
  const onTime = mk(), late = mk();
  onTime.log.push({ medId, kind: 'taken', t: due, due });
  late.log.push({ medId, kind: 'taken', t: due + lateMin * MIN, due });
  const T = due + lateMin * MIN + MIN;
  const a = E.plan(onTime, T).items, b = E.plan(late, T).items;
  console.log(`\n${title}`);
  console.log('Dose        On time    30 min late   Moved');
  const rows = [];
  a.forEach((x, i) => {
    const y = b[i]; const sh = Math.round((y.due - x.due) / MIN);
    rows.push({ id: x.medId, sh, x, y });
    console.log(`${x.med.name.padEnd(11)} ${f(x.due).padStart(8)}   ${f(y.due).padStart(9)}    ${sh ? '+' + sh + ' min' : 'no change'}${y.quiet ? ' (overnight)' : ''}`);
  });
  return rows;
}

// 1) Strict Med C (after breakfast) taken 30 min late
let rows = compare('Med C (strict) due 9:45 AM, taken 10:15 AM', daily, 'c', at(9, 45), 30);
ok('Med D moves exactly +30 (keeps its 2 h gap)', rows.find(r => r.id === 'd').sh === 30);
ok('Med F (set time 8:30 PM) does not move', rows.find(r => r.id === 'f').sh === 0);
ok('Evening Med C keeps 8 h from the morning dose', rows.filter(r => r.id === 'c').every(r => r.sh === 30));

// While it is late but inside the window: no late flag, no family alert
let p = daily();
let it = E.plan(p, at(10, 10)).items.find(i => i.medId === 'c');
ok('25 min past due: still "due", no family alert', it.status === 'due' && !it.alertFamily);
it = E.plan(p, at(10, 16)).items.find(i => i.medId === 'c');
ok('31 min past due: "late" and family alerted', it.status === 'late' && it.alertFamily);
p.log.push({ medId: 'c', kind: 'taken', t: at(10, 15), due: at(9, 45) });
ok('Taken at 30 min counts as on time in history', E.dayRecords(p, E.dayKey(at(10))).find(r => r.medId === 'c').result === 'ontime');

// 2) Surgery: strict Pain Med B taken 30 min late
rows = compare('Pain Med B (strict) due 3:00 PM, taken 3:30 PM', () => surgery(true), 'b', at(15), 30);
ok('Every later dose slides the same +30 min', rows.every(r => r.sh === 30));
const lateP = surgery(true); lateP.log.push({ medId: 'b', kind: 'taken', t: at(15, 30), due: at(15) });
const seq = lateP.log.filter(e => e.kind === 'taken').map(e => ({ id: e.medId, t: e.t }))
  .concat(E.plan(lateP, at(15, 31)).items.map(i => ({ id: i.medId, t: i.due }))).sort((x, y) => x.t - y.t);
let minAB = Infinity, minSame = Infinity;
for (let i = 1; i < seq.length; i++) if (seq[i].id !== seq[i - 1].id) minAB = Math.min(minAB, seq[i].t - seq[i - 1].t);
['a', 'b'].forEach(id => { const ts = seq.filter(x => x.id === id).map(x => x.t); for (let i = 1; i < ts.length; i++) minSame = Math.min(minSame, ts[i] - ts[i - 1]); });
console.log(`Check: smallest A-B gap ${minAB / HR} h (needs 3), smallest same-med gap ${minSame / HR} h (needs 6)`);
ok('Gaps still hold after the shift', minAB >= 3 * HR && minSame >= 6 * HR);

rows = compare('Same, but Pain Med B set to Flexible', () => surgery(false), 'b', at(15), 30);
ok('Flexible: Pain Med A keeps its own clock', rows.filter(r => r.id === 'a').every(r => r.sh === 0));

// 3) A late dose that pushes another out of alarm hours gets flagged
const q = { alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [], log: [
  { medId: 'x', kind: 'taken', t: at(23, 0), due: at(22, 0) }], meds: [
  { id: 'x', name: 'Med X', freq: { type: 'fixed', times: ['22:00'] }, apart: { hours: 2, from: 'all' }, strict: true },
  { id: 'y', name: 'Med Y', freq: { type: 'fixed', times: ['23:30'] } }] };
it = E.plan(q, at(23, 1)).items.find(i => i.medId === 'y');
ok(`Med Y pushed from 11:30 PM to ${f(it.due)} is flagged as pushed into quiet hours`, it.pushedQuiet === true);
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
