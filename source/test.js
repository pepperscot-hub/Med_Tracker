const E = require('./engine.js');
const { HR, MIN } = E;
let fails = 0;
const day = new Date(2026, 11, 2).getTime(); // Dec 2, 2026 local midnight
const at = (h, m = 0, plusDays = 0) => day + plusDays * 24 * HR + h * HR + m * MIN;
const fmt = t => { const d = new Date(t); return (d.getDate() !== 2 ? '+1d ' : '') + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : `\n   got  ${JSON.stringify(got)}\n   want ${JSON.stringify(want)}`));
}
const show = r => r.items.map(i => `${i.medId}@${fmt(i.due)}`);

// ---- Surgery: A every 6h; B every 6h, keep 3h from A ----
function surgery(bStrict) {
  return { alarmStart: '09:00', alarmEnd: '24:00', meals: [], log: [], meds: [
    { id: 'A', name: 'Pain Med A', freq: { type: 'every', hours: 6 }, maxPerDay: 4 },
    { id: 'B', name: 'Pain Med B', freq: { type: 'every', hours: 6 }, apart: { hours: 3, from: ['A'] }, strict: bStrict, maxPerDay: 4 },
  ] };
}
let p = surgery(true);
let r = E.plan(p, at(11, 50));
check('surgery: nothing taken -> A ready now, B waits 3h after it', r.items.slice(0, 2).map(i => [i.medId, i.status, fmt(i.due)]), [['A', 'due', '11:50'], ['B', 'upcoming', '14:50']]);
p.log.push({ medId: 'A', kind: 'taken', t: at(12), due: at(12) });
r = E.plan(p, at(12, 1));
check('surgery: A at 12 -> B 15, A 18, B 21, A 24, B 3, A 6', show(r), ['B@15:00', 'A@18:00', 'B@21:00', 'A@+1d 00:00', 'B@+1d 03:00', 'A@+1d 06:00']);
check('surgery: overnight doses quiet, no alarm', r.items.filter(i => i.quiet).map(i => i.medId), ['A', 'B', 'A']);
p.log.push({ medId: 'B', kind: 'taken', t: at(16), due: at(15) });
r = E.plan(p, at(16, 1));
check('surgery strict B taken 1h late -> A slides to 19:00', show(r).slice(0, 2), ['A@19:00', 'B@22:00']);
let p2 = surgery(false);
p2.log.push({ medId: 'A', kind: 'taken', t: at(12), due: at(12) }, { medId: 'B', kind: 'taken', t: at(16), due: at(15) });
r = E.plan(p2, at(16, 1));
check('surgery flexible B taken late -> A keeps own clock 18:00', show(r).slice(0, 2), ['A@18:00', 'B@22:00']);

// Overnight dose handled in the morning
let p3 = surgery(true);
p3.log.push({ medId: 'A', kind: 'taken', t: at(21), due: at(21) }, { medId: 'B', kind: 'taken', t: at(24), due: at(24) });
r = E.plan(p3, at(9, 10, 1));
check('morning: missed overnight doses show late+quiet, strict B first, no family alert', r.items.slice(0, 2).map(i => [i.medId, i.status, i.quiet, i.alertFamily]), [['B', 'late', true, false], ['A', 'upcoming', false, false]]);
p3.log.push({ medId: 'A', kind: 'taken', t: at(9, 10, 1), due: at(3, 0, 1) });
r = E.plan(p3, at(9, 11, 1));
check('morning: taking the 3am A at 9:10 -> B 12:10, A 15:10', show(r).slice(0, 2), ['B@+1d 12:10', 'A@+1d 15:10']);

// ---- Daily: C after meal 15 min 2x (8h gap, strict); D 1x keep 2h from all (strict); E 1x flexible ----
function daily() {
  return { alarmStart: '09:00', alarmEnd: '24:00', meals: [], log: [], meds: [
    { id: 'C', name: 'Med C', freq: { type: 'daily', count: 2, minGapH: 8 }, afterMealMin: 15, strict: true },
    { id: 'D', name: 'Med D', freq: { type: 'daily', count: 1 }, apart: { hours: 2, from: 'all' }, strict: true },
    { id: 'E', name: 'Med E', freq: { type: 'daily', count: 1 } },
    { id: 'F', name: 'Med F', freq: { type: 'fixed', times: ['20:30'] }, strict: true },
  ] };
}
let q = daily();
r = E.plan(q, at(9, 0));
check('daily 9:00 before eating: C waits for meal', r.items.filter(i => i.medId === 'C').map(i => i.status), ['meal', 'meal']);
q.meals.push(at(9, 30));
r = E.plan(q, at(9, 31));
const cItem = r.items.find(i => i.medId === 'C');
check('I just ate 9:30 -> C timer to 9:45', [cItem.status, fmt(cItem.due)], ['timer', '09:45']);
check('D lands 2h after C (11:45)', fmt(r.items.find(i => i.medId === 'D').due), '11:45');
q.log.push({ medId: 'C', kind: 'taken', t: at(9, 47), due: at(9, 45) });
q.log.push({ medId: 'E', kind: 'taken', t: at(10, 15), due: at(9, 0) });
r = E.plan(q, at(10, 16));
const dItem = r.items.find(i => i.medId === 'D');
check('E taken late 10:15 -> D moves to 12:15', fmt(dItem.due), '12:15');
check('D shows why it moved', dItem.why, 'waits 2 h after Med E');
check('C evening dose estimate 8h after first', fmt(r.items.find(i => i.medId === 'C').due), '17:47');
// D late -> family alert at +30
r = E.plan(q, at(12, 50));
const dLate = r.items.find(i => i.medId === 'D');
check('D 35 min late -> family alert', [dLate.status, dLate.alertFamily], ['late', true]);
q.log.push({ medId: 'D', kind: 'taken', t: at(16, 0), due: at(12, 15) });
q.meals.push(at(17, 0));
r = E.plan(q, at(17, 1));
check('dinner at 17:00 but D taken 16:00 -> C waits until 18:00', fmt(r.items.find(i => i.medId === 'C').due), '18:00');
check('fixed F stays 20:30', fmt(r.items.find(i => i.medId === 'F').due), '20:30');

// Flexible med yields to a strict one coming up
let w = daily();
w.meds.find(m => m.id === 'E').apart = { hours: 1, from: 'all' };
w.log.push({ medId: 'C', kind: 'taken', t: at(9, 0), due: at(9, 0) });
r = E.plan(w, at(9, 5));
check('flex E (keep 1h) does not crowd strict D', show(r).filter(s => /^[DE]/.test(s)), ['D@11:00', 'E@13:00']);

// Skip advances interval meds
let s = surgery(true);
s.log.push({ medId: 'A', kind: 'taken', t: at(12), due: at(12) }, { medId: 'B', kind: 'skipped', t: at(15, 10), due: at(15) });
r = E.plan(s, at(15, 11));
check('skip B at 15 -> next B 21:00', show(r).filter(x => x.startsWith('B'))[0], 'B@21:00');

// Grouping
const g = E.group([{ eff: at(9), status: 'due' }, { eff: at(9, 5), status: 'due' }, { eff: at(9, 30), status: 'upcoming' }]);
check('group doses within 10 min', g.map(x => x.items.length), [2, 1]);

// Simulation sanity: a week of history, no runaway loops, sensible counts
let sim = daily();
E.simulate(sim, at(7, 0, -6), at(23, 59, -1), mulberry(7));
const perDay = {};
sim.log.forEach(e => { const k = E.dayKey(e.due); perDay[k] = (perDay[k] || 0) + 1; });
check('sim: 6 days x 5 doses logged', Object.values(perDay), [5, 5, 5, 5, 5, 5]);
let sim2 = surgery(true);
E.simulate(sim2, at(10, 0, -3), at(8, 0), mulberry(3));
const counts = {}; sim2.log.forEach(e => counts[e.medId] = (counts[e.medId] || 0) + 1);
console.log('sim surgery counts', counts, 'kinds', sim2.log.reduce((a, e) => (a[e.kind] = (a[e.kind] || 0) + 1, a), {}));
// Interval sanity: consecutive A doses never under 6h apart
const aTimes = sim2.log.filter(e => e.medId === 'A' && e.kind === 'taken').map(e => e.t);
let minGap = Infinity; for (let i = 1; i < aTimes.length; i++) minGap = Math.min(minGap, aTimes[i] - aTimes[i - 1]);
check('sim: A never taken under 6h apart', minGap >= 6 * HR, true);
const all = sim2.log.filter(e => e.kind === 'taken').sort((a, b) => a.t - b.t);
let abMin = Infinity; for (let i = 1; i < all.length; i++) if (all[i].medId !== all[i - 1].medId) abMin = Math.min(abMin, all[i].t - all[i - 1].t);
check('sim: A and B never within 3h', abMin >= 3 * HR, true);

function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ---- Regression: a keep-apart med must not run away while its partner waits for a meal ----
{
  const r0 = daily(); r0.log.push({ medId: 'E', kind: 'taken', t: at(9), due: at(9) });
  const a1 = E.plan(r0, at(9, 1)).items.find(i => i.medId === 'D');
  const a2 = E.plan(r0, at(13, 0)).items.find(i => i.medId === 'D');
  check('no meal yet: D waits on C instead of a moving time', [a1.status, a1.waitFor, a1.alarm, a2.status], ['wait', 'Med C', false, 'wait']);
  r0.meals.push(at(13, 0));
  const a3 = E.plan(r0, at(13, 1)).items;
  check('meal at 1:00 PM: C 1:15, D gets a real time 3:15', [a3.find(i => i.medId === 'C').status, fmt(a3.find(i => i.medId === 'C').due), a3.find(i => i.medId === 'D').status, fmt(a3.find(i => i.medId === 'D').due)], ['timer', '13:15', 'upcoming', '15:15']);
  const r1 = daily(); r1.log.push({ medId: 'D', kind: 'taken', t: at(9, 10), due: at(9) }); r1.meals.push(at(9, 30));
  const c1 = E.plan(r1, at(9, 31)).items.find(i => i.medId === 'C');
  check('D taken anyway before breakfast: C waits 2 h after D (11:10)', fmt(c1.due), '11:10');
  // Walk the whole day with Next-dose jumps and no meals: must never loop
  const w2 = daily(); let T = at(8, 50), loops = 0;
  for (let k = 0; k < 30; k++) {
    const r = E.plan(w2, T), act = r.items.filter(i => i.status === 'due' || i.status === 'late');
    act.forEach(i => w2.log.push({ medId: i.medId, kind: 'taken', t: T, due: i.due }));
    if (act.length) continue;
    const nx = r.items.find(i => i.status !== 'meal' && i.status !== 'wait' && i.due > T + 30e3);
    if (!nx) break; T = nx.due; loops++;
  }
  check('stepping with no meals ends cleanly (E and F taken, C and D waiting)', w2.log.map(e => e.medId).sort().join(''), 'EF');
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
{
  // Regression: D's time is 2 h after C was actually taken, so at that moment D is due, not late
  const r2 = daily(); r2.meals.push(at(9, 30));
  r2.log.push({ medId: 'E', kind: 'taken', t: at(9), due: at(9) }, { medId: 'C', kind: 'taken', t: at(9, 45), due: at(9, 45) });
  const dd = E.plan(r2, at(11, 45)).items.find(i => i.medId === 'D');
  check('D at 11:45 (2 h after C) is due now, not late', [fmt(dd.due), dd.status, dd.lateMin], ['11:45', 'due', 0]);
}
console.log(fails ? `\n${fails} FAILED (incl. regressions)` : '\nALL PASS (incl. regressions)');
{
  // ---- Groups: pills taken together under one name ----
  const g = { alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [], log: [], meds: [
    { id: 'x', name: 'Med X', freq: { type: 'daily', count: 1 } },
    { id: 'y', name: 'Med Y', freq: { type: 'daily', count: 2, minGapH: 6 } },
    { id: 'z', name: 'Med Z', freq: { type: 'fixed', times: ['13:00'] } },
    { id: 'd', name: 'Med D', freq: { type: 'daily', count: 1 }, apart: { hours: 2, from: 'all' }, strict: true },
    { id: 'n', name: 'Med N', freq: { type: 'fixed', times: ['22:00'] }, apart: { hours: 1, from: ['y'] } }],
    groups: [{ id: 'am', name: 'Morning pills', members: ['x', 'y', 'z'], freq: { type: 'fixed', times: ['09:30'] } },
             { id: 'pm', name: 'Night time pills', members: ['y'], freq: { type: 'fixed', times: ['21:00'] } }] };
  let r = E.plan(g, at(9, 0));
  check('group: Morning pills is one dose at 9:30 with 3 pills', r.items.filter(i => i.med.group).map(i => [i.med.name, fmt(i.due), i.med.members.length]), [['Morning pills', '09:30', 3], ['Night time pills', '21:00', 1]]);
  check('group: members are not scheduled on their own', r.items.filter(i => ['x', 'y', 'z'].includes(i.medId)).length, 0);
  check('group: Med D keeps 2 h after Morning pills (11:30)', fmt(r.items.find(i => i.medId === 'd').due), '11:30');
  check('group: Med N keeps 1 h from Night time pills, which hold Med Y (22:00 ok)', fmt(r.items.find(i => i.medId === 'n').due), '22:00');
  const am = r.items.find(i => i.medId === 'g:am');
  E.logItem(g, am, 'taken', at(10, 0), 'Sam', ['z']);
  check('group: one tap logs every pill (Z marked not taken)', g.log.map(e => e.medId + ':' + e.kind).join(' '), 'x:taken y:taken z:skipped');
  r = E.plan(g, at(10, 1));
  check('group: taken 30 min late -> Med D moves to 12:00, group not repeated', [fmt(r.items.find(i => i.medId === 'd').due), r.items.some(i => i.medId === 'g:am')], ['12:00', false]);
  check('group: week records show each pill', E.dayRecords(g, E.dayKey(at(10))).map(x => x.medId + ':' + x.result).join(' '), 'x:ontime y:ontime z:skipped');
  // Simulated history with groups logs every pill
  const gs = JSON.parse(JSON.stringify(g)); gs.log = [];
  E.simulate(gs, at(7, 0, -3), at(23, 59, -1), mulberry(5));
  check('group: simulated history logs all 3 Morning pills per day', [-3, -2, -1].map(dd => gs.log.filter(e => e.gid === 'am' && E.dayKey(e.due) === E.dayKey(at(12, 0, dd))).length), [3, 3, 3]);
}
console.log(fails ? `\n${fails} FAILED (with groups)` : '\nALL PASS (with groups)');
{
  // ---- First-dose time for every-few-hours meds (Advil now, Tylenol 3 h later, each 6 h from itself) ----
  const at2 = (h, m = 0, d = 0) => at(h, m, d);
  const q = { alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [], log: [], meds: [
    { id: 'adv', name: 'Advil', freq: { type: 'every', hours: 6 } },
    { id: 'tyl', name: 'Tylenol', freq: { type: 'every', hours: 6, start: '12:00' } }] };
  let r = E.plan(q, at2(9, 0));
  check('start time: Advil ready now, Tylenol first dose at 12:00', r.items.slice(0, 2).map(i => [i.medId, i.status, fmt(i.due)]), [['adv', 'due', '09:00'], ['tyl', 'upcoming', '12:00']]);
  E.logItem(q, r.items[0], 'taken', at2(9, 5), 'test');
  r = E.plan(q, at2(9, 6));
  check('after Advil 9:05: Tylenol 12:00, Advil 15:05', r.items.slice(0, 2).map(i => i.medId + '@' + fmt(i.due)), ['tyl@12:00', 'adv@15:05']);
  E.logItem(q, r.items[0], 'taken', at2(12, 20), 'test');
  r = E.plan(q, at2(12, 21));
  const seq = r.items.map(i => i.medId + '@' + fmt(i.due)).slice(0, 4);
  check('each med stays 6 h from its own last dose', seq, ['adv@15:05', 'tyl@18:20', 'adv@21:05', 'tyl@+1d 00:20']);
  // Without start times both are ready together; taking one leaves the other on screen
  const q2 = { alarmStart: '09:00', alarmEnd: '24:00', meals: [], log: [], meds: [
    { id: 'adv', name: 'Advil', freq: { type: 'every', hours: 6 } }, { id: 'tyl', name: 'Tylenol', freq: { type: 'every', hours: 6 } }] };
  r = E.plan(q2, at2(9, 0));
  E.logItem(q2, r.items.find(i => i.medId === 'adv'), 'taken', at2(9, 0), 'test');
  r = E.plan(q2, at2(9, 1));
  check('taking only Advil leaves Tylenol ready', r.items.filter(i => i.status === 'due').map(i => i.medId), ['tyl']);
}
console.log(fails ? `\n${fails} FAILED (with start times)` : '\nALL PASS (with start times)');
