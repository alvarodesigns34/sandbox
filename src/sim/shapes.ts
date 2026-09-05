import RAPIER from '@dimforge/rapier3d-compat';
import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  SphereGeometry,
  Vector3,
} from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { boxPlanes, planesFromPoints, type Plane } from '@/core/math/convex.ts';

/**
 * The serialisable description of a body's geometry.
 *
 * One description drives three things that must never disagree: the collider
 * the solver sees, the mesh the camera sees, and the half-spaces the fracture
 * system cuts. Keeping them derived from a single spec is what stops the
 * classic sandbox bug where an object visually breaks but keeps colliding as
 * if it were whole.
 */
export type ShapeSpec =
  | { kind: 'box'; hx: number; hy: number; hz: number }
  | { kind: 'sphere'; radius: number }
  | { kind: 'cylinder'; halfHeight: number; radius: number }
  | { kind: 'capsule'; halfHeight: number; radius: number }
  | { kind: 'convex'; points: number[] };

export function box(hx: number, hy: number, hz: number): ShapeSpec {
  return { kind: 'box', hx, hy, hz };
}
export function sphere(radius: number): ShapeSpec {
  return { kind: 'sphere', radius };
}
export function cylinder(halfHeight: number, radius: number): ShapeSpec {
  return { kind: 'cylinder', halfHeight, radius };
}
export function capsule(halfHeight: number, radius: number): ShapeSpec {
  return { kind: 'capsule', halfHeight, radius };
}
export function convex(points: readonly Vector3[]): ShapeSpec {
  const flat: number[] = [];
  for (const p of points) flat.push(p.x, p.y, p.z);
  return { kind: 'convex', points: flat };
}

export function shapeVolume(spec: ShapeSpec): number {
  switch (spec.kind) {
    case 'box':
      return 8 * spec.hx * spec.hy * spec.hz;
    case 'sphere':
      return (4 / 3) * Math.PI * spec.radius ** 3;
    case 'cylinder':
      return Math.PI * spec.radius ** 2 * spec.halfHeight * 2;
    case 'capsule':
      return Math.PI * spec.radius ** 2 * spec.halfHeight * 2 + (4 / 3) * Math.PI * spec.radius ** 3;
    case 'convex':
      return convexSpecVolume(spec.points);
  }
}

function convexSpecVolume(points: readonly number[]): number {
  // Fragments cache their volume in the spec's first slot at creation time is
  // not possible (points are geometry), so recompute from the hull.
  const pts = specPoints({ kind: 'convex', points: [...points] });
  if (pts.length < 4) return 0.001;
  let volume = 0;
  const geom = new ConvexGeometry(pts);
  const pos = geom.getAttribute('position');
  for (let i = 0; i < pos.count; i += 3) {
    const ax = pos.getX(i);
    const ay = pos.getY(i);
    const az = pos.getZ(i);
    const bx = pos.getX(i + 1);
    const by = pos.getY(i + 1);
    const bz = pos.getZ(i + 1);
    const cx = pos.getX(i + 2);
    const cy = pos.getY(i + 2);
    const cz = pos.getZ(i + 2);
    volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  geom.dispose();
  return Math.max(Math.abs(volume), 1e-5);
}

/** Half-extent of the shape's bounding sphere. Used for culling and snapping. */
export function shapeRadius(spec: ShapeSpec): number {
  switch (spec.kind) {
    case 'box':
      return Math.hypot(spec.hx, spec.hy, spec.hz);
    case 'sphere':
      return spec.radius;
    case 'cylinder':
    case 'capsule':
      return Math.hypot(spec.halfHeight + (spec.kind === 'capsule' ? spec.radius : 0), spec.radius);
    case 'convex': {
      let max = 0;
      for (let i = 0; i < spec.points.length; i += 3) {
        max = Math.max(max, Math.hypot(spec.points[i]!, spec.points[i + 1]!, spec.points[i + 2]!));
      }
      return max;
    }
  }
}

/**
 * Mean projected area of the shape, in m².
 *
 * By Cauchy's formula, the average area a convex body presents to a direction
 * chosen at random is a quarter of its surface area. That is the honest number
 * for anything that acts across a body's exposed face — aerodynamic drag, a
 * blast front — and it is far better than the bounding disc, which overstates
 * a cube by more than a factor of two and makes every explosion and every gust
 * behave as if objects were bigger than they are.
 */
export function shapeCrossSection(spec: ShapeSpec): number {
  switch (spec.kind) {
    case 'sphere':
      return Math.PI * spec.radius * spec.radius;
    case 'cylinder':
    case 'capsule': {
      const h = spec.halfHeight * 2 + (spec.kind === 'capsule' ? spec.radius * 2 : 0);
      const r = spec.radius;
      return (2 * Math.PI * r * r + 2 * Math.PI * r * h) / 4;
    }
    default: {
      const e = shapeHalfExtents(spec, new Vector3());
      return 2 * (e.x * e.y + e.y * e.z + e.z * e.x);
    }
  }
}

/** Half-extents of the shape's local bounding box. */
export function shapeHalfExtents(spec: ShapeSpec, out = new Vector3()): Vector3 {
  switch (spec.kind) {
    case 'box':
      return out.set(spec.hx, spec.hy, spec.hz);
    case 'sphere':
      return out.set(spec.radius, spec.radius, spec.radius);
    case 'cylinder':
      return out.set(spec.radius, spec.halfHeight, spec.radius);
    case 'capsule':
      return out.set(spec.radius, spec.halfHeight + spec.radius, spec.radius);
    case 'convex': {
      let x = 0;
      let y = 0;
      let z = 0;
      for (let i = 0; i < spec.points.length; i += 3) {
        x = Math.max(x, Math.abs(spec.points[i]!));
        y = Math.max(y, Math.abs(spec.points[i + 1]!));
        z = Math.max(z, Math.abs(spec.points[i + 2]!));
      }
      return out.set(x, y, z);
    }
  }
}

export function colliderDesc(spec: ShapeSpec): RAPIER.ColliderDesc {
  switch (spec.kind) {
    case 'box':
      return RAPIER.ColliderDesc.cuboid(spec.hx, spec.hy, spec.hz);
    case 'sphere':
      return RAPIER.ColliderDesc.ball(spec.radius);
    case 'cylinder':
      return RAPIER.ColliderDesc.cylinder(spec.halfHeight, spec.radius);
    case 'capsule':
      return RAPIER.ColliderDesc.capsule(spec.halfHeight, spec.radius);
    case 'convex': {
      const desc = RAPIER.ColliderDesc.convexHull(new Float32Array(spec.points));
      // A degenerate fragment (coplanar points) has no hull; fall back to a
      // tiny cube so the piece still exists rather than vanishing silently.
      return desc ?? RAPIER.ColliderDesc.cuboid(0.02, 0.02, 0.02);
    }
  }
}

export function shapeGeometry(spec: ShapeSpec): BufferGeometry {
  switch (spec.kind) {
    case 'box':
      return new BoxGeometry(spec.hx * 2, spec.hy * 2, spec.hz * 2);
    case 'sphere':
      return new SphereGeometry(spec.radius, 24, 16);
    case 'cylinder':
      return new CylinderGeometry(spec.radius, spec.radius, spec.halfHeight * 2, 24);
    case 'capsule':
      return new CapsuleGeometry(spec.radius, spec.halfHeight * 2, 6, 16);
    case 'convex': {
      const pts = specPoints(spec);
      if (pts.length < 4) return new BoxGeometry(0.04, 0.04, 0.04);
      try {
        return new ConvexGeometry(pts);
      } catch {
        return new BoxGeometry(0.04, 0.04, 0.04);
      }
    }
  }
}

export function specPoints(spec: ShapeSpec): Vector3[] {
  if (spec.kind !== 'convex') return [];
  const out: Vector3[] = [];
  for (let i = 0; i < spec.points.length; i += 3) {
    out.push(new Vector3(spec.points[i], spec.points[i + 1], spec.points[i + 2]));
  }
  return out;
}

/**
 * The half-spaces that bound this shape, in local space.
 *
 * Curved shapes have no exact half-space form, so they are approximated by a
 * polyhedron — a sphere fractures like a faceted stone, which reads as
 * correct and keeps every fragment convex.
 */
export function shapePlanes(spec: ShapeSpec): Plane[] {
  switch (spec.kind) {
    case 'box':
      return boxPlanes(spec.hx, spec.hy, spec.hz);
    case 'sphere':
      return polyhedronPlanes(spec.radius, spec.radius, spec.radius);
    case 'cylinder':
    case 'capsule': {
      const h = spec.halfHeight + (spec.kind === 'capsule' ? spec.radius : 0);
      return [
        { nx: 0, ny: 1, nz: 0, d: h },
        { nx: 0, ny: -1, nz: 0, d: h },
        ...radialPlanes(spec.radius, 10),
      ];
    }
    case 'convex':
      return planesFromPoints(specPoints(spec));
  }
}

function radialPlanes(radius: number, count: number) {
  const planes: Plane[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    planes.push({ nx: Math.cos(a), ny: 0, nz: Math.sin(a), d: radius });
  }
  return planes;
}

/** A 14-sided approximation (cube + corners), good enough for a fractured ball. */
function polyhedronPlanes(rx: number, ry: number, rz: number): Plane[] {
  const planes = boxPlanes(rx, ry, rz);
  const k = 1 / Math.sqrt(3);
  const r = (rx + ry + rz) / 3;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        planes.push({ nx: sx * k, ny: sy * k, nz: sz * k, d: r * 0.94 });
      }
    }
  }
  return planes;
}
