import { Vector3 } from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';

/**
 * Convex geometry as an intersection of half-spaces.
 *
 * A convex piece is stored as a list of planes, where a point `p` is inside the
 * piece when `n · p <= d` for every plane. This representation is what makes
 * real fracture cheap: cutting a piece is just *adding a plane*, and a Voronoi
 * cell is just the original planes plus one bisector per neighbouring seed.
 * Converting back to vertices (for rendering and for physics colliders) is a
 * vertex-enumeration pass over plane triples.
 *
 * Everything downstream benefits: every fragment is convex by construction, so
 * it maps directly onto a fast convex collider with no decomposition step.
 */
export interface Plane {
  /** Outward unit normal. */
  nx: number;
  ny: number;
  nz: number;
  /** Offset: the plane is `n · x = d`, and `n · x <= d` is inside. */
  d: number;
}

export function plane(nx: number, ny: number, nz: number, d: number): Plane {
  const len = Math.hypot(nx, ny, nz) || 1;
  return { nx: nx / len, ny: ny / len, nz: nz / len, d: d / len };
}

/** The plane bisecting `a` and `b`, oriented so that `a`'s side is inside. */
export function bisector(a: Vector3, b: Vector3): Plane {
  const nx = b.x - a.x;
  const ny = b.y - a.y;
  const nz = b.z - a.z;
  const mx = (a.x + b.x) * 0.5;
  const my = (a.y + b.y) * 0.5;
  const mz = (a.z + b.z) * 0.5;
  return plane(nx, ny, nz, nx * mx + ny * my + nz * mz);
}

/** Half-spaces of an axis-aligned box centred on the origin. */
export function boxPlanes(hx: number, hy: number, hz: number): Plane[] {
  return [
    { nx: 1, ny: 0, nz: 0, d: hx },
    { nx: -1, ny: 0, nz: 0, d: hx },
    { nx: 0, ny: 1, nz: 0, d: hy },
    { nx: 0, ny: -1, nz: 0, d: hy },
    { nx: 0, ny: 0, nz: 1, d: hz },
    { nx: 0, ny: 0, nz: -1, d: hz },
  ];
}

const PLANE_EPS = 1e-4;

/** Drops planes that duplicate another (the hull emits one per triangle). */
export function dedupePlanes(planes: readonly Plane[]): Plane[] {
  const out: Plane[] = [];
  for (const p of planes) {
    let duplicate = false;
    for (const q of out) {
      if (
        Math.abs(p.nx - q.nx) < 1e-3 &&
        Math.abs(p.ny - q.ny) < 1e-3 &&
        Math.abs(p.nz - q.nz) < 1e-3 &&
        Math.abs(p.d - q.d) < 1e-3
      ) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) out.push(p);
  }
  return out;
}

/**
 * The half-spaces of the convex hull of a point cloud.
 *
 * Used to fracture shapes that were not authored as boxes: we take whatever
 * mesh the object has, hull it, and treat the hull faces as the starting cell.
 */
export function planesFromPoints(points: readonly Vector3[]): Plane[] {
  if (points.length < 4) return [];
  try {
    const hull = new ConvexHull().setFromPoints(points as Vector3[]);
    const planes = hull.faces.map((face) =>
      plane(face.normal.x, face.normal.y, face.normal.z, face.constant),
    );
    return dedupePlanes(planes);
  } catch {
    return [];
  }
}

/**
 * Vertex enumeration: every point where three planes meet and which satisfies
 * all the others is a corner of the polyhedron.
 *
 * O(P³) in the number of planes, but P is small (a fractured box cell has
 * 6 base planes plus one bisector per neighbour), and this only runs at the
 * moment something breaks — never per frame.
 */
export function halfSpaceVertices(planes: readonly Plane[], tolerance = 1e-5): Vector3[] {
  const n = planes.length;
  if (n < 4) return [];
  const verts: Vector3[] = [];

  for (let i = 0; i < n; i++) {
    const a = planes[i]!;
    for (let j = i + 1; j < n; j++) {
      const b = planes[j]!;
      // cross(a.n, b.n) — degenerate when the two planes are parallel.
      const cx = a.ny * b.nz - a.nz * b.ny;
      const cy = a.nz * b.nx - a.nx * b.nz;
      const cz = a.nx * b.ny - a.ny * b.nx;
      if (cx * cx + cy * cy + cz * cz < 1e-10) continue;

      for (let k = j + 1; k < n; k++) {
        const c = planes[k]!;
        const det = c.nx * cx + c.ny * cy + c.nz * cz;
        if (Math.abs(det) < 1e-8) continue;

        // Cramer's rule on the 3x3 system of the three plane equations.
        const bcx = b.ny * c.nz - b.nz * c.ny;
        const bcy = b.nz * c.nx - b.nx * c.nz;
        const bcz = b.nx * c.ny - b.ny * c.nx;
        const cax = c.ny * a.nz - c.nz * a.ny;
        const cay = c.nz * a.nx - c.nx * a.nz;
        const caz = c.nx * a.ny - c.ny * a.nx;

        const inv = 1 / det;
        const x = (a.d * bcx + b.d * cax + c.d * cx) * inv;
        const y = (a.d * bcy + b.d * cay + c.d * cy) * inv;
        const z = (a.d * bcz + b.d * caz + c.d * cz) * inv;

        let inside = true;
        for (let m = 0; m < n; m++) {
          const p = planes[m]!;
          if (p.nx * x + p.ny * y + p.nz * z > p.d + tolerance) {
            inside = false;
            break;
          }
        }
        if (!inside) continue;

        let duplicate = false;
        for (const v of verts) {
          if (Math.abs(v.x - x) < PLANE_EPS && Math.abs(v.y - y) < PLANE_EPS && Math.abs(v.z - z) < PLANE_EPS) {
            duplicate = true;
            break;
          }
        }
        if (!duplicate) verts.push(new Vector3(x, y, z));
      }
    }
  }
  return verts;
}

export interface ConvexMass {
  volume: number;
  centroid: Vector3;
}

/**
 * Exact volume and centroid of the convex hull of a point set, by summing the
 * signed tetrahedra spanned by each hull face and the origin.
 *
 * Fragments need real volume: mass comes from `density * volume`, and a piece
 * whose mass was guessed floats or sinks through the floor in a way that
 * immediately reads as fake.
 */
export function convexMass(points: readonly Vector3[]): ConvexMass {
  const result: ConvexMass = { volume: 0, centroid: new Vector3() };
  if (points.length < 4) return result;

  let hull: ConvexHull;
  try {
    hull = new ConvexHull().setFromPoints(points as Vector3[]);
  } catch {
    return result;
  }

  let volume = 0;
  const centroid = new Vector3();

  for (const face of hull.faces) {
    // Fan-triangulate the face from its first vertex.
    const first = face.edge;
    let edge = first.next;
    const a = first.head().point;
    while (edge.next !== first) {
      const b = edge.head().point;
      const c = edge.next.head().point;
      // Signed volume of the tetrahedron (origin, a, b, c).
      const v =
        (a.x * (b.y * c.z - b.z * c.y) +
          a.y * (b.z * c.x - b.x * c.z) +
          a.z * (b.x * c.y - b.y * c.x)) /
        6;
      volume += v;
      centroid.x += ((a.x + b.x + c.x) / 4) * v;
      centroid.y += ((a.y + b.y + c.y) / 4) * v;
      centroid.z += ((a.z + b.z + c.z) / 4) * v;
      edge = edge.next;
    }
  }

  if (Math.abs(volume) < 1e-12) return result;
  centroid.divideScalar(volume);
  result.volume = Math.abs(volume);
  result.centroid = centroid;
  return result;
}

/** Longest distance from `centre` to any point — used for broad-phase culling. */
export function boundingRadius(points: readonly Vector3[], centre: Vector3): number {
  let max = 0;
  for (const p of points) max = Math.max(max, p.distanceToSquared(centre));
  return Math.sqrt(max);
}
