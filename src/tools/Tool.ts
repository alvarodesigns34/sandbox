import type { Vector3 } from 'three';
import { Registry } from '@/core/Registry.ts';
import type { SandboxContext } from '@/app/Context.ts';
import type { Entity } from '@/sim/Simulation.ts';

export interface PointerInfo {
  /** Normalised device coordinates, -1..1. */
  ndcX: number;
  ndcY: number;
  /** Ray from the camera through the cursor. */
  origin: Vector3;
  direction: Vector3;
  /** First body the ray meets, if any. */
  entity: Entity | null;
  /** World point of that hit, or a point on the ground plane if nothing was hit. */
  point: Vector3;
  normal: Vector3;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  button: number;
}

/**
 * A mode the left mouse button is in.
 *
 * Tools are where "freedom to experiment" actually lives: each one is a small
 * object with pointer callbacks and no privileged access to anything. Adding a
 * way to interact with the world — a rope gun, a paint sprayer, a measuring
 * tape, a slice plane — means writing one of these, and nothing else changes.
 */
export interface ToolDef {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  /** Inline SVG path data for the toolbar. */
  readonly icon: string;
  /** Single-key shortcut. */
  readonly shortcut: string;
  /** Panel shown while this tool is active, if any. */
  readonly panel?: 'material' | 'prefab' | 'phenomenon' | 'shape';

  onActivate?(ctx: SandboxContext): void;
  onDeactivate?(ctx: SandboxContext): void;
  onPointerDown?(ctx: SandboxContext, pointer: PointerInfo): void;
  onPointerMove?(ctx: SandboxContext, pointer: PointerInfo): void;
  onPointerUp?(ctx: SandboxContext, pointer: PointerInfo): void;
  onWheel?(ctx: SandboxContext, delta: number, pointer: PointerInfo): boolean;
  /** Called every frame while active, for previews and held-button behaviour. */
  onFrame?(ctx: SandboxContext, dt: number, pointer: PointerInfo | null): void;
}

export const tools = new Registry<ToolDef>('tool');

export function defineTool(def: ToolDef): ToolDef {
  return tools.add(def);
}
