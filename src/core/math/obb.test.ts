import { describe, expect, it } from 'vitest';
import { Euler, Quaternion, Vector3 } from 'three';
import { contactPointBetween, obbOverlap, type Obb } from './obb.ts';

const at = (x: number, y: number, z: number, half = 0.5, yaw = 0): Obb => ({
  centre: new Vector3(x, y, z),
  half: new Vector3(half, half, half),
  rotation: new Quaternion().setFromEuler(new Euler(0, yaw, 0)),
});

describe('oriented bounding boxes', () => {
  it('detects overlap and separation on axis-aligned boxes', () => {
    expect(obbOverlap(at(0, 0, 0), at(0.5, 0, 0))).toBe(true);
    expect(obbOverlap(at(0, 0, 0), at(1.2, 0, 0))).toBe(false);
    // Exactly touching counts once a small margin is allowed.
    expect(obbOverlap(at(0, 0, 0), at(1.0, 0, 0), 0.02)).toBe(true);
  });

  it('separates boxes that a bounding-sphere test would join', () => {
    // A long beam and a small block two metres apart: their bounding spheres
    // overlap comfortably, their boxes do not touch at all.
    const beam: Obb = {
      centre: new Vector3(0, 0, 0),
      half: new Vector3(3.5, 0.1, 0.2),
      rotation: new Quaternion(),
    };
    const block = at(0, 2, 0, 0.3);
    expect(beam.half.length() + block.half.length()).toBeGreaterThan(2);
    expect(obbOverlap(beam, block, 0.05)).toBe(false);
  });

  it('accounts for rotation', () => {
    const a = at(0, 0, 0);
    // Rotated 45°, the corner reaches further along X than the face does.
    const rotated = at(1.15, 0, 0, 0.5, Math.PI / 4);
    expect(obbOverlap(a, rotated)).toBe(true);
    expect(obbOverlap(a, at(1.15, 0, 0, 0.5, 0))).toBe(false);
  });

  it('finds a contact point on the shared face', () => {
    const point = contactPointBetween(at(0, 0, 0), at(0.9, 0, 0));
    expect(point.x).toBeCloseTo(0.5, 5);
    expect(point.y).toBeCloseTo(0, 5);
  });
});
