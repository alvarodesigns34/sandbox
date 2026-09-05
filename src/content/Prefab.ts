import { Euler, Quaternion, Vector3 } from 'three';
import { Random } from '@/core/Random.ts';
import { Registry } from '@/core/Registry.ts';
import type { Entity, Simulation } from '@/sim/Simulation.ts';
import type { StructureSystem } from '@/sim/systems/StructureSystem.ts';
import type { ShapeSpec } from '@/sim/shapes.ts';
import type { MaterialDef } from '@/sim/materials/MaterialRegistry.ts';

/**
 * Places parts in a local frame and welds them together.
 *
 * Prefabs are written in their own coordinates — "a beam at (0, 3, 2)" — and
 * the builder handles the rotation and translation into the world, plus the
 * structural bonding. That keeps a prefab file to a readable description of a
 * shape rather than a wall of matrix maths, which is the difference between
 * adding a new building in ten minutes and not adding one.
 */
export class Builder {
  readonly parts: Entity[] = [];
  private readonly yawQuat: Quaternion;

  constructor(
    readonly sim: Simulation,
    readonly structure: StructureSystem,
    readonly origin: Vector3,
    readonly yaw = 0,
    readonly rng = new Random(1),
  ) {
    this.yawQuat = new Quaternion().setFromEuler(new Euler(0, yaw, 0));
  }

  /** Places a part at a position given in the prefab's own frame. */
  add(
    shape: ShapeSpec,
    material: MaterialDef | string,
    local: Vector3,
    rotation?: Euler,
    options: { isStatic?: boolean; name?: string; hollow?: number } = {},
  ): Entity {
    const position = local.clone().applyQuaternion(this.yawQuat).add(this.origin);
    const quat = new Quaternion().setFromEuler(rotation ?? ZERO_EULER);
    quat.premultiply(this.yawQuat);

    const entity = this.sim.spawn({
      shape,
      material,
      position,
      rotation: quat,
      isStatic: options.isStatic ?? false,
      name: options.name,
      hollow: options.hollow,
      tags: ['built'],
    });
    this.parts.push(entity);
    return entity;
  }

  /** Welds every pair of parts that touch. Call once, at the end. */
  weld(tolerance = 0.08): number {
    return this.structure.autoBond(this.parts, tolerance);
  }

  /**
   * Welds two specific parts, whether or not their boxes touch.
   *
   * Automatic welding is right for masonry, where adjacency really does mean
   * connection. It is wrong for carpentry: rafters have to clear the ridge
   * they hang from or they fight it, and a millimetre of designed clearance
   * should not decide whether a roof is attached to the house.
   */
  join(a: Entity, b: Entity, worldPoint?: Vector3): void {
    this.structure.bond(a, b, worldPoint);
  }
}

export interface PrefabContext {
  sim: Simulation;
  structure: StructureSystem;
  origin: Vector3;
  yaw: number;
  /** The material currently selected in the palette, for prefabs that honour it. */
  material: MaterialDef;
  scale: number;
  rng: Random;
}

export interface PrefabDef {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly category: 'estructura' | 'edificio' | 'terreno' | 'vehículo' | 'experimento';
  /** Approximate size in metres, used for the placement preview. */
  readonly footprint: { x: number; y: number; z: number };
  readonly icon: string;
  /** Whether the palette material replaces the prefab's own choice. */
  readonly honoursMaterial: boolean;
  build(ctx: PrefabContext): Entity[];
}

export const prefabs = new Registry<PrefabDef>('prefab');

export function definePrefab(def: PrefabDef): PrefabDef {
  return prefabs.add(def);
}

const ZERO_EULER = new Euler();
