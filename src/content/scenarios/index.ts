import { Vector3 } from 'three';
import { Registry } from '@/core/Registry.ts';
import type { SandboxContext } from '@/app/Context.ts';

/**
 * A starting situation.
 *
 * Scenarios are just scripted sequences of the same placements a user could
 * make by hand — which is the honest test of whether the building tools are
 * expressive enough. If a scenario ever needs something the tools cannot do,
 * that is a gap in the tools.
 */
export interface ScenarioDef {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  build(ctx: SandboxContext): void;
}

export const scenarios = new Registry<ScenarioDef>('scenario');

function define(def: ScenarioDef): ScenarioDef {
  return scenarios.add(def);
}

define({
  id: 'empty',
  label: 'Taller vacío',
  description: 'Solo el terreno. Para empezar de cero.',
  build() {
    // Nothing: the ground is always there.
  },
});

define({
  id: 'street',
  label: 'Calle',
  description: 'Tres casas, una columnata y un coche. El escenario de referencia.',
  build(ctx) {
    const previous = ctx.state.materialId;

    ctx.state.materialId = 'brick';
    ctx.placePrefab('house', new Vector3(-14, 0, -6));
    ctx.placePrefab('house', new Vector3(0, 0, -6));
    ctx.state.materialId = 'plaster';
    ctx.placePrefab('house', new Vector3(14, 0, -6));

    ctx.state.materialId = 'stone';
    ctx.state.placementYaw = 0;
    ctx.placePrefab('colonnade', new Vector3(0, 0, 14));

    ctx.state.materialId = 'wood';
    ctx.placePrefab('crates', new Vector3(-8, 0, 6));

    ctx.state.placementYaw = Math.PI;
    ctx.placePrefab('car', new Vector3(9, 0, 6));

    ctx.state.materialId = previous;
    ctx.state.placementYaw = 0;
  },
});

define({
  id: 'demolition',
  label: 'Demolición',
  description: 'Un bloque de viviendas de hormigón sobre pilares. Quita uno y observa.',
  build(ctx) {
    const previous = ctx.state.materialId;
    ctx.state.materialId = 'concrete';
    ctx.placePrefab('apartment', new Vector3(0, 0, 0));
    ctx.state.materialId = 'brick';
    ctx.placePrefab('wall', new Vector3(0, 0, 12));
    ctx.state.materialId = 'wood';
    ctx.placePrefab('crates', new Vector3(-10, 0, 8));
    ctx.state.materialId = previous;
  },
});

define({
  id: 'lab',
  label: 'Laboratorio',
  description: 'Rampa, dominó, pirámide y una torre al límite. Para medir fenómenos.',
  build(ctx) {
    const previous = ctx.state.materialId;

    ctx.state.materialId = 'concrete';
    ctx.state.placementYaw = 0;
    ctx.placePrefab('ramp', new Vector3(-18, 0, -10));

    ctx.state.materialId = 'terracotta';
    ctx.placePrefab('dominoes', new Vector3(4, 0, -8));

    ctx.state.materialId = 'stone';
    ctx.placePrefab('pyramid', new Vector3(-8, 0, 10));

    ctx.state.materialId = 'glass';
    ctx.placePrefab('tower', new Vector3(8, 0, 8));

    ctx.state.materialId = 'steel';
    ctx.placePrefab('bridge', new Vector3(16, 0, -2));

    ctx.state.materialId = previous;
  },
});
