import type { Vector3 } from 'three';
import type { Random } from '@/core/Random.ts';
import { EventBus } from '@/core/EventBus.ts';
import type { Simulation, EntityId } from '@/sim/Simulation.ts';
import type { DamageSystem } from '@/sim/systems/DamageSystem.ts';
import type { DebrisSystem } from '@/sim/systems/DebrisSystem.ts';
import type { ForceFieldSystem } from '@/sim/systems/ForceFieldSystem.ts';
import type { AirSystem } from '@/sim/systems/AirSystem.ts';
import type { FractureSystem } from '@/sim/systems/FractureSystem.ts';
import type { StructureSystem } from '@/sim/systems/StructureSystem.ts';
import type { VehicleSystem } from '@/sim/systems/VehicleSystem.ts';
import type { Viewport } from '@/render/Viewport.ts';
import type { SceneView } from '@/render/SceneView.ts';

/**
 * What the user currently has selected and configured.
 *
 * Kept as one plain object with a change event rather than spread across the
 * interface, so any panel can read the whole editor state and every panel
 * updates from the same source.
 */
export interface EditorState {
  toolId: string;
  materialId: string;
  prefabId: string;
  phenomenonId: string;
  shapeId: string;
  /** Per-phenomenon parameter overrides, keyed `phenomenonId.paramKey`. */
  params: Record<string, number>;
  /** Yaw applied to whatever is being placed, in radians. */
  placementYaw: number;
  /** Uniform scale applied to prefabs. */
  placementScale: number;
  /** Grid snapping increment in metres; 0 disables it. */
  snap: number;
  selected: EntityId | null;
  hovered: EntityId | null;
  spawnStatic: boolean;
}

export type UiEvents = {
  'state:changed': EditorState;
  'notice': { text: string; tone?: 'info' | 'warn' };
  'camera:shake': number;
};

export interface SandboxContext {
  readonly sim: Simulation;
  readonly structure: StructureSystem;
  readonly fields: ForceFieldSystem;
  readonly air: AirSystem;
  readonly damage: DamageSystem;
  readonly fracture: FractureSystem;
  readonly debris: DebrisSystem;
  readonly vehicles: VehicleSystem;
  readonly viewport: Viewport;
  readonly view: SceneView;
  readonly rng: Random;
  readonly state: EditorState;
  readonly ui: EventBus<UiEvents>;

  /** Marks the state dirty so the interface refreshes. */
  touch(): void;
  notify(text: string, tone?: 'info' | 'warn'): void;
  /** Places a prefab, honouring the current material, scale and rotation. */
  placePrefab(prefabId: string, at: Vector3): void;
  /** Triggers a phenomenon at a world point. */
  triggerPhenomenon(id: string, at: Vector3, normal: Vector3, direction: Vector3): void;
  select(id: EntityId | null): void;
}
