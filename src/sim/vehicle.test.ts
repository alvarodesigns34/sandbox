import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Headless } from './Headless.ts';
import '@/content/prefabs/index.ts';

describe('driving', () => {
  it('accelerates, steers and stops', async () => {
    const world = await Headless.create();
    world.place('car', new Vector3(0, 0, 0));
    world.run(0.6);
    const chassis = world.sim.get(world.vehicles.active!)!;

    const start = chassis.body.translation();
    world.vehicles.input.throttle = 1;
    world.run(3);
    const after = chassis.body.translation();
    const travelled = Math.hypot(after.x - start.x, after.z - start.z);
    console.log(`recorrido en 3 s: ${travelled.toFixed(2)} m`);
    expect(travelled, 'el coche apenas se mueve').toBeGreaterThan(8);

    // Braking must actually stop it, not just cut power.
    world.vehicles.input.throttle = 0;
    world.vehicles.input.brake = 1;
    world.run(2.5);
    const v = chassis.body.linvel();
    expect(Math.hypot(v.x, v.z)).toBeLessThan(1.5);
  }, 60000);

  it('keeps going after losing a wheel', async () => {
    const world = await Headless.create();
    const parts = world.place('car', new Vector3(0, 0, 0));
    world.run(0.5);
    const wheel = parts.find((p) => p.tags.has('wheel'))!;
    world.sim.removeNow(wheel.id);

    const chassis = world.sim.get(world.vehicles.active!)!;
    const start = chassis.body.translation();
    world.vehicles.input.throttle = 1;
    world.run(3);
    const after = chassis.body.translation();
    expect(Math.hypot(after.x - start.x, after.z - start.z)).toBeGreaterThan(1);
  }, 60000);
});
