import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';

/**
 * Oriented bounding box, in world space.
 */
export interface Obb {
  centre: Vector3;
  /** Half-extents along the box's own axes. */
  half: Vector3;
  /** Rotation from box space to world space. */
  rotation: Quaternion;
}

const EPS = 1e-6;

/**
 * Separating-axis test between two oriented boxes.
 *
 * Used to decide which parts of a structure are actually touching and should
 * therefore be welded to each other. The obvious cheaper test — comparing
 * bounding spheres — is badly wrong for the shapes buildings are made of: a
 * six-metre ring beam and a roof plank have overlapping bounding spheres while
 * being two metres apart, and welding them creates a joint with enormous
 * leverage that the solver cannot hold. It fails on the first frame, and the
 * roof falls off a house that should have stood.
 *
 * Fifteen axes decide it exactly: three faces per box, plus the nine
 * cross-products of their edge directions.
 */
export function obbOverlap(a: Obb, b: Obb, margin = 0): boolean {
  const rotA = new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromQuaternion(a.rotation));
  const rotB = new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromQuaternion(b.rotation));

  // Rotation of B expressed in A's frame, and the translation between them.
  const R: number[][] = [[], [], []];
  const AbsR: number[][] = [[], [], []];
  const ea = [a.half.x + margin, a.half.y + margin, a.half.z + margin];
  const eb = [b.half.x + margin, b.half.y + margin, b.half.z + margin];

  const axesA = columns(rotA);
  const axesB = columns(rotB);

  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      R[i]![j] = axesA[i]!.dot(axesB[j]!);
      AbsR[i]![j] = Math.abs(R[i]![j]!) + EPS;
    }
  }

  const delta = new Vector3().subVectors(b.centre, a.centre);
  const t = [delta.dot(axesA[0]!), delta.dot(axesA[1]!), delta.dot(axesA[2]!)];

  // A's face normals.
  for (let i = 0; i < 3; i++) {
    const ra = ea[i]!;
    const rb = eb[0]! * AbsR[i]![0]! + eb[1]! * AbsR[i]![1]! + eb[2]! * AbsR[i]![2]!;
    if (Math.abs(t[i]!) > ra + rb) return false;
  }

  // B's face normals.
  for (let j = 0; j < 3; j++) {
    const ra = ea[0]! * AbsR[0]![j]! + ea[1]! * AbsR[1]![j]! + ea[2]! * AbsR[2]![j]!;
    const rb = eb[j]!;
    if (Math.abs(t[0]! * R[0]![j]! + t[1]! * R[1]![j]! + t[2]! * R[2]![j]!) > ra + rb) return false;
  }

  // The nine edge-edge axes.
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const i1 = (i + 1) % 3;
      const i2 = (i + 2) % 3;
      const j1 = (j + 1) % 3;
      const j2 = (j + 2) % 3;
      const ra = ea[i1]! * AbsR[i2]![j]! + ea[i2]! * AbsR[i1]![j]!;
      const rb = eb[j1]! * AbsR[i]![j2]! + eb[j2]! * AbsR[i]![j1]!;
      const distance = Math.abs(t[i2]! * R[i1]![j]! - t[i1]! * R[i2]![j]!);
      if (distance > ra + rb) return false;
    }
  }

  return true;
}

function columns(m: Matrix3): [Vector3, Vector3, Vector3] {
  const e = m.elements;
  return [
    new Vector3(e[0], e[1], e[2]),
    new Vector3(e[3], e[4], e[5]),
    new Vector3(e[6], e[7], e[8]),
  ];
}

/** The world-space point on `a`'s surface closest to `b`'s centre. */
export function contactPointBetween(a: Obb, b: Obb): Vector3 {
  const local = b.centre.clone().sub(a.centre).applyQuaternion(a.rotation.clone().invert());
  local.x = Math.max(-a.half.x, Math.min(a.half.x, local.x));
  local.y = Math.max(-a.half.y, Math.min(a.half.y, local.y));
  local.z = Math.max(-a.half.z, Math.min(a.half.z, local.z));
  return local.applyQuaternion(a.rotation).add(a.centre);
}
