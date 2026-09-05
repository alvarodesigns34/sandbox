import { Vector3 } from 'three';
import { Random } from '@/core/Random.ts';
import {
  bisector,
  convexMass,
  halfSpaceVertices,
  type Plane,
} from '@/core/math/convex.ts';
import { convex, shapePlanes, type ShapeSpec } from '@/sim/shapes.ts';

export interface FractureRequest {
  shape: ShapeSpec;
  /** Impact point expressed in the shape's own local space. */
  impact: Vector3;
  /** Target fragment count. Actual output can be lower if slivers are dropped. */
  pieces: number;
  /** 0 = fragments spread evenly, 1 = fragments crowd the impact point. */
  focus: number;
  rng: Random;
}

export interface Fragment {
  /** Convex shape, with its points centred on the fragment's own centroid. */
  shape: ShapeSpec;
  /** Where the fragment's centre sits, in the parent's local space. */
  offset: Vector3;
  volume: number;
}

/** Fragments below this share of the parent are discarded as visual noise. */
const MIN_RELATIVE_VOLUME = 0.004;

/**
 * Breaks a convex shape into convex fragments using a Voronoi partition.
 *
 * Real fracture, not a pre-baked animation. The shape is held as a set of
 * half-spaces; scattering N seed points inside it and adding, for each seed,
 * the bisecting plane against every other seed yields that seed's Voronoi
 * cell. The cells tile the original exactly — no gaps, no overlap, no lost
 * mass — and each one is convex by construction, which means it becomes a fast
 * convex collider with no decomposition step.
 *
 * Where the seeds go is what makes it read as a specific impact rather than a
 * generic explosion: they are drawn with a radial bias toward the point that
 * was actually struck, so a hammer blow leaves fine debris at the point of
 * contact and large chunks further away, the way brittle solids really fail.
 */
export function fractureShape(request: FractureRequest): Fragment[] {
  const { shape, impact, rng } = request;
  const pieces = Math.max(2, Math.min(request.pieces, 48));

  const basePlanes = shapePlanes(shape);
  if (basePlanes.length < 4) return [];

  const baseVertices = halfSpaceVertices(basePlanes);
  if (baseVertices.length < 4) return [];

  const base = convexMass(baseVertices);
  if (base.volume <= 1e-6) return [];

  const extent = bounds(baseVertices);
  const seeds = scatterSeeds(basePlanes, extent, base.centroid, impact, pieces, request.focus, rng);
  if (seeds.length < 2) return [];

  const fragments: Fragment[] = [];
  const minVolume = base.volume * MIN_RELATIVE_VOLUME;

  const cellPlanes: Plane[] = [];
  for (let i = 0; i < seeds.length; i++) {
    cellPlanes.length = 0;
    for (const p of basePlanes) cellPlanes.push(p);
    for (let j = 0; j < seeds.length; j++) {
      if (i !== j) cellPlanes.push(bisector(seeds[i]!, seeds[j]!));
    }

    const vertices = halfSpaceVertices(cellPlanes);
    if (vertices.length < 4) continue;

    const mass = convexMass(vertices);
    if (mass.volume < minVolume) continue;

    // Re-express the fragment around its own centre of mass: physics bodies
    // rotate about their centre, and an off-centre point cloud would make the
    // piece orbit a phantom origin.
    const centred = vertices.map((v) => v.clone().sub(mass.centroid));
    fragments.push({
      shape: convex(centred),
      offset: mass.centroid,
      volume: mass.volume,
    });
  }

  return fragments;
}

interface Bounds {
  min: Vector3;
  max: Vector3;
  radius: number;
}

function bounds(points: readonly Vector3[]): Bounds {
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const p of points) {
    min.min(p);
    max.max(p);
  }
  return { min, max, radius: min.distanceTo(max) * 0.5 };
}

function inside(planes: readonly Plane[], p: Vector3, slack = 0): boolean {
  for (const plane of planes) {
    if (plane.nx * p.x + plane.ny * p.y + plane.nz * p.z > plane.d - slack) return false;
  }
  return true;
}

/**
 * Places the seed points that define the fracture pattern.
 *
 * Two populations are mixed: a cluster around the impact (fine debris) and a
 * uniform scatter through the body (the large surviving chunks). `focus`
 * decides the balance, and it comes from the material — glass crowds the
 * impact, stone breaks into even blocks.
 */
function scatterSeeds(
  planes: readonly Plane[],
  extent: Bounds,
  centroid: Vector3,
  impact: Vector3,
  count: number,
  focus: number,
  rng: Random,
): Vector3[] {
  const seeds: Vector3[] = [];
  const dir = new Vector3();
  const candidate = new Vector3();
  const reach = Math.max(extent.radius, 1e-3);
  // Keep seeds a little inside the surface: a seed sitting exactly on a face
  // produces a zero-thickness sliver that no collider can represent.
  const slack = reach * 0.02;

  const anchor = inside(planes, impact) ? impact : centroid;
  const clustered = Math.round(count * focus);

  for (let i = 0; i < count; i++) {
    const towardImpact = i < clustered;
    let placed = false;

    for (let attempt = 0; attempt < 24 && !placed; attempt++) {
      if (towardImpact) {
        rng.unitVector(dir);
        // u^k with k>1 pushes samples toward 0, i.e. toward the impact point.
        const t = Math.pow(rng.next(), 1 + focus * 2.5);
        candidate.copy(anchor).addScaledVector(dir, t * reach * 0.9);
      } else {
        candidate.set(
          rng.range(extent.min.x, extent.max.x),
          rng.range(extent.min.y, extent.max.y),
          rng.range(extent.min.z, extent.max.z),
        );
      }
      if (inside(planes, candidate, slack)) {
        seeds.push(candidate.clone());
        placed = true;
      }
    }

    // Rejection sampling can fail on very flat shapes; fall back to a jittered
    // centroid so the piece still breaks rather than silently staying whole.
    if (!placed) {
      seeds.push(
        centroid
          .clone()
          .add(new Vector3(rng.gaussian(), rng.gaussian(), rng.gaussian()).multiplyScalar(slack)),
      );
    }
  }

  return dedupeSeeds(seeds, reach * 0.01);
}

function dedupeSeeds(seeds: readonly Vector3[], epsilon: number): Vector3[] {
  const out: Vector3[] = [];
  const e2 = epsilon * epsilon;
  for (const s of seeds) {
    let duplicate = false;
    for (const o of out) {
      if (o.distanceToSquared(s) < e2) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) out.push(s);
  }
  return out;
}
