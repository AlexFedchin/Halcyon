# Repo notes

## Git
- After every change, commit and push to `origin` (main) without asking.

## Reporting changes
- Every visual change is reported in a Claude Artifact page, the project changelog
  (see "Changelog artifact" below). Add a new entry at the top for each change; don't make a new page each time.
  - Put a short summary of the change at the top of the entry.
  - Show each visual change as one picture with a before/after slider (drag to compare), and
    let every picture open full screen.
  - Capture "before" screenshots with the screenshot tour (`npm run smoke`, output in
    `tools/out/`) *before* making the change, and "after" shots from the same viewpoints after it.
  - Performance changes include the measured numbers (`tools/perf.js`, `tools/ablate.js`).
  - Don't include audio files.

## Changelog artifact
- "Halcyon changelog": https://claude.ai/artifact/7FcoeqCvDUv7boerxTxsEF (slug `32a14f59-287e-4ea4-bc3d-d1c76bdb9460`).
- Its source lives in `docs/changelog/` (index.html + img/). Add an `<article class="entry">` at the top of `<main>`
  (the index of entries builds itself), put new images in `docs/changelog/img/` named `<entry>-<view>-before|after.jpg`
  (1280x720 JPG), then republish the folder to the same slug (patch mode, list the new files).

## Workflow
- Screenshot tour: `npx electron tools/smoke.js [names]` → `tools/out/*.png`; contact sheets with `python tools/sheet.py`.
- Frame-time probe in a real window: `npx electron tools/perf.js high`; feature cost: `npx electron tools/ablate.js high`.
- Logs: `logs/` (repo) or `HalcyonLogs/` (next to the portable exe); F8 writes screenshot + state to `reports/`.
- Furniture, props and objects: look on Sketchfab first (CC BY/CC0, inspect thumbnails, polycount); build procedurally only when nothing suitable exists.
- New textures come from ambientCG, sounds from Freesound (CC0), models from Sketchfab (CC BY/CC0, inspect thumbnails first); add them to the scripts in `scripts/assets/` so they can be rebuilt, and keep the CREDITS files up to date.
