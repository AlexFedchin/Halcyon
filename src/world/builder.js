// Geometry batching for the architecture: pieces are collected per material, merged into a few
// meshes (few draw calls) and fed to the collision BVH. Also shape helpers: decks along paths,
// railings with gaps, helical ramps, ring decks.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { worldUV } from './palette.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();

export class Builder {
  constructor(collision) {
    this.col = collision;
    this.byMat = new Map();
    this.group = new THREE.Group();
  }

  /** Add geometry with a world matrix. o: { collide=true, uv=1 (metres per texture repeat), shadow=true } */
  add(geo, mat, matrix, o = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (matrix) g.applyMatrix4(matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (o.uv !== false) worldUV(g, o.uv || mat.userData.uvScale || 2);
    else if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    const key = mat.uuid + (o.shadow === false ? 'ns' : '');
    if (!this.byMat.has(key)) this.byMat.set(key, { mat, list: [], shadow: o.shadow !== false });
    this.byMat.get(key).list.push(g);
    if (o.collide !== false && this.col) this.col.add(g, null);
    return g;
  }

  box(mat, cx, cy, cz, sx, sy, sz, o = {}) {
    _m.compose(_p.set(cx, cy, cz), _q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, o.ry || 0), _s.set(1, 1, 1));
    return this.add(new THREE.BoxGeometry(sx, sy, sz), mat, _m, o);
  }

  cyl(mat, cx, cy, cz, rTop, rBot, h, o = {}) {
    _m.makeTranslation(cx, cy + h / 2, cz);
    return this.add(new THREE.CylinderGeometry(rTop, rBot, h, o.seg || 24, 1, !!o.open), mat, _m, o);
  }

  geo(geo, mat, x, y, z, o = {}) {
    _m.compose(_p.set(x, y, z), _q.setFromEuler(new THREE.Euler(o.rx || 0, o.ry || 0, o.rz || 0)), _s.set(o.s || 1, o.s || 1, o.s || 1));
    return this.add(geo, mat, _m, o);
  }

  /** Deck strip along 3D points [[x,y,z]...]: top at y, thickness t, width w. */
  deck(mat, pts, w, t = 0.35, o = {}) {
    const pos = [];
    const N = pts.length;
    const L = [], R = [];
    for (let i = 0; i < N; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(N - 1, i + 1)];
      const dx = b[0] - a[0], dz = b[2] - a[2];
      const l = Math.hypot(dx, dz) || 1;
      const nx = -dz / l * w / 2, nz = dx / l * w / 2;
      L.push([pts[i][0] + nx, pts[i][1], pts[i][2] + nz]);
      R.push([pts[i][0] - nx, pts[i][1], pts[i][2] - nz]);
    }
    const quad = (a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    const dn = (p) => [p[0], p[1] - t, p[2]];
    for (let i = 0; i < N - 1; i++) {
      quad(L[i], L[i + 1], R[i + 1], R[i]);                       // top (ccw from above: L->L'->R'->R)
      quad(dn(R[i]), dn(R[i + 1]), dn(L[i + 1]), dn(L[i]));       // bottom
      quad(dn(L[i]), dn(L[i + 1]), L[i + 1], L[i]);               // left side
      quad(R[i], R[i + 1], dn(R[i + 1]), dn(R[i]));               // right side
    }
    quad(dn(L[0]), L[0], R[0], dn(R[0]));
    quad(R[N - 1], L[N - 1], dn(L[N - 1]), dn(R[N - 1]));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    fixWinding(g);
    return this.add(g, mat, null, o);
  }

  /**
   * Railing along a path [[x,y,z]...], offset sideways by `side` (+ left of the direction of
   * travel, - right). Built as continuous runs: one seamless glass ribbon with mitred corners, a
   * smooth chrome handrail and lower rail, and evenly spaced posts. `skip(i, p)` removes segment
   * i (a gap, e.g. where a bridge joins); the railing is split into separate runs there.
   */
  railing(pts, side, M, o = {}) {
    const h = o.h ?? 1.1;
    const n = pts.length;
    if (n < 2) return;
    // mitred offset polyline
    const off = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], c = pts[Math.min(n - 1, i + 1)], p = pts[i];
      let d1x = p[0] - a[0], d1z = p[2] - a[2], d2x = c[0] - p[0], d2z = c[2] - p[2];
      let l1 = Math.hypot(d1x, d1z), l2 = Math.hypot(d2x, d2z);
      if (l1 < 1e-6) { d1x = d2x; d1z = d2z; l1 = l2; }
      if (l2 < 1e-6) { d2x = d1x; d2z = d1z; l2 = l1; }
      const n1x = -d1z / l1, n1z = d1x / l1, n2x = -d2z / l2, n2z = d2x / l2;
      let mx = n1x + n2x, mz = n1z + n2z;
      const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
      const k = 1 / Math.max(0.35, mx * n1x + mz * n1z);   // miter length, clamped on sharp turns
      off.push([p[0] + mx * side * k, p[1], p[2] + mz * side * k]);
    }
    // split into runs at skipped segments
    const runs = [];
    let cur = [];
    for (let i = 0; i < n - 1; i++) {
      if (o.skip && o.skip(i, pts[i])) { if (cur.length > 1) runs.push(cur); cur = []; continue; }
      if (!cur.length) cur.push(off[i]);
      cur.push(off[i + 1]);
    }
    if (cur.length > 1) runs.push(cur);
    for (const run of runs) this.railRun(run, h, M, o);
  }

  railRun(run, h, M, o) {
    // drop near-duplicate points
    const r = [run[0]];
    for (let i = 1; i < run.length; i++) { const q = r[r.length - 1], p = run[i]; if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 0.05) r.push(p); }
    if (r.length < 2) return;
    // glass ribbon (continuous)
    const pos = [];
    const g0 = 0.1, g1 = h - 0.06;
    for (let i = 0; i < r.length - 1; i++) {
      const a = r[i], b = r[i + 1];
      const A0 = [a[0], a[1] + g0, a[2]], A1 = [a[0], a[1] + g1, a[2]], B0 = [b[0], b[1] + g0, b[2]], B1 = [b[0], b[1] + g1, b[2]];
      pos.push(...A0, ...B0, ...B1, ...A0, ...B1, ...A1);
    }
    const glass = new THREE.BufferGeometry();
    glass.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    glass.computeVertexNormals();
    this.add(glass, o.glass || M.glass, null, { collide: true, uv: false, shadow: false });
    // rails: smooth tubes through the run (handrail and a lower rail)
    const curve = (dy) => new THREE.CatmullRomCurve3(r.map((p) => new THREE.Vector3(p[0], p[1] + dy, p[2])), false, 'centripetal', 0.1);
    let len = 0;
    for (let i = 1; i < r.length; i++) len += Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1], r[i][2] - r[i - 1][2]);
    const segs = Math.max(2, Math.min(400, Math.ceil(len / 0.35)));
    this.add(new THREE.TubeGeometry(curve(h), segs, 0.035, 8, false), M.chrome, null, { collide: false, uv: false });
    this.add(new THREE.TubeGeometry(curve(0.06), segs, 0.02, 6, false), M.chrome, null, { collide: false, uv: false });
    // posts every ~1.6 m along the run, plus both ends
    let acc = 0;
    const post = (p) => this.cyl(M.chrome, p[0], p[1], p[2], 0.028, 0.028, h, { collide: false, seg: 8, uv: false });
    post(r[0]);
    for (let i = 1; i < r.length; i++) {
      const a = r[i - 1], b = r[i];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      let t = 1.6 - acc;
      while (t < l) { const k = t / l; post([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]); t += 1.6; }
      acc = (acc + l) % 1.6;
    }
    post(r[r.length - 1]);
  }

  /** Annulus deck at height y (top), with optional railing on the outer edge (gaps as angle ranges). */
  ringDeck(M, mat, cx, cz, rIn, rOut, y, o = {}) {
    const seg = o.seg || 48;
    const g = new THREE.RingGeometry(rIn, rOut, seg, 1);
    g.rotateX(-Math.PI / 2);
    const top = g.clone(); top.translate(cx, y, cz);
    this.add(top, mat, null, o);
    const bot = g.clone(); bot.rotateX(Math.PI); bot.translate(cx, y - 0.3, cz);
    this.add(bot, mat, null, { ...o, collide: false });
    this.add(new THREE.CylinderGeometry(rOut, rOut, 0.3, seg, 1, true).translate(cx, y - 0.15, cz), M.white, null, { collide: false });
    if (o.rail !== false) {
      const pts = [];
      for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2; pts.push([cx + Math.cos(a) * (rOut - 0.1), y, cz + Math.sin(a) * (rOut - 0.1)]); }
      const gaps = o.gaps || [];
      this.railing(pts, 0, M, {
        skip: (i) => {
          const a = ((i + 0.5) / seg) * Math.PI * 2;
          return gaps.some(([g0, half]) => Math.abs(angDiff(a, g0)) < half);
        },
      });
    }
  }

  /** Helical ramp around (cx,cz) from angle a0 at height y0, `turns` turns up to y1. */
  helix(M, mat, cx, cz, rIn, rOut, a0, y0, y1, turns, o = {}) {
    const steps = Math.ceil(turns * 64);
    const mid = (rIn + rOut) / 2;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = a0 + t * turns * Math.PI * 2;
      pts.push([cx + Math.cos(a) * mid, y0 + (y1 - y0) * t, cz + Math.sin(a) * mid]);
    }
    this.deck(mat, pts, rOut - rIn, 0.3, o);
    // the deck is built along the centreline; railings on both edges (path runs ccw so +side = inward)
    const half = (rOut - rIn) / 2 - 0.08;
    this.railing(pts, -half, M, { skip: o.skipOuter });
    if (o.inner !== false) this.railing(pts, half, M, { skip: o.skipInner });
    return pts;
  }

  /**
   * A flat landing at the top of a ramp: an annulus sector (rIn..rOut, angles a0..a1, ccw) at
   * height y, railed on its outer edge and across its far end; its inner edge is left open onto
   * the platform it serves.
   */
  landing(M, mat, cx, cz, rIn, rOut, a0, a1, y, o = {}) {
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) * (rIn + rOut) / 2 / 0.8));
    const mid = (rIn + rOut) / 2, pts = [];
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([cx + Math.cos(a) * mid, y, cz + Math.sin(a) * mid]); }
    this.deck(mat, pts, rOut - rIn, 0.3, o);
    const half = (rOut - rIn) / 2 - 0.08;
    this.railing(pts, -half, M);
    if (o.cap !== false) this.railing([[cx + Math.cos(a1) * (rIn + 0.1), y, cz + Math.sin(a1) * (rIn + 0.1)], [cx + Math.cos(a1) * (rOut - 0.08), y, cz + Math.sin(a1) * (rOut - 0.08)]], 0, M);
    return pts;
  }

  /** An open band (outward-facing strip) around (cx, cz) at radius r, leaving angular gaps open. */
  band(mat, cx, cz, r, y0, y1, gaps = [], o = {}) {
    const seg = o.seg || 72, pos = [];
    const inGap = (a) => gaps.some(([g, h]) => Math.abs(angDiff(a, g)) < h);
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      if (inGap((a0 + a1) / 2)) continue;
      const p = (a, y) => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
      pos.push(...p(a0, y0), ...p(a1, y1), ...p(a1, y0), ...p(a0, y0), ...p(a0, y1), ...p(a1, y1));
    }
    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    this.add(g, mat, null, { collide: false, ...o });
  }

  /** Cylindrical glass wall from y0 to y1 with angular gaps [[angle, halfWidth]] (doors). */
  glassRing(mat, cx, cz, r, y0, y1, gaps = [], o = {}) {
    const seg = o.seg || 72;
    const pos = [];
    const inGap = (a) => gaps.some(([g, h]) => Math.abs(angDiff(a, g)) < h);
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      if (inGap((a0 + a1) / 2)) continue;
      const p = (a, y) => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
      pos.push(...p(a0, y0), ...p(a1, y0), ...p(a1, y1), ...p(a0, y0), ...p(a1, y1), ...p(a0, y1));
    }
    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    this.add(g, mat, null, { collide: false, uv: o.uv ?? false, shadow: false });
    // collision: a ring of boxes, gaps left open
    if (o.collide !== false && this.col) {
      const cseg = 48;
      for (let i = 0; i < cseg; i++) {
        const a = (i + 0.5) / cseg * Math.PI * 2;
        if (inGap(a)) continue;
        const w = Math.PI * 2 * r / cseg + 0.08;
        this.col.addBox(cx + Math.cos(a) * r, (y0 + y1) / 2, cz + Math.sin(a) * r, 0.25, y1 - y0, w, -a);
      }
    }
    // mullions so the glass reads as glass from inside
    if (o.mullions !== false) for (let i = 0; i < 36; i++) {
      const a = (i + 0.5) / 36 * Math.PI * 2;
      if (inGap(a) || gaps.some(([g, h]) => Math.abs(angDiff(a, g)) < h + 0.05)) continue;
      this.box(M_CHROME(), cx + Math.cos(a) * (r - 0.06), (y0 + y1) / 2, cz + Math.sin(a) * (r - 0.06), 0.07, y1 - y0, 0.07, { ry: -a, collide: false });
    }
    // chrome door frames
    for (const [g0, h] of gaps) for (const sgn of [-1, 1]) {
      const a = g0 + sgn * h;
      this.box(M_CHROME(), cx + Math.cos(a) * r, (y0 + y1) / 2, cz + Math.sin(a) * r, 0.12, y1 - y0, 0.12, { ry: -a, collide: false });
    }
  }

  build(parent) {
    for (const { mat, list, shadow } of this.byMat.values()) {
      const merged = mergeGeometries(list, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = shadow && !mat.transparent;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      if (mat.transparent) { mesh.userData.noAO = true; mesh.renderOrder = 2; }
      this.group.add(mesh);
    }
    this.byMat.clear();
    parent.add(this.group);
    return this.group;
  }
}

let _chrome = null;
export function setChrome(m) { _chrome = m; }
function M_CHROME() { return _chrome; }

export function angDiff(a, b) { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }

/** Make every triangle face outward from the geometry's centre line, roughly (decks are thin). */
function fixWinding(g) {
  // decks are built with consistent winding; nothing to do beyond normals (kept for clarity)
  g.computeVertexNormals();
}
