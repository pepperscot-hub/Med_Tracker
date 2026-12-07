# Pepper's Meds: source

The files at the top of this repository are the app itself, as GitHub Pages serves it. This folder holds what they are built from.

- `app.src.html`: the screens.
- `engine.js`: the scheduling rules (doses, keep-apart, meals, missed doses, catch up).
- `importer.js`: reading meds pasted from the Google Sheet template.
- `build.js`: `node build.js` makes two things: `index.html`, the claude.ai prototype with its test clock and made-up family, and `dist/`, the real app.
- `make_icons.py`: draws the Home Screen icons into `dist/`.

To publish a new version: run `node build.js` and `python3 make_icons.py`, then copy everything in `dist/` to the top of the repository.

## Keeping the family's data through updates

- The real app saves on the phone under the key `peppers-med-tracker` (the app's name for a few hours on Dec 6). That key never changes, even though the app is now called Pepper's Meds.
- When the shape of the saved data changes, raise `DATA_VERSION` and add one step to `MIGRATIONS`. Old steps are never edited or removed, so a phone that skipped several updates still runs every step in order.
- Before an update, a restore or a migration, the app keeps a copy of the data exactly as it was (the newest 3 copies are kept). Data it cannot read is set aside, never written over.
- The app's web address must never change: phones keep their data under it.

## Tests

- Engine: `TZ=America/New_York node test.js`, and the same for `latecheck.js`, `newtypes.js`, `closecheck.js`, `projcheck.js`, `catchcheck.js`, `importcheck.js`, `wakecheck.js`.
- Stress test: `SEED=7 TZ=America/New_York node fuzz.js 200 10`.
- Screens: `browser-tests/*.py` use Playwright and Chrome. Their file paths point at the build workspace, so adjust them before running elsewhere.

All names and medications in the tests and the prototype are made up.
