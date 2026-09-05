import { GridHelper, Scene, Vector3 } from 'three';
import type { Entity, Simulation } from '@/sim/Simulation.ts';
import { box } from '@/sim/shapes.ts';

export const GROUND_SIZE = 260;

/**
 * The floor of the world.
 *
 * A thick static box rather than an infinite plane: a plane has no thickness,
 * and fast bodies get through it. The extra depth costs nothing and removes an
 * entire class of "my meteor fell through the ground" problems.
 */
export function createGround(sim: Simulation): Entity {
  return sim.spawn({
    shape: box(GROUND_SIZE / 2, 2, GROUND_SIZE / 2),
    material: 'bedrock',
    position: new Vector3(0, -2, 0),
    isStatic: true,
    name: 'Terreno',
    tags: ['ground'],
  });
}

/**
 * A measured grid on the ground.
 *
 * This is an instrument, not decoration: without a reference at a known
 * spacing there is no way to judge distance or the size of anything in a
 * perspective view, and every estimate of "how far did that get thrown" is a
 * guess.
 */
export function addGrid(scene: Scene): GridHelper {
  const grid = new GridHelper(GROUND_SIZE, GROUND_SIZE / 2, 0x9aa9b8, 0x8b949d);
  const material = grid.material as { opacity: number; transparent: boolean; depthWrite: boolean };
  material.opacity = 0.22;
  material.transparent = true;
  material.depthWrite = false;
  grid.position.y = 0.012;
  grid.name = 'grid';
  scene.add(grid);

  const major = new GridHelper(GROUND_SIZE, 13, 0xd3dee8, 0xd3dee8);
  const majorMaterial = major.material as { opacity: number; transparent: boolean; depthWrite: boolean };
  majorMaterial.opacity = 0.3;
  majorMaterial.transparent = true;
  majorMaterial.depthWrite = false;
  major.position.y = 0.016;
  scene.add(major);

  return grid;
}
