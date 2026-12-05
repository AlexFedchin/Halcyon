// Static collision: everything solid that isn't terrain (buildings, walkways, stairs, rocks,
// trunks...) is merged into one BVH. The player is a capsule resolved against it; the terrain
// is handled analytically from the heightfield.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export class Collision {
  constructor() {
    this.parts = [];
    this.bvh = null;
    this.mesh = null;
  }

  /** Add a geometry (in its own space) placed by `matrix`. */
  add(geometry, matrix) {
    let g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
    g.morphAttributes = {};
    if (matrix) g.applyMatrix4(matrix);
    this.parts.push(g);
  }

  /** Add every mesh under an object (call after it is positioned in the world). */
  addObject(obj) {
    obj.updateMatrixWorld(true);
    obj.traverse((m) => { if (m.isMesh && !m.userData.noCollide) this.add(m.geometry, m.matrixWorld); });
  }

  /** Add a solid box (centre, size, optional y rotation). */
  addBox(cx, cy, cz, sx, sy, sz, rotY = 0) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(cx, cy, cz);
    this.add(g, m);
  }

  addCylinder(cx, cy, cz, r, h, seg = 8) {
    const g = new THREE.CylinderGeometry(r, r, h, seg, 1);
    this.add(g, new THREE.Matrix4().makeTranslation(cx, cy + h / 2, cz));
  }

  build() {
    const merged = mergeGeometries(this.parts, false);
    this.parts.length = 0;
    this.bvh = new MeshBVH(merged, { maxLeafSize: 12 });
    merged.boundsTree = this.bvh;
    this.mesh = new THREE.Mesh(merged);
    this.triangles = merged.attributes.position.count / 3;
  }

  /**
   * Push a capsule (segment start/end + radius) out of the geometry. Mutates the segment.
   * Returns the summed push vector.
   */
  resolveCapsule(segment, radius) {
    const box = _box.makeEmpty();
    box.expandByPoint(segment.start); box.expandByPoint(segment.end);
    box.min.addScalar(-radius); box.max.addScalar(radius);
    const start0 = _v0.copy(segment.start);
    this.bvh.shapecast({
      intersectsBounds: (b) => b.intersectsBox(box),
      intersectsTriangle: (tri) => {
        const triPoint = _v1, capPoint = _v2;
        const d = tri.closestPointToSegment(segment, triPoint, capPoint);
        if (d < radius) {
          const depth = radius - d;
          const dir = capPoint.sub(triPoint).normalize();
          segment.start.addScaledVector(dir, depth);
          segment.end.addScaledVector(dir, depth);
        }
      },
    });
    return _push.subVectors(segment.start, start0);
  }

  raycast(origin, dir, far = 100) {
    _ray.origin.copy(origin); _ray.direction.copy(dir);
    const hit = this.bvh.raycastFirst(_ray, THREE.DoubleSide);
    if (hit && hit.distance <= far) return hit;
    return null;
  }

  /** Highest collision surface under (x, z) between yTop and yBottom (or null). */
  groundAt(x, z, yTop, yBottom = -100) {
    _ray.origin.set(x, yTop, z); _ray.direction.set(0, -1, 0);
    const hit = this.bvh.raycastFirst(_ray, THREE.DoubleSide);
    if (hit && hit.point.y >= yBottom) return hit.point.y;
    return null;
  }
}

const _box = new THREE.Box3();
const _v0 = new THREE.Vector3(), _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _push = new THREE.Vector3();
const _ray = new THREE.Ray();
