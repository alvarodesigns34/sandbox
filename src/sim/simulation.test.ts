import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Headless } from './Headless.ts';
import { prefabs } from '@/content/Prefab.ts';
import { phenomena } from '@/phenomena/Phenomenon.ts';
import '@/content/prefabs/index.ts';
import '@/phenomena/index.ts';
import { box } from '@/sim/shapes.ts';

describe('the simulated world', () => {
  beforeAll(() => {
    // Registries are filled by importing the content modules above.
    expect(prefabs.size).toBeGreaterThan(5);
    expect(phenomena.size).toBeGreaterThan(5);
  });

  it('builds every prefab and steps without the engine faulting', async () => {
    for (const def of prefabs.list()) {
      const world = await Headless.create();
      const parts = world.place(def.id, new Vector3(0, 0, 0));
      expect(parts.length, `${def.id} produced no parts`).toBeGreaterThan(0);
      world.run(1);
      expect(world.sim.entities.size, `${def.id} lost every body`).toBeGreaterThan(1);
    }
  }, 120000);

  it('leaves a built structure standing at rest', async () => {
    const world = await Headless.create();
    const parts = world.place('house', new Vector3(0, 0, 0), 'brick');
    const before = world.positionsOf(parts);
    world.run(3);
    const after = world.positionsOf(parts);

    let worst = 0;
    for (let i = 0; i < Math.min(before.length, after.length); i++) {
      worst = Math.max(worst, before[i]!.distanceTo(after[i]!));
    }
    // Nothing may drift more than a fraction of a brick. Overlapping colliders
    // in a prefab show up here as parts launching themselves apart.
    expect(worst).toBeLessThan(0.2);
  }, 60000);

  it('breaks a body where it is struck and conserves it as fragments', async () => {
    const world = await Headless.create();
    const target = world.sim.spawn({
      shape: box(0.6, 0.6, 0.6),
      material: 'terracotta',
      position: new Vector3(0, 0.6, 0),
      name: 'objetivo',
    });
    const id = target.id;

    world.sim.spawn({
      shape: box(0.4, 0.4, 0.4),
      material: 'steel',
      position: new Vector3(0, 9, 0),
      linvel: new Vector3(0, -45, 0),
      ccd: true,
      name: 'proyectil',
    });

    world.run(3);
    expect(world.sim.entities.has(id)).toBe(false);
    const debris = [...world.sim.entities.values()].filter((e) => e.debris);
    expect(debris.length).toBeGreaterThan(3);
  }, 60000);

  it('respects material strength: steel survives what terracotta does not', async () => {
    const survived = async (materialId: string) => {
      const world = await Headless.create();
      const target = world.sim.spawn({
        shape: box(0.6, 0.6, 0.6),
        material: materialId,
        position: new Vector3(0, 0.6, 0),
      });
      const id = target.id;
      world.sim.spawn({
        shape: box(0.4, 0.4, 0.4),
        material: 'steel',
        position: new Vector3(0, 9, 0),
        linvel: new Vector3(0, -45, 0),
        ccd: true,
      });
      world.run(3);
      return world.sim.entities.has(id);
    };
    expect(await survived('terracotta')).toBe(false);
    expect(await survived('steel')).toBe(true);
  }, 60000);

  it('runs every phenomenon without faulting', async () => {
    for (const def of phenomena.list()) {
      const world = await Headless.create();
      world.place('crates', new Vector3(0, 0, 0), 'wood');
      world.trigger(def.id, new Vector3(0, 1.5, 0));
      world.run(1.5);
      expect(world.sim.entities.size, `${def.id} emptied the world`).toBeGreaterThan(1);
    }
  }, 120000);

  it('shields bodies behind a wall from a blast', async () => {
    const speedAfterBlast = async (withWall: boolean) => {
      const world = await Headless.create();
      if (withWall) world.place('wall', new Vector3(0, 0, 0), 'concrete');
      const probe = world.sim.spawn({
        shape: box(0.4, 0.4, 0.4),
        material: 'wood',
        position: new Vector3(0, 0.4, 2.4),
      });
      // Scene queries — and therefore the blast's line-of-sight check — are
      // only valid once the engine has stepped at least once.
      world.run(0.3);
      const before = probe.body.linvel();
      world.trigger('explosion', new Vector3(0, 1, -2.4), { damage: 0 });
      world.run(0.05);
      const after = probe.body.linvel();
      return Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z);
    };
    const open = await speedAfterBlast(false);
    const shielded = await speedAfterBlast(true);
    expect(open).toBeGreaterThan(0.2);
    expect(shielded).toBeLessThan(open * 0.8);
  }, 60000);

  it('demolishes a concrete building with a charge, and only dents it with a small one', async () => {
    const outcome = async (power: number) => {
      const world = await Headless.create();
      const parts = world.place('apartment', new Vector3(0, 0, 0), 'concrete');
      world.run(0.6);
      const before = world.averageHeight();
      world.trigger('explosion', new Vector3(0, 3, 0), { power, radius: 30 });
      world.run(4);
      return {
        debris: world.sim.debrisCount,
        survivors: parts.filter((p) => world.sim.entities.has(p.id)).length,
        placed: parts.length,
        drop: before - world.averageHeight(),
      };
    };

    const big = await outcome(20000);
    const small = await outcome(900);
    console.log(
      `carga grande: ${big.debris} escombros, baja ${big.drop.toFixed(2)} m · ` +
        `carga pequeña: ${small.debris} escombros, baja ${small.drop.toFixed(2)} m`,
    );

    // The building comes down. Counting surviving *parts* is the wrong measure
    // — a slab that fell four metres is still a slab — so the claim is about
    // where the building ended up.
    expect(big.debris, 'una carga grande debe romper').toBeGreaterThan(40);
    expect(big.drop, 'una carga grande debe derribar el edificio').toBeGreaterThan(1.5);

    // And a small one does not. This is the half of the test that matters:
    // without it, "everything explodes" would pass.
    expect(small.drop, 'una carga pequeña no debe derribarlo').toBeLessThan(big.drop * 0.3);
    expect(small.survivors, 'una carga pequeña arrasa el edificio').toBeGreaterThan(
      small.placed * 0.85,
    );
  }, 120000);

  it('keeps debris within its budget', async () => {
    const world = await Headless.create();
    world.sim.settings.debrisBudget = 60;
    world.place('apartment', new Vector3(0, 0, 0), 'plaster');
    world.trigger('explosion', new Vector3(0, 3, 0), { power: 16000, radius: 40 });
    world.run(6);
    expect(world.sim.debrisCount).toBeLessThanOrEqual(60);
  }, 60000);

  it('drives the car forward under power', async () => {
    const world = await Headless.create();
    world.place('car', new Vector3(0, 0, 0));
    expect(world.vehicles.vehicles.size).toBe(1);
    world.run(0.6);

    const chassis = world.sim.get(world.vehicles.active!)!;
    const start = chassis.body.translation();
    world.vehicles.input.throttle = 1;
    world.run(3);
    const end = chassis.body.translation();
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeGreaterThan(2);
  }, 60000);
});
