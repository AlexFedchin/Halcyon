# Repo notes

## Git
- After every change, commit and push to `origin` (main) without asking. HTTPS push has no credentials here: push over SSH (`git push git@github.com:AlexFedchin/Halcyon.git main`).

## Reporting changes
- After every change, publish a NEW short Claude Artifact page for that change (never edit an earlier page).
  Keep its source in `docs/changes/<NN>-<slug>/` (index.html + img/) and list its link in "Change pages" below.
  - A short summary of the change at the top.
  - Each visual change as one picture with a before/after slider (drag to compare) that opens full screen.
  - Capture "before" screenshots with the screenshot tour (`npx electron tools/smoke.js`, output in
    `tools/out/`) *before* making the change, and "after" shots from the same viewpoints after it.
  - Performance changes include the measured numbers (`tools/perf.js`, `tools/ablate.js`).
  - Don't include audio files.

## Change pages
- Earlier changes (performance pass, Frutiger Aero look): the "Halcyon changelog" page,
  https://claude.ai/artifact/7FcoeqCvDUv7boerxTxsEF (source in `docs/changelog/`; no longer updated).
- 03 Continuous railings and interiors: https://claude.ai/artifact/CJPnFuCLQbij1RwpiJMFi4 (`docs/changes/03-railings-interiors/`)
- 04 F8 report comment box: https://claude.ai/artifact/4XXxMAWXR5RbedN2R2ARwm (`docs/changes/04-f8-comment/`)
- 05 Report fixes, real lamp light, far grass, new music: https://claude.ai/artifact/FbMGLoVgZXnaqKAZX2r9Er (`docs/changes/05-report-fixes/`)
- 06 All 27 evening reports fixed, liquid-glass menus: https://claude.ai/artifact/UANxNwg6YM3ochboBDS3aE (`docs/changes/06-report-fixes-glass/`)
- 07 Spire beacon reachable: https://claude.ai/artifact/Dfy41eiEoofXKuiA5h4cKz (`docs/changes/07-spire-beacon/`)
- 08 Creature shows itself, attendants hunt, pause fix: https://claude.ai/artifact/Ko4eUfWFJWMBCeUuibx2a8 (`docs/changes/08-creature-attendants/`)
- 09 Black screen after a window resize: https://claude.ai/artifact/2Dh51FmKDKTZnWnrLTjcMa (`docs/changes/09-resize-black/`)

## Workflow
- Screenshot tour: `npx electron tools/smoke.js [names]` → `tools/out/*.png`; contact sheets with `python tools/sheet.py`.
- All test tools run headless (offscreen, muted): the user must never see or hear a test run. Never open a visible window.
- Frame-time probe: `npx electron tools/perf.js high`; feature cost: `npx electron tools/ablate.js high` (both offscreen).
- Scripted checks: `npx electron tools/probe.js steps.json` runs `[{js}, {wait}, {shot}, {size}]` steps against the live game (`window.__H`).
- Logs: `logs/` (repo) or `HalcyonLogs/` (next to the portable exe); F8 writes screenshot + state to `reports/`.
- Furniture, props and objects: look on Sketchfab first (CC BY/CC0, inspect thumbnails, polycount); build procedurally only when nothing suitable exists.
- New textures come from ambientCG, sounds from Freesound (CC0), models from Sketchfab (CC BY/CC0, inspect thumbnails first); add them to the scripts in `scripts/assets/` so they can be rebuilt, and keep the CREDITS files up to date.
