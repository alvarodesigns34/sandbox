import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import {
  bisector,
  boxPlanes,
  boundingRadius,
  convexMass,
  halfSpaceVertices,
  planesFromPoints,
} from './convex.ts';

describe('half-space geometry', () => {
  it('recovers the 8 corners of a box', () => {
    const verts = halfSpaceVertices(boxPlanes(1, 2, 3));
    expect(verts).toHaveLength(8);
    for (const v of verts) {
      expect(Math.abs(v.x)).toBeCloseTo(1, 5);
      expect(Math.abs(v.y)).toBeCloseTo(2, 5);
      expect(Math.abs(v.z)).toBeCloseTo(3, 5);
    }
  });

  it('computes exact volume and centroid of a box', () => {
    const verts = halfSpaceVertices(boxPlanes(1, 2, 3));
    const { volume, centroid } = convexMass(verts);
    expect(volume).toBeCloseTo(2 * 4 * 6, 4);
    expect(centroid.length()).toBeCloseTo(0, 5);
  });

  it('splits a box into two halves whose volumes sum to the whole', () => {
    const base = boxPlanes(1, 1, 1);
    const a = new Vector3(-0.5, 0, 0);
    const b = new Vector3(0.5, 0, 0);

    const left = halfSpaceVertices([...base, bisector(a, b)]);
    const right = halfSpaceVertices([...base, bisector(b, a)]);

    const vl = convexMass(left).volume;
    const vr = convexMass(right).volume;
    expect(vl).toBeCloseTo(4, 4);
    expect(vr).toBeCloseTo(4, 4);
    expect(vl + vr).toBeCloseTo(8, 4);
  });

  it('conserves volume across a many-seed Voronoi partition', () => {
    const base = boxPlanes(1, 1, 1);
    const seeds: Vector3[] = [];
    let s = 1;
    const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 14; i++) seeds.push(new Vector3(rand(), rand(), rand()));

    let total = 0;
    for (let i = 0; i < seeds.length; i++) {
      const planes = [...base];
      for (let j = 0; j < seeds.length; j++) {
        if (i !== j) planes.push(bisector(seeds[i]!, seeds[j]!));
      }
      total += convexMass(halfSpaceVertices(planes)).volume;
    }
    // Voronoi cells tile the box exactly; any leak means the enumeration is wrong.
    expect(total).toBeCloseTo(8, 3);
  });

  it('round-trips an arbitrary convex mesh through plane extraction', () => {
    const corners = halfSpaceVertices(boxPlanes(2, 1, 1));
    const planes = planesFromPoints(corners);
    expect(planes).toHaveLength(6);
    expect(convexMass(halfSpaceVertices(planes)).volume).toBeCloseTo(16, 4);
  });

  it('measures bounding radius', () => {
    const verts = halfSpaceVertices(boxPlanes(1, 1, 1));
    expect(boundingRadius(verts, new Vector3())).toBeCloseTo(Math.sqrt(3), 5);
  });
});
