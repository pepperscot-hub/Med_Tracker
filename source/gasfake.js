// A small stand-in for Google Apps Script, enough to run dist-script/Code.gs in tests:
// a spreadsheet with tabs, script properties, a lock, email, triggers and a clock the test controls.
const fs = require('fs'), vm = require('vm'), path = require('path');

function makeSheet(name) {
  const sh = { name, rows: [], maxRows: 1000, frozen: 0 };
  const lastRow = () => { for (let i = sh.rows.length - 1; i >= 0; i--) if ((sh.rows[i] || []).some(v => v !== '' && v != null)) return i + 1; return 0; };
  const width = () => sh.rows.reduce((w, r) => Math.max(w, (r || []).length), 0);
  const store = v => typeof v === 'string' && v.charAt(0) === "'" ? v.slice(1) : v;
  const range = (r, c, nr, nc) => ({
    setValues(vals) {
      if (r + nr - 1 > sh.maxRows) throw new Error(`The coordinates of the range are outside the dimensions of the sheet (${name} row ${r + nr - 1} > ${sh.maxRows}).`);
      if (vals.length !== nr || vals.some(v => v.length !== nc)) throw new Error('The number of rows or columns in the data does not match the range.');
      vals.forEach((row, i) => { const t = sh.rows[r - 1 + i] = sh.rows[r - 1 + i] || []; row.forEach((v, j) => { t[c - 1 + j] = store(v); }); });
      return this;
    },
    setFontWeight() { return this; },
    getValues() { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { const v = (sh.rows[r - 1 + i] || [])[c - 1 + j]; row.push(v == null ? '' : v); } out.push(row); } return out; },
    getDisplayValues() { return this.getValues().map(row => row.map(v => v instanceof Date ? v.toISOString() : String(v))); }
  });
  Object.assign(sh, {
    getName: () => name,
    getRange: (r, c, nr, nc) => range(r, c, nr || 1, nc || 1),
    getDataRange: () => range(1, 1, Math.max(1, lastRow()), Math.max(1, width())),
    getLastRow: lastRow, getMaxRows: () => sh.maxRows,
    insertRowsAfter: (after, n) => { sh.maxRows += n; },
    setFrozenRows: n => { sh.frozen = n; },
    // Plain objects for test assertions: header -> value.
    table: () => { const head = sh.rows[0] || []; return sh.rows.slice(1, lastRow()).map(r => { const o = {}; head.forEach((h, i) => { o[h] = (r || [])[i]; }); return o; }); }
  });
  return sh;
}

function makeGas(opts) {
  opts = opts || {};
  const clock = { t: opts.t || Date.now() };
  const sheets = {}, props = {}, mail = [], triggers = [];
  const book = {
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = makeSheet(n)),
    sheets
  };
  if (opts.medSetup) { const s = book.insertSheet('Med setup'); s.rows = opts.medSetup.map(r => r.slice()); }
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (!a.length) super(clock.t); else super(...a); }
    static now() { return clock.t; }
  }
  const pad = n => String(n).padStart(2, '0');
  const DAYN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmt = (d, f) => {
    const h = d.getHours(), h12 = h % 12 || 12, ap = h < 12 ? 'AM' : 'PM';
    return f.replace(/yyyy|MMM|MM|dd|EEE|h:mm a|d/g, tok => ({ yyyy: d.getFullYear(), MMM: MON[d.getMonth()], MM: pad(d.getMonth() + 1), dd: pad(d.getDate()), EEE: DAYN[d.getDay()], 'h:mm a': `${h12}:${pad(d.getMinutes())} ${ap}`, d: d.getDate() })[tok]);
  };
  const ctx = {
    console, JSON, Math, Object, Array, String, Number, Boolean, Error, RegExp, isNaN, parseInt, parseFloat,
    Date: FakeDate,
    SpreadsheetApp: { getActive: () => book },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ s, setMimeType() { return this; }, getContent: () => s }) },
    Utilities: { formatDate: (d, tz, f) => fmt(new RealDate(+d), f) },
    Session: { getScriptTimeZone: () => 'America/New_York' },
    MailApp: { sendEmail: o => { mail.push(Object.assign({ at: clock.t }, o)); }, getRemainingDailyQuota: () => 100 },
    ScriptApp: {
      getProjectTriggers: () => triggers.map(t => ({ getHandlerFunction: () => t.fn })),
      newTrigger: fn => { const t = { fn }; const b = { timeBased: () => b, everyMinutes: n => { t.every = n + 'm'; return b; }, everyHours: n => { t.every = n + 'h'; return b; }, create: () => { triggers.push(t); return t; } }; return b; }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'dist-script', 'Code.gs'), 'utf8'), ctx, { filename: 'Code.gs' });
  const post = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  return { ctx, clock, book, sheets, props, mail, triggers, post, run: fn => ctx[fn]() };
}
module.exports = { makeGas };
