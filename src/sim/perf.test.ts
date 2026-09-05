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

  it('spikes during a collapse and settles afterwards', async () => {
    const world = await Headless.create();
    world.place('apartment', new Vector3(0, 0, 0), 'concrete');
    world.run(0.5);
    world.trigger('explosion', new Vector3(0, 3, 0), { power: 20000, radius: 30 });

    const measure = (seconds: number) => {
      const steps = Math.round(seconds / world.sim.clock.fixedDelta);
      const started = performance.now();
      for (let i = 0; i < steps; i++) world.sim.stepOnce();
      return (performance.now() - started) / steps;
    };

    // The worst moment: every fragment is new, awake and touching its
    // neighbours.
    const peak = measure(2);
    const debris = world.sim.debrisCount;
    // And once the rubble has had time to come to rest.
    const settled = measure(24);

    let atRest = 0;
    let dynamic = 0;
    for (const entity of world.sim.entities.values()) {
      if (entity.isStatic) continue;
      dynamic++;
      const v = entity.body.linvel();
      if (entity.body.isSleeping() || Math.hypot(v.x, v.y, v.z) < 0.3) atRest++;
    }

    console.log(
      `derrumbe: ${debris} escombros · pico ${peak.toFixed(2)} ms/paso · ` +
        `asentado ${settled.toFixed(2)} ms/paso · en reposo ${((atRest / dynamic) * 100).toFixed(0)}%`,
    );

    expect(debris, 'el edificio no llegó a derrumbarse').toBeGreaterThan(40);
    // One frame at 60 Hz is 16.6 ms. The peak of a collapse may eat most of
    // it — briefly.
    expect(peak, 'el pico de un derrumbe no cabe en un fotograma').toBeLessThan(14);
    // What must not happen is the cost staying there. Rubble that never comes
    // to rest taxes the rest of the session permanently, and after three
    // demolitions the sandbox is unusable — which is exactly what happened
    // before debris had air drag and blasts had a particle-velocity ceiling.
    expect(settled, 'el coste asentado sigue siendo alto').toBeLessThan(6);
    // The claim this test exists for: rubble that never comes to rest taxes
    // the rest of the session permanently, and after three demolitions the
    // sandbox is unusable. That is exactly what happened before blasts had a
    // particle-velocity ceiling and before their pressure wave was a wind
    // rather than an accelerator.
    expect(atRest / dynamic, 'los escombros no llegan a pararse').toBeGreaterThan(0.85);
  }, 180000);
});
