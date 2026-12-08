// A local stand-in for the family Sheet's web app, for browser tests. Runs the real dist-script/Code.gs.
//   POST /exec        the app's requests (doPost)
//   POST /run/<fn>    run checkLate or weeklySend
//   POST /clock       {"t": ms} set the script's clock
//   GET  /state       tabs, emails, properties
process.env.TZ = process.env.TZ || 'America/New_York';
const http = require('http'), { makeGas } = require('./gasfake.js');
const medSetup = [['Med setup'], ['One row per medication.'], ['Yellow = fill in.'], ['Person', 'Medication', 'Pills per dose', 'What it is', 'How often', 'Every (hours)', 'First dose at', 'Times a day', 'Hours apart', 'Set times'],
  ['Ava', 'Vitamin V', '1', 'gummy', 'Set times', '', '', '', '', '6:00 PM']];
const gas = makeGas({ medSetup });
const port = +process.argv[2] || 8770;
http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    try {
      let out;
      if (req.url === '/exec') out = gas.post(JSON.parse(body));
      else if (req.url.indexOf('/run/') === 0) { gas.run(req.url.slice(5)); out = { ok: true }; }
      else if (req.url === '/clock') { gas.clock.t = JSON.parse(body).t; out = { ok: true }; }
      else if (req.url === '/state') {
        const tabs = {}; Object.keys(gas.sheets).forEach(n => { tabs[n] = gas.sheets[n].table ? gas.sheets[n].table() : null; });
        out = { tabs, mail: gas.mail, props: gas.props, triggers: gas.triggers };
      } else out = { ok: false, err: 'no such path' };
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out, (k, v) => v instanceof Date ? v.toISOString() : v));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ ok: false, err: 'server', msg: String(e && e.stack || e) })); }
  });
}).listen(port, '127.0.0.1', () => console.log('fake script on', port));
