# Halcyon

*An island that remembers you.*

Halcyon is a first-person exploration game in the Frutiger Aero style: glossy white architecture,
glass towers, wind turbines, a turquoise lagoon, floating bubbles and an endless blue sky. It is
paradise. For a while.

You have five days on the island. Each day you gather four light orbs, wake that day's beacon,
then walk back to your lodge to sleep. Every morning the island is a little less perfect, and the
nights get worse.

| Day | Daytime | Night |
|---|---|---|
| 1 | Perfect. Bright sky, birds, butterflies, bubbles. | Stars, fireflies, crickets. Nothing to fear. |
| 2 | Almost perfect. | Lamps flicker. Something stands at the edge of the light. |
| 3 | More clouds; the music bends; white figures stand where they shouldn't. | The Attendants move whenever you aren't looking at them. |
| 4 | Overcast; trees die, grass dries, the monorail stops. | The creature hunts. It hears you run. It cannot climb. |
| 5 | Storm. It is already afternoon. | Climb the Spire. |

## Run it

Requirements: **Node.js 22+** ([nodejs.org](https://nodejs.org)). Everything else installs on first run.

| How | What |
|---|---|
| `run.cmd` (Windows) / `./run.sh` (macOS, Linux) | Install on first run, build, play (full screen) |
| VS Code: **F5** ("Play Halcyon") | Same, in a window |
| `npm start` | Same, from a terminal |
| `npx electron . --windowed` | Play in a window (after a build) |

## Build a portable .exe

Double-click **`build-exe.cmd`** (or run `npm run dist`). The single-file portable game is written to
`release/Halcyon-1.0.0-portable.exe`; copy it anywhere and run it, no install needed.

## Controls

| Key | Action |
|---|---|
| W A S D | Move |
| Mouse | Look |
| Shift | Run (uses stamina; you can hear yourself breathe) |
| Space | Jump |
| C / Ctrl | Crouch (quiet) |
| E | Interact: beacons, the bed, notes |
| F | Flashlight |
| Tab | Journal (notes you have found) |
| Esc | Pause / settings |
| **F8** | **Report: screenshot + game state + log entry** |
| F11 / F12 | Full screen / developer tools |

## Logs and the F8 report

Everything that happens is logged as one JSON record per line, so problems can be found later:

| Running from | Log folder |
|---|---|
| the repository (`run.cmd`, F5, `npm start`) | `logs/` in the repository |
| the portable .exe | `HalcyonLogs/` next to the .exe |

* `session-<time>.log`: boot timings, GPU and settings, every warning and error (console errors,
  uncaught exceptions and rejected promises are captured automatically), game events (orbs,
  beacons, phases, being caught...) and a performance sample every 30 seconds.
* **F8** saves `reports/<time>.png` (the exact frame) and `reports/<time>.json` (day, clock,
  position, view direction, surface, stamina, objective, threats, draw calls, triangles, settings,
  recent errors and the last 80 log records) and appends one summary line to `reports/index.md`.
  Then a small box opens (the game freezes): type what's wrong and press **Enter** to save it as
  `comment` in the JSON and as a `- comment:` line under the report in `index.md`; **Esc** skips.
* The pause menu has **Open log folder**.

## What's inside

* **Rendering** (three.js, WebGL2): HDR pipeline with MSAA, cascaded shadow maps for the sun and the
  moon, ground-truth ambient occlusion (GTAO), bloom, image-based lighting regenerated from the
  live sky, filmic tone mapping and a grade that drifts from aero glow to drained, grainy and
  glitching as the days pass. A shadow-casting flashlight and pooled point lights for the lamps.
* **Sky**: analytic atmosphere, lit procedural cumulus, sun glow, stars, Milky Way and moon, storms.
* **Terrain**: a 1.4 km island heightfield with plateaus, a cliff-edged highland, a lagoon basin,
  a carved creek ravine and a mountain; six ambientCG PBR layers blended with height-aware
  transitions, triplanar rock and anti-tiling; chunked LOD.
* **Grass**: up to ~350k GPU-animated blades plus wildflowers that wrap around the camera, bend in
  wind gusts, part around the player and dry out as the island decays.
* **Water**: lagoon/ocean with depth colour from the heightfield, shoreline foam, fresnel; a flowing
  creek; pools; a waterfall with mist.
* **Map**: plaza with fountain and wave canopy; lodge; Skywalk Gardens (five glass towers, two
  levels of ring decks and bridges, a hub and a helical ramp); a geodesic biodome with an
  interior ramp; Turbine Meadow; the lagoon pier and beach; cliff-top spa and waterfall; the
  grove and its creek bridges; seaside amphitheatre; the Spire with a spiral climb; an elevated
  monorail loop. Everything solid is collidable (three-mesh-bvh).
* **Life**: koi, butterflies, gulls, glowing jellyfish, floating iridescent bubbles, fireflies.
* **Sound**: real recordings only, positional (HRTF): six footstep surfaces, breathing that follows
  your stamina and fear, heartbeat, ambiences mixed by place, time and decay, and music that
  slows, detunes and muffles as Halcyon fails. No voices.

## Project layout

```
electron/            main process: window, app:// protocol, logs, F8 reports, settings
src/main.js          boot, game loop, state machine, F8 report, test hooks
src/world/           map layout, terrain, water, grass, flora, architecture, props, fx, fauna
src/render/          sky, post-processing, shared shader hooks and the material registry
src/game/            player, story/progression, night entities
src/audio/           Web Audio engine
src/ui/              menus and HUD (app/index.html + app/style.css)
app/                 what ships: index.html, style.css, models/, textures/, audio/
scripts/assets/      reproducible asset pipeline (see below)
tools/               smoke test + screenshot tour, GLB inspector
```

## Rebuilding the assets

All assets are committed, so nothing below is needed to play. To rebuild them:

```
SKETCHFAB_TOKEN=... python scripts/assets/fetch_models.py   # Sketchfab models (CC BY), listed in models.json
node scripts/assets/optimize_models.mjs                     # -> app/models/*.glb + CREDITS-models.md
python scripts/assets/build_textures.py                     # ambientCG (CC0)    -> app/textures/
python scripts/assets/build_audio.py                        # Freesound (CC0) + ../Music (Pixabay) + incompetech -> app/audio/ + CREDITS-audio.md
```

## Testing

`npm run smoke` boots the real game offscreen, visits every area at different days and times,
saves screenshots to `tools/out/` and fails on any console error.

## Credits

Models, sounds, music and textures are by their authors: see [CREDITS-models.md](CREDITS-models.md),
[CREDITS-audio.md](CREDITS-audio.md) and [CREDITS-textures.md](CREDITS-textures.md) (also in the
game's Credits screen). Code is MIT licensed.
