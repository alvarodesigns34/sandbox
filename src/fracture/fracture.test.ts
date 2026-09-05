import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Random } from '@/core/Random.ts';
import { fractureShape } from './fracture.ts';
import { box, cylinder, shapeVolume, sphere } from '@/sim/shapes.ts';

describe('voronoi fracture', () => {
  it('conserves the volume of a fractured box', () => {
    const shape = box(0.5, 0.5, 0.5);
    const fragments = fractureShape({
      shape,
      impact: new Vector3(0.5, 0.2, 0),
      pieces: 12,
      focus: 0.5,
      rng: new Random(7),
    });

    expect(fragments.length).toBeGreaterThan(6);
    const total = fragments.reduce((sum, f) => sum + f.volume, 0);
    // Slivers below the noise threshold are dropped, so allow a small deficit.
    expect(total).toBeGreaterThan(shapeVolume(shape) * 0.97);
    expect(total).toBeLessThanOrEqual(shapeVolume(shape) * 1.001);
  });

  it('is deterministic for a given seed', () => {
    const make = () =>
      fractureShape({
        shape: box(0.4, 0.3, 0.2),
        impact: new Vector3(0, 0.3, 0),
        pieces: 9,
        focus: 0.7,
        rng: new Random(1234),
      });
    const a = make();
    const b = make();
    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) {
      expect(a[i]!.volume).toBeCloseTo(b[i]!.volume, 10);
    }
  });

  it('concentrates small fragments near the impact when focus is high', () => {
    const impact = new Vector3(0.5, 0, 0);
    const fragments = fractureShape({
      shape: box(0.5, 0.5, 0.5),
      impact,
      pieces: 20,
      focus: 0.95,
      rng: new Random(99),
    });

    const near = fragments.filter((f) => f.offset.distanceTo(impact) < 0.4);
    const far = fragments.filter((f) => f.offset.distanceTo(impact) >= 0.4);
    expect(near.length).toBeGreaterThan(0);
    expect(far.length).toBeGreaterThan(0);
    const avg = (list: typeof fragments) =>
      list.reduce((s, f) => s + f.volume, 0) / Math.max(list.length, 1);
    // Debris at the point of contact must be finer than the surviving chunks.
    expect(avg(near)).toBeLessThan(avg(far));
  });

  it('fractures curved shapes without producing degenerate pieces', () => {
    for (const shape of [sphere(0.5), cylinder(0.5, 0.3)]) {
      const fragments = fractureShape({
        shape,
        impact: new Vector3(0, 0.5, 0),
        pieces: 10,
        focus: 0.4,
        rng: new Random(31),
      });
      expect(fragments.length).toBeGreaterThan(3);
      for (const f of fragments) {
        expect(f.volume).toBeGreaterThan(0);
        expect(f.shape.kind).toBe('convex');
        if (f.shape.kind === 'convex') expect(f.shape.points.length).toBeGreaterThanOrEqual(12);
      }
    }
  });
});
