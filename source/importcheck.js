// Tests for importing meds from sheet rows. Run: TZ=America/New_York node importcheck.js
const I = require('./importer.js');
const E = require('./engine.js');
let fails = 0;
function ok(c, msg) { if (!c) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); }
const people = [{ id: 'kid', name: 'Dependent', kid: true }, { id: 'p1', name: 'Caregiver 1' }, { id: 'p2', name: 'Caregiver 2' }];
const fam = () => ({
  people,
  profiles: [
    { id: 'kid', owner: 'kid', name: 'Dependent', meds: [{ id: 'c', name: 'Med C', qty: 1, dose: 'capsule', color: '#d93a2b', shape: 'capsule', freq: { type: 'daily', count: 2, minGapH: 8 }, afterMealMin: 15, strict: true, canSkip: false }], groups: [], log: [{ medId: 'c', kind: 'taken', t: 1, due: 1 }] },
    { id: 'p1prof', owner: 'p1', name: 'Caregiver 1', meds: [], groups: [] },
    { id: 'p2prof', owner: 'p2', name: 'Caregiver 2', meds: [], groups: [] }],
  defaultPerson: 'kid', year: 2026, canEdit: p => p.owner !== 'p2'
});
const H = I.headerRow();
const T = rows => [H].concat(rows.map(r => r.join('\t'))).join('\n');
const row = o => I.COLS.map(c => o[c.key] != null ? o[c.key] : '');

// 1. A full, valid sheet for Dependent: adds, updates by name, builds a group
{
  const ctx = fam();
  const text = T([
    row({ person: 'Dependent', name: 'Med C', qty: '1', form: 'capsule', how: 'Times a day', count: '2', gap: '8', after: '15', strict: 'Yes', skip: 'No', note: 'Full glass of water', onHand: '30' }),
    row({ name: 'Med D', how: 'Times a day', count: '1', apartH: '2', apartFrom: 'All', strict: 'yes', skip: 'no' }),
    row({ name: 'Med E', qty: '2', form: 'chewable', how: 'Set times', times: '9:00 AM', color: 'yellow', shape: 'oval' }),
    row({ name: 'Med F', how: 'Set times', times: '8:30 PM', strict: 'Yes', group: 'Night time pills' }),
    row({ name: 'Med G', form: 'gummy', how: 'Set times', times: '20:30', group: 'Night time pills', color: 'pink' }),
    row({ name: 'Antibiotic', how: 'Every few hours', hours: '8', start: '8 AM', max: '3', from: '12/7/2026', until: 'Dec 16, 2026' }),
    row({ name: 'Acid R', how: 'Any time', count: '1', beforeEating: 'Yes' }),
    row({ name: 'Med H', how: 'Before meals', meals: '12:00 PM, 6:00 PM', before: '30' }),
    row({ name: 'Weekly V', how: 'Set times', times: '10:00', days: 'Mon, Wed, Fri' })]);
  const r = I.check(text, ctx);
  ok(r.errors.length === 0, 'valid sheet has no errors ' + JSON.stringify(r.errors));
  const pl = r.plans[0];
  ok(pl.person.name === 'Dependent' && pl.add.length === 8 && pl.update.length === 1, 'Dependent: 8 to add, 1 to update');
  ok(pl.update[0].changes.join() === 'pills on hand,instructions', 'Med C changes: ' + pl.update[0].changes.join(', '));
  ok(pl.groups.length === 1 && pl.groups[0].members.join() === 'Med F,Med G' && pl.groups[0].freq.times[0] === '20:30', 'Night time pills group with 8:30 PM');
  const res = I.apply(r, (() => { let n = 0; return () => 'n' + (++n); })(), 1000);
  const p = ctx.profiles[0];
  ok(res[0].added === 8 && p.meds.length === 9, 'applied: 9 meds now');
  ok(p.meds.find(m => m.name === 'Med C').id === 'c' && p.log.length === 1, 'Med C kept its id, so its history stays');
  const d = p.meds.find(m => m.name === 'Med D');
  ok(d.apart.hours === 2 && d.apart.from === 'all' && d.strict === true && d.canSkip === false, 'Med D keep-apart and flags');
  const ab = p.meds.find(m => m.name === 'Antibiotic');
  ok(ab.freq.type === 'every' && ab.freq.hours === 8 && ab.freq.start === '08:00' && ab.maxPerDay === 3 && ab.from === '2026-12-07' && ab.until === '2026-12-16', 'Antibiotic: every 8 h from 8:00 AM, Dec 7 to Dec 16, max 3');
  ok(p.meds.find(m => m.name === 'Weekly V').days.join() === '1,3,5', 'Weekly V on Mon, Wed, Fri');
  ok(p.meds.find(m => m.name === 'Acid R').freq.beforeEating === true && p.meds.find(m => m.name === 'Med H').freq.meals.join() === '12:00,18:00', 'Acid R before eating; Med H before 12:00 and 18:00');
  ok(p.meds.find(m => m.name === 'Med E').color === '#f2c94c' && p.meds.find(m => m.name === 'Med E').shape === 'oval', 'colors and shapes');
  // the engine can schedule the imported profile
  const prof = Object.assign({ alarmStart: '09:00', alarmEnd: '24:00', meals: [] }, p);
  const items = E.plan(prof, new Date(2026, 11, 7, 8).getTime()).items;
  ok(items.some(i => i.medId === 'g:' + p.groups[0].id) && items.some(i => i.med.name === 'Antibiotic'), 'the engine schedules the imported meds and group');
}
// 2. Mistakes are reported by row and column, and nothing is applied
{
  const ctx = fam();
  const text = T([
    row({ name: 'Bad time', how: 'Set times', times: '9 AM, 25:00' }),
    row({ name: 'Bad how', how: 'Twice daily' }),
    row({ person: 'Grandma', name: 'Who', how: 'Any time' }),
    row({ name: 'No hours', how: 'Every few hours' }),
    row({ name: 'Dates', how: 'Times a day', from: '12/20/2026', until: '12/10/2026' }),
    row({ name: 'Apart', how: 'Times a day', apartH: '2', apartFrom: 'Med Z' }),
    row({ name: 'G1', how: 'Set times', times: '8:00 AM', group: 'Morning' }),
    row({ name: 'G2', how: 'Set times', times: '9:00 AM', group: 'Morning' }),
    row({ name: 'Yes?', how: 'Times a day', strict: 'maybe' }),
    row({ name: 'Bad how', how: 'Any time' }),
    row({ person: 'Caregiver 2', name: 'Private', how: 'Any time' })]);
  const r = I.check(text, ctx), at = (n, col) => r.errors.some(e => e.row === n && e.col === col);
  ok(at(2, 'Set times') && at(3, 'How often') && at(4, 'Person') && at(5, 'Every (hours)') && at(6, 'Last day') && at(7, 'Keep apart from') && at(9, 'Group') && at(10, 'Strict') && at(11, 'Medication') && at(12, 'Person'),
    'each mistake points to its row and column: ' + r.errors.map(e => e.row + ':' + e.col).join(', '));
  ok(r.errors.find(e => e.row === 2).msg.indexOf('"25:00"') >= 0, 'the message quotes what is wrong: ' + r.errors.find(e => e.row === 2).msg);
  let threw = false; try { I.apply(r, () => 'x', 0); } catch (e) { threw = true; }
  ok(threw && ctx.profiles[0].meds.length === 1, 'nothing is applied while there are errors');
}
// 3. Header in any order, extra columns, CSV with quotes, Excel-style values
{
  const ctx = fam();
  const csv = 'Notes from doctor,How often,Medication,Set times,Strict\n"say ""hi""",Set times,"Med Q, liquid","9:00 AM, 9:00 PM",TRUE\n';
  const r = I.check(csv, ctx);
  ok(r.errors.length === 0 && r.plans[0].add[0].name === 'Med Q, liquid' && r.plans[0].add[0].freq.times.join() === '09:00,21:00' && r.plans[0].add[0].strict === true, 'CSV with quotes and columns in any order');
  ok(r.warnings.some(w => /Notes from doctor/.test(w.msg)), 'unused column is mentioned');
}
// 4. Times and dates in many shapes
{
  const t = ['9', '9am', '9 AM', '9:30 p.m.', '21:00', '12:00 AM', '12 PM', '0:15', '13'].map(I.parseTime);
  ok(t.join() === '09:00,09:00,09:00,21:30,21:00,00:00,12:00,00:15,', 'times: ' + t.join());
  const d = ['12/7/2026', '2026-12-07', 'Dec 7, 2026', 'December 7', 'Mon, Dec 7, 2026', '2/30/2026', '12/7'].map(x => I.parseDate(x, 2026));
  ok(d.join() === '2026-12-07,2026-12-07,2026-12-07,2026-12-07,2026-12-07,,2026-12-07', 'dates: ' + d.join());
}
// 5. Blank Person column uses the person open in the app; empty paste is explained
{
  const r = I.check(T([row({ name: 'X', how: 'Any time' })]), Object.assign(fam(), { defaultPerson: 'p1' }));
  ok(r.plans[0].person.name === 'Caregiver 1', 'blank Person goes to the person open in the app');
  ok(I.check('', fam()).errors[0].msg.indexOf('Paste') >= 0, 'empty paste explained');
  ok(I.check('a\tb\nc\td', fam()).errors[0].col === 'Medication', 'missing header row explained');
}
// 6. Title rows above the header are skipped, and row numbers still match the sheet
{
  const text = 'Med setup\nOne row per medication.\n\n' + T([row({ name: 'Bad', how: 'Set times', times: 'noon-ish' })]);
  const r = I.check(text, fam());
  ok(r.errors.length === 1 && r.errors[0].row === 5 && r.errors[0].col === 'Set times', 'header on row 4: the bad row is reported as row 5');
}
console.log(fails ? fails + ' FAILED' : 'ALL PASS (import)');
