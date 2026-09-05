import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Headless } from '@/sim/Headless.ts';
import { prefabs } from '@/content/Prefab.ts';
import '@/content/prefabs/index.ts';
import '@/phenomena/index.ts';

/**
 * Nothing may destroy itself.
 *
 * A prefab whose parts overlap looks perfectly fine and is quietly a bomb: the
 * solver resolves the interpenetration with whatever force that takes, the
 * force exceeds the material's strength, the parts shatter, and the fragments
 * spawn inside their neighbours and do it again. It is the single easiest way
 * to ruin a physics sandbox, and it is invisible until you count.
 */
describe('prefab stability', () => {
  const trials: Array<[string, string]> = [];
  for (const def of prefabs.list()) {
    for (const material of ['brick', 'plaster', 'wood', 'glass']) {
      trials.push([def.id, material]);
    }
  }

  for (const [id, materialId] of trials) {
    it(`"${id}" in ${materialId} survives being placed`, async () => {
      const world = await Headless.create();
      const parts = world.place(id, new Vector3(0, 0, 0), materialId);
      const placed = parts.length;
      world.run(2.5);

      const debris = world.sim.debrisCount;
      const alive = parts.filter((p) => world.sim.entities.has(p.id)).length;

      expect(debris, `${id}/${materialId} produjo ${debris} fragmentos por sí solo`).toBeLessThanOrEqual(4);
      expect(alive, `${id}/${materialId} perdió piezas: ${alive}/${placed}`).toBeGreaterThanOrEqual(
        Math.floor(placed * 0.96),
      );
    }, 60000);
  }
});
