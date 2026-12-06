// Generates the island heightfield and its splat map from the layout in map.js.
import { WORLD, PLACES, PATHS, CREEK, FALLS, FALLS_STREAM } from './map.js';
import { makeNoise, smooth, clamp, lerp } from '../core/noise.js';

const N = WORLD.res + 1;            // vertices per side
const HALF = WORLD.size / 2;
const CELL = WORLD.size / WORLD.res;

function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az;
  const t = clamp(((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz || 1), 0, 1);
  const dx = px - (ax + vx * t), dz = pz - (az + vz * t);
  return { d: Math.hypot(dx, dz), t };
}

export function polyDist(px, pz, pts) {
  let best = 1e9, along = 0, acc = 0, bestAlong = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const r = segDist(px, pz, ax, az, bx, bz);
    if (r.d < best) { best = r.d; bestAlong = acc + r.t * len; }
    acc += len;
  }
  along = bestAlong;
  return { d: best, along, total: acc };
}

export function generateTerrain(pads = []) {
  const nz = makeNoise(1337);
  const h = new Float32Array(N * N);
  const P = PLACES;

  const creekTotal = polyDist(CREEK[0][0], CREEK[0][1], CREEK).total;
  const fallsTotal = polyDist(FALLS_STREAM[0][0], FALLS_STREAM[0][1], FALLS_STREAM).total;

  for (let j = 0; j < N; j++) {
    const z = -HALF + j * CELL;
    for (let i = 0; i < N; i++) {
      const x = -HALF + i * CELL;
      // ── island shape ──
      const warp = nz.fbm(x / 420, z / 420, 4) * 110;
      const r = Math.hypot(x, z) + warp;
      const land = smooth(610, 455, r);
      let y = lerp(-26, 5 + nz.fbm(x / 260 + 3, z / 260, 5) * 5, land);
      // gentle everywhere-variation
      y += nz.fbm(x / 90, z / 90, 4) * 2.2 * land;

      // ── meadow: big rolling open hills ──
      const dm = Math.hypot(x - P.meadow.x, z - P.meadow.z);
      const wm = smooth(240, 120, dm);
      y = lerp(y, 8 + nz.fbm(x / 140 + 9, z / 140, 4) * 9 + Math.max(0, 6 - dm / 25), wm * land);

      // ── grove: wooded hills ──
      const df = Math.hypot((x - P.forest.x) * 0.8, z - P.forest.z);
      const wf = smooth(260, 140, df);
      y = lerp(y, 12 + nz.fbm(x / 70, z / 70 + 5, 5) * 9, wf * land);

      // ── the spire's mountain ──
      const ds = Math.hypot(x - P.summit.x, z - P.summit.z);
      const cone = Math.pow(clamp(1 - ds / 190, 0, 1), 1.5) * 80 + nz.ridged(x / 60, z / 60, 4) * 14 * smooth(190, 60, ds);
      y = Math.max(y, cone * land + y * (1 - land));
      y = lerp(y, P.summit.h, smooth(30, 18, ds));

      // ── plateaus ──
      const plateau = (p, rFlat, rFall, wob = 18) => {
        const d = Math.hypot(x - p.x, z - p.z) + nz.n2(x / 60, z / 60) * wob;
        return smooth(rFall, rFlat, d);
      };
      y = lerp(y, P.plaza.h, plateau(P.plaza, 78, 150));
      y = lerp(y, P.lodge.h, plateau(P.lodge, 30, 70, 6));
      y = lerp(y, P.skywalk.h + nz.fbm(x / 50, z / 50, 3) * 1.2, plateau(P.skywalk, 80, 165));
      y = lerp(y, P.dome.h, plateau(P.dome, 58, 120));
      y = lerp(y, P.amphi.h, plateau(P.amphi, 40, 90));

      // ── highlands: plateau with a sheer cliff on its east side, over the lagoon ──
      {
        const dx = x - P.highlands.x, dz = z - P.highlands.z;
        const d = Math.hypot(dx * 0.9, dz) + nz.n2(x / 40, z / 40) * 10;
        const east = clamp(dx / 60, 0, 1);              // 0 west .. 1 east
        const fall = lerp(130, 104, east);              // the east edge falls off within a few metres
        const flat = lerp(90, 98, east);
        const w = smooth(fall, flat, d);
        y = lerp(y, P.highlands.h + nz.fbm(x / 40, z / 40, 3) * 1.5, w);
      }

      // ── lagoon basin, open to the sea in the south-east ──
      {
        const lx = (x - P.lagoon.x) / 125, lz = (z - P.lagoon.z) / 95;
        let dl = Math.hypot(lx, lz) + nz.n2(x / 50, z / 50) * 0.12;
        // channel to the open sea
        const ch = segDist(x, z, P.lagoon.x, P.lagoon.z, 470, 480);
        const chW = smooth(60, 30, ch.d) * smooth(0.0, 0.25, ch.t);
        const w = Math.max(smooth(1.05, 0.7, dl), chW);
        const bed = -7 + smooth(0.0, 0.9, dl) * 4.5;
        y = lerp(y, Math.min(y, bed), w);
      }

      // ── creek ravine through the grove ──
      {
        const c = polyDist(x, z, CREEK);
        if (c.d < 40) {
          const bed = lerp(22, -2, c.along / creekTotal);
          const w = 1 - smooth(4, 30, c.d);
          const steep = Math.pow(w, 0.6);
          y = lerp(y, Math.min(y, bed + (c.d > 5 ? (c.d - 5) * 0.15 : 0)), steep);
        }
      }

      // ── plunge pool under the highland falls, and its stream down to the lagoon ──
      if (Math.abs(x - FALLS.x - 20) < 45 && Math.abs(z - FALLS.z) < 30) {
        const dp = Math.hypot(x - FALLS.x, z - FALLS.z) + nz.n2(x / 9, z / 9) * 1.1;
        const pw = smooth(FALLS.r + 3.5, FALLS.r - 1.5, dp);
        y = lerp(y, Math.min(y, FALLS.surface - 2.2 + smooth(0, FALLS.r, dp) * 1.4), pw);
        const c = polyDist(x, z, FALLS_STREAM);
        const sw = smooth(5.5, 2.2, c.d + nz.n2(x / 7, z / 7) * 0.6);
        const bed = lerp(FALLS.surface - 0.9, -1.6, Math.min(1, c.along / fallsTotal));
        y = lerp(y, Math.min(y, bed + smooth(0.0, 3.0, c.d) * 0.5), sw);
      }

      h[j * N + i] = y;
    }
  }

  // ── the creek's channel: a bed that only ever runs downhill, with banks ──
  const creekCells = carveCreek(h, CREEK);

  // ── building pads (flattened) ──
  for (const p of pads) flatten(h, p);

  // ── walkways: smooth height along the path, then blend the terrain into it ──
  const splat = new Uint8Array(WORLD.res * WORLD.res * 4);
  for (const path of PATHS) carvePath(h, splat, path, nz);

  paintSplat(h, splat, nz, pads);
  // the creek bed is wet soil and stones: no grass (it grew up through the water) and no trees
  for (const [idx, k] of creekCells) { splat[idx + 3] = Math.max(splat[idx + 3], k); splat[idx + 1] = Math.max(splat[idx + 1], k); }
  return { h, splat, N, CELL, HALF };
}

/**
 * Cut a channel along a polyline: the bed follows the ground but never rises downstream (a running
 * minimum, at most 3 m under the natural ground), flat for 2.5 m either side, then banks. The water
 * ribbon (water.js) floats 0.45 m over the bed, so its edges disappear into the banks instead of
 * hovering over the grass as flat cut-out planes. Returns splat cells to mark as creek bed.
 */
function carveCreek(h, line, { flat = 2.5, bank = 0.35, reach = 9, depth = 0.6 } = {}) {
  const pts = [];
  for (let k = 0; k < line.length - 1; k++) {
    const [ax, az] = line[k], [bx, bz] = line[k + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
    for (let s = 0; s < n; s++) pts.push([lerp(ax, bx, s / n), lerp(az, bz, s / n)]);
  }
  pts.push(line[line.length - 1]);
  const nat = pts.map(([x, z]) => sampleH(h, x, z));
  // the lowest ground across the channel at each sample, smoothed along it
  let ys = nat.slice();
  for (let pass = 0; pass < 3; pass++) ys = ys.map((_, k) => { let a = 0, c = 0; for (let o = -3; o <= 3; o++) { a += ys[clamp(k + o, 0, ys.length - 1)]; c++; } return a / c; });
  const bed = [];
  for (let k = 0; k < ys.length; k++) {
    let b = ys[k] - depth;
    if (k > 0) b = Math.max(Math.min(b, bed[k - 1]), nat[k] - 3);
    bed.push(b);
  }
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  for (const [x, z] of pts) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
  const i0 = Math.max(0, Math.floor((minx - reach + HALF) / CELL)), i1 = Math.min(N - 1, Math.ceil((maxx + reach + HALF) / CELL));
  const j0 = Math.max(0, Math.floor((minz - reach + HALF) / CELL)), j1 = Math.min(N - 1, Math.ceil((maxz + reach + HALF) / CELL));
  const cells = [];
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = -HALF + i * CELL, z = -HALF + j * CELL;
    let best = 1e9, by = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const dx = pts[k][0] - x, dz = pts[k][1] - z;
      if (dx * dx + dz * dz > (reach + 3) * (reach + 3)) continue;
      const r = segDist(x, z, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]);
      if (r.d < best) { best = r.d; by = lerp(bed[k], bed[k + 1], r.t); }
    }
    if (best > reach) continue;
    const target = by + Math.max(0, best - flat) * bank;
    const w = 1 - smooth(reach * 0.7, reach, best);
    const o = j * N + i;
    h[o] = lerp(h[o], Math.min(h[o], target), w);
    // where the ground beside the channel is lower than the water, raise a low bank so the water's
    // edge always meets ground (it hovered over the grass as a flat cut-out)
    if (best > flat && best < flat + 3.2) {
      const bankY = by + Math.min(0.8, (best - flat) * 0.4);
      h[o] = lerp(h[o], Math.max(h[o], bankY), 1 - smooth(flat + 2.2, flat + 3.2, best));
    }
    if (i < WORLD.res && j < WORLD.res && best < flat + 1.8) cells.push([(j * WORLD.res + i) * 4, Math.round(255 * (1 - smooth(flat + 0.6, flat + 1.8, best)))]);
  }
  return cells;
}

function sampleH(h, x, z) {
  const fx = clamp((x + HALF) / CELL, 0, N - 1.001), fz = clamp((z + HALF) / CELL, 0, N - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
  const a = h[j * N + i], b = h[j * N + i + 1], c = h[(j + 1) * N + i], d = h[(j + 1) * N + i + 1];
  return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
}

function flatten(h, p) {
  const r = p.r, fall = p.fall ?? 10;
  const rr = r + fall;
  const i0 = Math.max(0, Math.floor((p.x - rr + HALF) / CELL)), i1 = Math.min(N - 1, Math.ceil((p.x + rr + HALF) / CELL));
  const j0 = Math.max(0, Math.floor((p.z - rr + HALF) / CELL)), j1 = Math.min(N - 1, Math.ceil((p.z + rr + HALF) / CELL));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = -HALF + i * CELL, z = -HALF + j * CELL;
    let d;
    if (p.w) { // rectangle (axis aligned, half extents w,d)
      const dx = Math.max(0, Math.abs(x - p.x) - p.w), dz = Math.max(0, Math.abs(z - p.z) - p.d);
      d = Math.hypot(dx, dz);
      const w = 1 - smooth(0, fall, d);
      h[j * N + i] = lerp(h[j * N + i], p.h, w);
    } else {
      d = Math.hypot(x - p.x, z - p.z);
      const w = 1 - smooth(r, rr, d);
      h[j * N + i] = lerp(h[j * N + i], p.h, w);
    }
  }
}

function carvePath(h, splat, path, nz) {
  // resample the polyline every 2 m and take the terrain height along it
  const pts = [];
  for (let k = 0; k < path.pts.length - 1; k++) {
    const [ax, az] = path.pts[k], [bx, bz] = path.pts[k + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2));
    for (let s = 0; s < n; s++) pts.push([lerp(ax, bx, s / n), lerp(az, bz, s / n)]);
  }
  pts.push(path.pts[path.pts.length - 1]);
  let ys = pts.map(([x, z]) => sampleH(h, x, z));
  // heavy smoothing so walkways ramp gently
  for (let pass = 0; pass < 6; pass++) {
    const out = ys.slice();
    for (let k = 0; k < ys.length; k++) {
      let s = 0, c = 0;
      for (let o = -6; o <= 6; o++) { const q = ys[clamp(k + o, 0, ys.length - 1)]; s += q; c++; }
      out[k] = s / c;
    }
    out[0] = ys[0]; out[out.length - 1] = ys[ys.length - 1];
    ys = out;
  }
  path.samples = pts.map((p, k) => [p[0], p[1], ys[k]]);
  const half = path.w / 2, margin = 7;
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  for (const [x, z] of pts) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
  const i0 = Math.max(0, Math.floor((minx - half - margin + HALF) / CELL)), i1 = Math.min(N - 1, Math.ceil((maxx + half + margin + HALF) / CELL));
  const j0 = Math.max(0, Math.floor((minz - half - margin + HALF) / CELL)), j1 = Math.min(N - 1, Math.ceil((maxz + half + margin + HALF) / CELL));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = -HALF + i * CELL, z = -HALF + j * CELL;
    let best = 1e9, by = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const r = segDist(x, z, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]);
      if (r.d < best) { best = r.d; by = lerp(ys[k], ys[k + 1], r.t); }
    }
    if (best > half + margin) continue;
    const w = 1 - smooth(half, half + margin, best);
    h[j * N + i] = lerp(h[j * N + i], by - 0.05, w);
    if (i < WORLD.res && j < WORLD.res) {
      const edge = half - 0.4 + nz.n2(x / 3, z / 3) * 0.35;
      const p = 1 - smooth(edge - 0.5, edge + 0.5, best);
      const idx = (j * WORLD.res + i) * 4;
      splat[idx] = Math.max(splat[idx], Math.round(p * 255));
    }
  }
}

function paintSplat(h, splat, nz, pads) {
  const P = PLACES;
  for (let j = 0; j < WORLD.res; j++) {
    const z = -HALF + (j + 0.5) * CELL;
    for (let i = 0; i < WORLD.res; i++) {
      const x = -HALF + (i + 0.5) * CELL;
      const y = sampleH(h, x, z);
      const idx = (j * WORLD.res + i) * 4;
      // G: forest floor (soil + leaf litter) in the grove, under the skywalk trees and patchy elsewhere
      const df = Math.hypot((x - P.forest.x) * 0.8, z - P.forest.z);
      let soil = smooth(230, 120, df) * smooth(-0.15, 0.25, nz.fbm(x / 35, z / 35, 3) + 0.2);
      soil = Math.max(soil, smooth(0.45, 0.7, nz.fbm(x / 60 + 40, z / 60, 4)) * 0.8);
      const ds = Math.hypot(x - P.summit.x, z - P.summit.z);
      soil = Math.max(soil, smooth(150, 60, ds) * 0.6);
      splat[idx + 1] = Math.round(clamp(soil, 0, 1) * 255);
      // B: sand on beaches and the lagoon bed
      const beach = 1 - smooth(1.6, 3.6 + nz.n2(x / 30, z / 30) * 1.2, y);
      const lag = smooth(150, 110, Math.hypot((x - P.lagoon.x) * 0.8, z - P.lagoon.z)) * (1 - smooth(4, 7, y));
      splat[idx + 2] = Math.round(clamp(Math.max(beach, lag), 0, 1) * 255);
      // A: no-grass mask (filled in by structures), start at 0
    }
  }
  for (const p of pads) {
    if (!p.noGrass) continue;
    const rr = (p.w ? Math.max(p.w, p.d) * 1.5 : p.r) + 2;
    const i0 = Math.max(0, Math.floor((p.x - rr + HALF) / CELL)), i1 = Math.min(WORLD.res - 1, Math.ceil((p.x + rr + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((p.z - rr + HALF) / CELL)), j1 = Math.min(WORLD.res - 1, Math.ceil((p.z + rr + HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = -HALF + (i + 0.5) * CELL, z = -HALF + (j + 0.5) * CELL;
      let inside;
      if (p.w) inside = Math.abs(x - p.x) < p.w + 1 && Math.abs(z - p.z) < p.d + 1;
      else inside = Math.hypot(x - p.x, z - p.z) < p.r + 1;
      if (inside) splat[(j * WORLD.res + i) * 4 + 3] = 255;
    }
  }
}
