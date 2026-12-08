# Pepper's Meds: source

The files at the top of this repository are the app itself, as GitHub Pages serves it. This folder holds what they are built from. The `script` folder at the top holds the family Sheet's script.

- `app.src.html`: the screens.
- `engine.js`: the scheduling rules (doses, keep-apart, meals, missed doses, catch up).
- `importer.js`: reading meds from the Google Sheet template (pasted, or read from the family Sheet's Med setup tab).
- `report.js`: day summaries, refill estimates and the weekly email. Shared by the app and the family Sheet's script.
- `sync.js`: keeping phones in step through the family Sheet: what changed on a phone, taking in other phones' changes, and the Sheet's merge rules. Shared by the app and the script.
- `server.js`: the script's own part: reading and writing the Sheet's tabs, the family code check, and the late-dose, weekly and schedule emails.
- `build.js`: `node build.js` makes three things: `index.html`, the claude.ai prototype with its test clock and made-up family; `dist/`, the real app; and `dist-script/Code.gs`, the one file pasted into the family Sheet's Apps Script.
- `make_icons.py`: draws the Home Screen icons into `dist/`.

To publish a new version: run `node build.js` and `python3 make_icons.py`, copy everything in `dist/` to the top of the repository, and copy `dist-script/Code.gs` to `script/Code.gs`. If `Code.gs` changed, update the script in Apps Script with Deploy > Manage deployments > Edit > New version (never a new deployment, which changes its address).

## Keeping the family's data through updates

- The real app saves on the phone under the key `peppers-med-tracker` (the app's name for a few hours on Dec 6). That key never changes, even though the app is now called Pepper's Meds.
- When the shape of the saved data changes, raise `DATA_VERSION` and add one step to `MIGRATIONS`. Old steps are never edited or removed, so a phone that skipped several updates still runs every step in order.
- Before an update, a restore or a migration, the app keeps a copy of the data exactly as it was (the newest 3 copies are kept). Data it cannot read is set aside, never written over.
- The app's web address must never change: phones keep their data under it.
- Shared records in the family Sheet are keyed by ids that never change. A record that is removed keeps its row, marked removed.

## Tests

- Engine: `TZ=America/New_York node test.js`, and the same for `latecheck.js`, `newtypes.js`, `closecheck.js`, `projcheck.js`, `catchcheck.js`, `importcheck.js`, `wakecheck.js`.
- Family Sheet: `node build.js`, then `TZ=America/New_York node synccheck.js`. It runs the real `dist-script/Code.gs` in `gasfake.js`, a small stand-in for Google's services.
- Stress test: `SEED=7 TZ=America/New_York node fuzz.js 200 10`.
- Screens: `browser-tests/*.py` use Playwright and Chrome. `t21.py` links three phones through `fakescript.js`, a local stand-in for the published script. Their file paths point at the build workspace, so adjust them before running elsewhere.

All names, phone numbers, email addresses and medications in the tests and the prototype are made up.
