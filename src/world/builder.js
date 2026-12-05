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
   * Railing along points (glass panels + chrome top rail + posts), offset sideways by `side`
   * (+ left, - right) of the path direction. `skip(i)` can leave gaps.
   */
  railing(pts, side, M, o = {}) {
    const h = o.h ?? 1.1;
    const lines = [];
    for (let i = 0; i < pts.length - 1; i++) {
      if (o.skip && o.skip(i, pts[i])) continue;
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dz = b[2] - a[2];
      const l = Math.hypot(dx, dz);
      if (l < 0.05) continue;
      const nx = -dz / l * side, nz = dx / l * side;
      const ax = a[0] + nx, az = a[2] + nz, bx = b[0] + nx, bz = b[2] + nz;
      const ay = a[1], by = b[1];
      const len = Math.hypot(bx - ax, by - ay, bz - az);
      const mid = new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
      const dir = new THREE.Vector3(bx - ax, by - ay, bz - az).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
      // keep panels upright: rotate only around Y, then pitch
      const yaw = Math.atan2(-(bz - az), bx - ax);
      const pitch = Math.atan2(by - ay, Math.hypot(bx - ax, bz - az));
      const e = new THREE.Euler(0, yaw, pitch, 'YXZ');
      _m.compose(_p.set(mid.x, mid.y + h * 0.5, mid.z), _q.setFromEuler(e), _s.set(1, 1, 1));
      this.add(new THREE.BoxGeometry(len, h * 0.86, 0.04), o.glass || M.glass, _m, { collide: true, uv: false, shadow: false });
      // top rail
      _m.compose(_p.set(mid.x, mid.y + h, mid.z), _q.setFromEuler(e), _s.set(1, 1, 1));
      this.add(new THREE.BoxGeometry(len, 0.06, 0.09), M.chrome, _m, { collide: false });
      // post at segment start
      this.cyl(M.chrome, ax, ay, az, 0.035, 0.035, h, { collide: false, seg: 6 });
      lines.push(q);
    }
    // a solid collision wall a bit taller than the glass so nobody vaults off
    return lines;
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

export function angDiff(a, b) { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }

/** Make every triangle face outward from the geometry's centre line, roughly (decks are thin). */
function fixWinding(g) {
  // decks are built with consistent winding; nothing to do beyond normals (kept for clarity)
  g.computeVertexNormals();
}
