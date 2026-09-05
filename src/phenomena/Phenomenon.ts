import type { Vector3 } from 'three';
import type { Random } from '@/core/Random.ts';
import { Registry } from '@/core/Registry.ts';
import type { Simulation } from '@/sim/Simulation.ts';
import type { DamageSystem } from '@/sim/systems/DamageSystem.ts';
import type { ForceFieldSystem } from '@/sim/systems/ForceFieldSystem.ts';
import type { StructureSystem } from '@/sim/systems/StructureSystem.ts';

/** A tunable number a phenomenon exposes to the interface. */
export interface ParamSpec {
  readonly key: string;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly unit?: string;
}

export interface PhenomenonContext {
  sim: Simulation;
  fields: ForceFieldSystem;
  structure: StructureSystem;
  damage: DamageSystem;
  rng: Random;
  /** Where the user aimed. For global phenomena, the camera focus. */
  point: Vector3;
  /** Surface normal at the aim point, if any. */
  normal: Vector3;
  /** Direction the camera was looking. */
  direction: Vector3;
  params: Readonly<Record<string, number>>;
}

/**
 * Something you can do to the world.
 *
 * Phenomena are the verbs of the sandbox, and the reason it can keep growing:
 * each one is a self-contained file that reads the world and pushes on it
 * through the same public surface any other system uses. There is no
 * phenomenon-specific code anywhere in the engine, and no list to update
 * beyond the registry call at the bottom of each file.
 */
export interface PhenomenonDef {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** `point` phenomena are aimed with the cursor; `global` act on everything. */
  readonly aim: 'point' | 'global';
  readonly params: readonly ParamSpec[];
  /** Inline SVG path data for the palette icon. */
  readonly icon: string;
  trigger(ctx: PhenomenonContext): void;
}

export const phenomena = new Registry<PhenomenonDef>('phenomenon');

export function definePhenomenon(def: PhenomenonDef): PhenomenonDef {
  return phenomena.add(def);
}

/** Convenience for reading a parameter with its declared default as fallback. */
export function param(ctx: PhenomenonContext, def: PhenomenonDef, key: string): number {
  const value = ctx.params[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return def.params.find((p) => p.key === key)?.value ?? 0;
}
