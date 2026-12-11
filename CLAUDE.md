# Working on RecordScan

RecordScan is Dom's phone web app for scanning record labels, matching Discogs, logging vinyl and managing Discogs sales. One file of front end (`public/index.html`), one Netlify Function (`netlify/functions/api.mjs`), Netlify Blobs for storage, UK only.

## Deploy rule (Dom, 2026-12-09): keep main quiet

Every push to `main` triggers a Netlify production deploy, which costs Dom 15 credits.
Branch deploys and deploy previews are free. Pushes to `main` also reach every user's
copy through their daily auto-update workflow (`.github/workflows/update.yml`).

- Do all work on the `dev` branch (or a feature branch merged into `dev`).
- Preview on the free branch deploy: https://dev--recordscan.netlify.app
- Batch changes. Never push or merge to `main` until Dom says "ship it".
- When shipping, merge `dev` into `main` in one go, so it is one paid deploy.
- Check `git branch` before the first push of a session. Start on `dev`.

## Things that surprise people

- **Dev and live share the same data.** Netlify Blobs is site-wide, so a QR code, tracking number or order saved from the dev address shows up in the live app. Test on dev, but remember it is real data.
- **Passkeys are bound to the hostname.** Live passkeys do not work on the dev address. Sign in there with `ACCESS_PIN`, then add Face ID on dev.
- **Dev and live can run different builds against the same data.** If the live app shows something odd, check the footer build number first.
- **Env var changes need a redeploy.** An empty commit on the branch does it.

## Words Dom uses

- **"Ship it"**: merge `dev` into `main` in one go. Nothing else counts as permission to touch `main`.
- **"Push" / "push it"**: push to `dev` unless he says live. Ask if it is not clear.
- **"Wants"**: Dom's own Discogs wantlist, not demand for records. See `docs/` and the Project doc `wants-and-phases.md`.
- **"C&D"**: Royal Mail Click & Drop. Dom is on pay as you go (OLP), not a business (OBA) account, so the API gives posting and tracking but not labels or QR codes.
- **"The script"**: the Gmail Apps Script in `docs/gmail-qr.gs`, which sends Royal Mail QR codes to orders.

## How to work with Dom

- Apply the fix and send or push complete files. He gets stuck on surgical text edits, so no snippets to paste by hand.
- Short replies, light humour, no waffle. Do not sign off for the night.
- No em dashes anywhere (app text, docs, commit messages, chat). Use " - ".
- Never paste API keys, tokens or the CRON_KEY value into chat or files. Names of env vars only.
- When a request is one or two words and could mean two things, say what you think it means and ask yes or no before building.
- Order totals include postage (Discogs totals do not). UK only: Royal Mail, postcodes, GBP.

## Every change

1. Bump the version in all three places: `PAGE_BUILD` in `public/index.html`, `SERVER_BUILD` in `netlify/functions/api.mjs`, and `public/version.json` (build number, date, one plain sentence of notes).
2. Check the syntax before pushing: pull the biggest `<script>` out of `index.html` and run `node --check` on it, and run `node --check netlify/functions/api.mjs`. Unit-test pure functions where there are any.
3. Update the docs when behaviour changes: `GUIDE.md` (short, for users), `docs/MANUAL.md` (full steps), and the in-app Help box in `index.html`.
4. Commit with these two trailer lines at the end, then push the branch:
   - `Co-Authored-By: Claude <noreply@anthropic.com>`
   - the session link line, if the session gives one

## After each build, tell Dom what to look at

Name the three things to check on his phone, for example "footer says Build N, open an order, the card shows the QR". Syntax checks do not prove the screen looks right, so say what was not tested.
