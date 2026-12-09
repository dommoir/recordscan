# Working on RecordScan

## Deploy rule (Dom, 2026-12-09): keep main quiet

Every push to `main` triggers a Netlify production deploy, which costs Dom 15 credits.
Branch deploys and deploy previews are free. Pushes to `main` also reach every user's
copy through their daily auto-update workflow (`.github/workflows/update.yml`).

- Do all work on the `dev` branch (or a feature branch merged into `dev`).
- Preview on the free branch deploy: https://dev--<site>.netlify.app (Dom has to enable
  branch deploys for `dev` in Netlify once).
- Batch changes. Never push or merge to `main` until Dom says "ship it".
- When shipping, merge `dev` into `main` in one go, so it is one paid deploy.
