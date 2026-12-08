// Pepper's Meds: keeping the family's phones in step through the family Google Sheet.
// Used by the app (to work out what changed on this phone and to take in other phones' changes) and by
// the Sheet's script (to merge what phones send). Pure functions, no screen, no network.
//
// Everything shared is cut into small records, each with a key:
//   person:<id>          a family member: name, dependent or caregiver, email, mobile number
//   fam                  family settings (the dependent's setup PIN)
//   prof:<pid>           a shared profile's settings (never a private one)
//   med:<pid>:<mid>      one medication            grp:<pid>:<gid>   one group of pills
//   log:<pid>:<eid>      one check-off             meal:<pid>:<t>    one "I just ate"
//   wake:<pid>:<t>       one "I'm up"
// A phone remembers a fingerprint of every record as it last agreed with the Sheet. Anything whose
// fingerprint differs has changed on this phone and is sent. The newest change to a record wins.
(function (root) {
  'use strict';
  var MIN = 60e3;
  // Profile fields that stay on each phone: the record's parts travel on their own, and some settings
  // (paused alarms, the last day closed) belong to one phone only.
  var LOCAL = { meds: 1, groups: 1, log: 1, meals: 1, wakes: 1, closed: 1, mutedUntil: 1 };
  var ORDER = { person: 0, fam: 1, prof: 2, med: 3, grp: 4, log: 5, meal: 6, wake: 7 };

  // A stable text form of a value: object keys sorted, undefined dropped.
  function canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  }
  // A short fingerprint (two 32-bit hashes) of a record's text.
  function hash(v) {
    var s = canon(v), h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 ^= c; h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0; h2 ^= h2 >>> 13;
    }
    return h1.toString(36) + '.' + h2.toString(36);
  }
  function kindOf(k) { return k.split(':')[0]; }
  function pidOf(k) { return k.split(':')[1]; }
  function isShared(p) { return !!(p && p.shareWith && p.shareWith.length); }
  function strip(o) { var r = {}; Object.keys(o).forEach(function (k) { if (k.charAt(0) !== '_' && o[k] !== undefined) r[k] = o[k]; }); return r; }
  function rid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // Every check-off gets an id once. Missed doses filled in automatically at the end of a day get an id made
  // from what they are, so two phones closing out the same day make the same entry, not two.
  function ensureIds(p) {
    var seen = {};
    (p.log || []).forEach(function (e) {
      var sig = e.medId + '|' + (e.gid || '') + '|' + e.due;
      if (e.kind === 'missed' && e.by === 'auto') { seen[sig] = (seen[sig] || 0) + 1; if (!e.id) e.id = 'a' + hash(p.id + '|' + sig + '|' + seen[sig]).replace('.', ''); }
      else if (!e.id) e.id = 'e' + rid();
    });
  }

  // Everything this phone shares, as records.
  function records(S) {
    var out = {}, em = S.emails || {}, ph = S.phones || {};
    (S.people || []).forEach(function (x, i) { out['person:' + x.id] = { id: x.id, name: x.name, kid: !!x.kid, email: em[x.id] || '', phone: ph[x.id] || '', _o: i }; });
    if (S.pin) out.fam = { pin: S.pin };
    (S.profiles || []).forEach(function (p) {
      if (!isShared(p)) return;
      ensureIds(p);
      var pr = {};
      Object.keys(p).forEach(function (k) { if (!LOCAL[k] && k.charAt(0) !== '_' && p[k] !== undefined) pr[k] = p[k]; });
      out['prof:' + p.id] = pr;
      (p.meds || []).forEach(function (m, i) { var r = strip(m); r._o = i; out['med:' + p.id + ':' + m.id] = r; });
      (p.groups || []).forEach(function (g, i) { var r = strip(g); r._o = i; out['grp:' + p.id + ':' + g.id] = r; });
      (p.log || []).forEach(function (e) { out['log:' + p.id + ':' + e.id] = strip(e); });
      (p.meals || []).forEach(function (t) { out['meal:' + p.id + ':' + t] = { t: t }; });
      (p.wakes || []).forEach(function (t) { out['wake:' + p.id + ':' + t] = { t: t }; });
    });
    return out;
  }
  function fingerprints(S) { var r = records(S), o = {}; Object.keys(r).forEach(function (k) { o[k] = hash(r[k]); }); return o; }

  // What changed on this phone since it last agreed with the Sheet. A record that is gone sends a removal.
  function diff(S, known) {
    var cur = records(S), out = [];
    Object.keys(cur).forEach(function (k) { var h = hash(cur[k]); if (known[k] !== h) out.push({ k: k, d: cur[k], h: h }); });
    Object.keys(known).forEach(function (k) { if (!(k in cur)) out.push({ k: k, d: null, h: 'x' }); });
    return out.sort(function (a, b) { return ORDER[kindOf(a.k)] - ORDER[kindOf(b.k)]; });
  }

  // Take in records from the Sheet. `known` is updated to match, so they are not sent back.
  // A profile that is private on this phone and belongs to this phone's person is never touched.
  function apply(S, recs, viewer, known) {
    S.people = S.people || []; S.profiles = S.profiles || []; S.emails = S.emails || {}; S.phones = S.phones || {};
    var touched = {}, removedPeople = [];
    var findP = function (id) { return S.profiles.filter(function (x) { return x.id === id; })[0]; };
    var mine = function (p) { return p && p.owner === viewer && !isShared(p); };
    var dropProfile = function (p) {
      S.profiles = S.profiles.filter(function (x) { return x !== p; });
      Object.keys(known).forEach(function (k) { if (k !== 'fam' && kindOf(k) !== 'person' && pidOf(k) === p.id) delete known[k]; });
    };
    recs.slice().sort(function (a, b) { return ORDER[kindOf(a.k)] - ORDER[kindOf(b.k)]; }).forEach(function (r) {
      var kind = kindOf(r.k), parts = r.k.split(':'), d = r.d;
      if (kind === 'person') {
        var id = parts[1], x = S.people.filter(function (y) { return y.id === id; })[0];
        if (!d) {
          if (x) { S.people = S.people.filter(function (y) { return y !== x; }); removedPeople.push(id); }
          delete S.emails[id]; delete S.phones[id];
          S.profiles.filter(function (p) { return p.owner === id; }).forEach(dropProfile);
        } else {
          if (!x) { x = { id: id }; S.people.push(x); }
          x.name = d.name; if (d.kid) x.kid = true; else delete x.kid; x._o = d._o;
          S.emails[id] = d.email || ''; S.phones[id] = d.phone || '';
          touched.people = 1;
        }
      } else if (kind === 'fam') { if (d && d.pin) S.pin = d.pin; }
      else {
        var pid = parts[1], p = findP(pid);
        if (mine(p)) return;
        if (kind === 'prof') {
          if (!d) { if (p) dropProfile(p); }
          else {
            if (!p) { p = { id: pid, meds: [], groups: [], log: [], meals: [], wakes: [] }; S.profiles.push(p); }
            Object.keys(p).forEach(function (k) { if (!LOCAL[k] && k !== 'id' && !(k in d)) delete p[k]; });
            Object.keys(d).forEach(function (k) { if (!LOCAL[k]) p[k] = JSON.parse(JSON.stringify(d[k])); });
          }
        } else if (p) {
          var id2 = parts.slice(2).join(':');
          if (kind === 'med' || kind === 'grp' || kind === 'log') {
            var arr = kind === 'med' ? 'meds' : kind === 'grp' ? 'groups' : 'log';
            p[arr] = (p[arr] || []).filter(function (o) { return o.id !== id2; });
            if (d) p[arr].push(JSON.parse(JSON.stringify(d)));
            touched[pid] = 1;
          } else {
            var arr2 = kind === 'meal' ? 'meals' : 'wakes', t = +id2;
            p[arr2] = (p[arr2] || []).filter(function (v) { return v !== t; });
            if (d) p[arr2].push(t);
          }
        }
      }
      if (r.k in known || d) { if (d) known[r.k] = hash(d); else delete known[r.k]; }
    });
    // Put things back in order: people and meds as the Sheet has them, check-offs by time.
    var byO = function (a, b) { return (a._o == null ? 1e9 : a._o) - (b._o == null ? 1e9 : b._o); };
    S.people.sort(byO).forEach(function (x) { delete x._o; });
    S.profiles.forEach(function (p) {
      (p.meds || []).sort(byO).forEach(function (m) { delete m._o; });
      (p.groups || []).sort(byO).forEach(function (g) { delete g._o; });
      if (touched[p.id]) (p.log || []).sort(function (a, b) { return a.t - b.t; });
      (p.meals || []).sort(function (a, b) { return a - b; }); (p.wakes || []).sort(function (a, b) { return a - b; });
    });
    return { removedPeople: removedPeople };
  }

  // ---------- the Sheet's side ----------
  // store: { rev: n, recs: { key: { k, rev, u, x, d } } }. Merges what a phone sent. The newest change wins.
  // Two check-offs for the same dose (same med, due within 2 minutes) keep the first; a dose really taken
  // replaces a "missed" that a phone filled in at midnight.
  function merge(store, incoming, by) {
    var notes = [], changed = [];
    var put = function (k, u, d) { var r = { k: k, rev: ++store.rev, u: u, by: by, x: !d, d: d || null }; store.recs[k] = r; changed.push(k); return r; };
    var live = function (k) { var r = store.recs[k]; return r && !r.x ? r : null; };
    var logsByMed = {};
    Object.keys(store.recs).forEach(function (k) {
      var r = store.recs[k];
      if (r.x || kindOf(k) !== 'log' || !r.d) return;
      var key = pidOf(k) + '|' + r.d.medId; (logsByMed[key] = logsByMed[key] || []).push(r);
    });
    var near = function (a, b) { return a != null && b != null && Math.abs(a - b) < 2 * MIN; };
    var human = function (d) { return !(d.kind === 'missed' && d.by === 'auto'); };
    var stale = [];
    incoming.forEach(function (rec) {
      var cur = store.recs[rec.k], u = +rec.u || 0;
      if (cur && cur.u > u) { stale.push(rec.k); return; }
      var d = rec.d;
      if (kindOf(rec.k) === 'log' && d && !live(rec.k)) {
        var key = pidOf(rec.k) + '|' + d.medId, same = (logsByMed[key] || []).filter(function (o) { return !o.x && o.k !== rec.k && near(o.d.due, d.due); });
        if (!human(d)) {
          if (same.some(function (o) { return human(o.d); })) { put(rec.k, u, null); return; }
        } else {
          var first = same.filter(function (o) { return human(o.d); })[0];
          if (first) {
            put(rec.k, u, null);
            notes.push({ k: rec.k, pid: pidOf(rec.k), medId: d.medId, by: first.d.by, t: first.d.t, kind: first.d.kind });
            return;
          }
          same.filter(function (o) { return !human(o.d); }).forEach(function (o) { var nr = put(o.k, Math.max(u, o.u), null); o.x = true; return nr; });
        }
        var nr2 = put(rec.k, u, d); (logsByMed[key] = logsByMed[key] || []).push(nr2);
        return;
      }
      put(rec.k, u, d);
    });
    return { changed: changed, notes: notes, stale: stale };
  }
  // The profiles a person may see: their own, and those shared with them.
  function visibleTo(store, viewer) {
    var out = [];
    Object.keys(store.recs).forEach(function (k) {
      var r = store.recs[k];
      if (kindOf(k) !== 'prof' || r.x || !r.d) return;
      if (r.d.owner === viewer || (r.d.shareWith || []).indexOf(viewer) >= 0) out.push(pidOf(k));
    });
    return out;
  }
  // Records newer than `since` that this person may see. A first sync skips removals.
  // `has`: the profiles the phone already holds. One it can now see but does not hold comes in full.
  function pull(store, since, viewer, has) {
    var vis = visibleTo(store, viewer), ok = {}, held = {};
    vis.forEach(function (id) { ok[id] = 1; });
    (has || []).forEach(function (id) { held[id] = 1; });
    var out = [];
    Object.keys(store.recs).forEach(function (k) {
      var r = store.recs[k], kind = kindOf(k), whole = kind !== 'person' && kind !== 'fam' && has && !held[pidOf(k)];
      if ((r.rev <= since && !whole) || ((since === 0 || whole) && r.x)) return;
      if (kind !== 'person' && kind !== 'fam' && !ok[pidOf(k)]) return;
      out.push({ k: k, d: r.x ? null : r.d, u: r.u });
    });
    out.sort(function (a, b) { return ORDER[kindOf(a.k)] - ORDER[kindOf(b.k)]; });
    return { recs: out, vis: vis, rev: store.rev };
  }
  // ---------- one sync round on a phone ----------
  // prepare(): what to send. finish(): take in the reply. Changes made on the phone while the request was out
  // are kept and go out next time; the Sheet's copy of those records is not applied over them.
  function prepare(S, link, now) {
    link.known = link.known || {};
    // A phone joining the family takes the family's copy first and sends nothing of its own that round.
    var sent = link.joining ? [] : diff(S, link.known), snap = fingerprints(S);
    var has = (S.profiles || []).map(function (p) { return p.id; });
    return { sent: sent, snap: snap, body: { a: 'sync', since: link.rev || 0, has: has, recs: sent.map(function (x) { return { k: x.k, d: x.d, u: now }; }) } };
  }
  function finish(S, link, prep, res) {
    var known = link.known;
    prep.sent.forEach(function (x) { if (x.d) known[x.k] = x.h; else delete known[x.k]; });
    var cur = fingerprints(S);
    var recs = (res.recs || []).filter(function (r) { return cur[r.k] === prep.snap[r.k]; });
    var out = apply(S, recs, S.viewer, known);
    // Profiles no longer shared with this phone's person disappear from it.
    var vis = {}; (res.vis || []).forEach(function (id) { vis[id] = 1; });
    var gone = (S.profiles || []).filter(function (p) { return p.owner !== S.viewer && !vis[p.id] && ('prof:' + p.id) in prep.snap; });
    gone.forEach(function (p) {
      S.profiles = S.profiles.filter(function (x) { return x !== p; });
      Object.keys(known).forEach(function (k) { if (k !== 'fam' && kindOf(k) !== 'person' && pidOf(k) === p.id) delete known[k]; });
    });
    if (res.rev != null) link.rev = res.rev;
    link.joining = false;
    return { applied: recs.length, dropped: gone.map(function (p) { return p.id; }), removedPeople: out.removedPeople, notes: res.notes || [] };
  }

  // Rebuild the family from the Sheet's records (the script uses this for emails).
  function family(store) {
    var S = { people: [], profiles: [], emails: {}, phones: {} }, recs = [];
    Object.keys(store.recs).forEach(function (k) { var r = store.recs[k]; if (!r.x && r.d) recs.push({ k: k, d: r.d }); });
    apply(S, recs, '\u0000', {});
    return S;
  }

  var api = { canon: canon, hash: hash, ensureIds: ensureIds, records: records, fingerprints: fingerprints, diff: diff, apply: apply, merge: merge, visibleTo: visibleTo, pull: pull, family: family, prepare: prepare, finish: finish, isShared: isShared, LOCAL: LOCAL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MedSync = api;
})(this);
