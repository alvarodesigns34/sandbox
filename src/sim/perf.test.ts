import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Headless } from './Headless.ts';
import '@/content/prefabs/index.ts';
import '@/phenomena/index.ts';

/**
 * Performance budget.
 *
 * A physics sandbox that cannot keep up is not a sandbox: the moment the step
 * costs more than the frame, the world runs in slow motion and every intuition
 * about weight and speed is wrong. This pins the cost of a realistic scene so
 * the budget is a number somebody has to argue with, rather than something
 * that erodes one prefab at a time.
 */
describe('performance', () => {
  it('steps a full street scene inside the frame budget', async () => {
    const world = await Headless.create();
    world.place('house', new Vector3(-14, 0, -6), 'brick');
    world.place('house', new Vector3(0, 0, -6), 'brick');
    world.place('house', new Vector3(14, 0, -6), 'plaster');
    world.place('colonnade', new Vector3(0, 0, 14), 'stone');
    world.place('crates', new Vector3(-8, 0, 6), 'wood');
    world.place('car', new Vector3(9, 0, 6));

    // Let the scene settle, then measure the steady state.
    world.run(1);
    const started = performance.now();
    const steps = 120;
    for (let i = 0; i < steps; i++) world.sim.stepOnce();
    const perStep = (performance.now() - started) / steps;

    let asleep = 0;
    let awake = 0;
    for (const e of world.sim.entities.values()) {
      if (e.isStatic) continue;
      if (e.body.isSleeping()) asleep++;
      else awake++;
    }
    console.log(
      `escena: ${world.sim.entities.size} cuerpos (${world.sim.debrisCount} escombros), ` +
        `${world.structure.count} uniones, dormidos ${asleep}/${asleep + awake}, ${perStep.toFixed(2)} ms/paso`,
    );
    // 16.6 ms is one frame at 60 Hz; the renderer needs a share of it too.
    expect(perStep).toBeLessThan(8);
  }, 120000);

  it('keeps up while a building is collapsing', async () => {
    const world = await Headless.create();
    world.place('apartment', new Vector3(0, 0, 0), 'concrete');
    world.run(0.5);
    world.trigger('explosion', new Vector3(0, 3, 0), { power: 20000, radius: 30 });

    const started = performance.now();
    world.run(2);
    const perStep = (performance.now() - started) / (2 / world.sim.clock.fixedDelta);
    console.log(
      `derrumbe: ${world.sim.entities.size} cuerpos (${world.sim.debrisCount} escombros), ${perStep.toFixed(2)} ms/paso`,
    );
    // The measurement is only meaningful if something actually collapsed.
    expect(world.sim.debrisCount, 'el edificio no llegó a derrumbarse').toBeGreaterThan(40);
    expect(perStep).toBeLessThan(12);
  }, 120000);
});
