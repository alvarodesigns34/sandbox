import { Vector3 } from 'three';
import { Random } from '@/core/Random.ts';
import { Simulation, type Entity } from '@/sim/Simulation.ts';
import { DamageSystem } from '@/sim/systems/DamageSystem.ts';
import { DebrisSystem } from '@/sim/systems/DebrisSystem.ts';
import { ForceFieldSystem } from '@/sim/systems/ForceFieldSystem.ts';
import { AirSystem } from '@/sim/systems/AirSystem.ts';
import { FractureSystem } from '@/sim/systems/FractureSystem.ts';
import { StructureSystem } from '@/sim/systems/StructureSystem.ts';
import { VehicleSystem, type Vehicle } from '@/sim/systems/VehicleSystem.ts';
import { createGround } from '@/content/world.ts';
import { prefabs } from '@/content/Prefab.ts';
import { materials } from '@/sim/materials/MaterialRegistry.ts';
import { phenomena } from '@/phenomena/Phenomenon.ts';

/**
 * The simulation without a screen.
 *
 * The physics layer deliberately has no dependency on rendering or the DOM,
 * and this is what that buys: the entire world — prefabs, bonds, fracture,
 * phenomena, vehicles — can be built and stepped in a test runner, at whatever
 * speed the machine allows, with exact and repeatable results. Every claim
 * about behaviour in this project is checked here rather than by looking at it.
 */
export class Headless {
  readonly structure: StructureSystem;
  readonly fields: ForceFieldSystem;
  readonly air: AirSystem;
  readonly damage: DamageSystem;
  readonly fracture: FractureSystem;
  readonly debris: DebrisSystem;
  readonly vehicles: VehicleSystem;
  readonly rng = new Random(12345);

  private constructor(readonly sim: Simulation) {
    this.structure = new StructureSystem(sim);
    this.fields = new ForceFieldSystem(sim);
    this.air = new AirSystem(sim);
    this.damage = new DamageSystem(sim);
    this.fracture = new FractureSystem(sim);
    this.debris = new DebrisSystem(sim);
    this.vehicles = new VehicleSystem(sim);
    createGround(sim);
  }

  static async create(): Promise<Headless> {
    return new Headless(await Simulation.create());
  }

  place(prefabId: string, at: Vector3, materialId = 'concrete', scale = 1, yaw = 0): Entity[] {
    const def = prefabs.get(prefabId);
    const parts = def.build({
      sim: this.sim,
      structure: this.structure,
      origin: at,
      yaw,
      material: materials.get(materialId),
      scale,
      rng: this.rng,
    });
    for (const part of parts) {
      const vehicle = part.data.get('vehicle') as Vehicle | undefined;
      if (vehicle) this.vehicles.register(vehicle);
    }
    return parts;
  }

  trigger(id: string, at: Vector3, params: Record<string, number> = {}): void {
    const def = phenomena.get(id);
    const merged: Record<string, number> = {};
    for (const spec of def.params) merged[spec.key] = params[spec.key] ?? spec.value;
    def.trigger({
      sim: this.sim,
      fields: this.fields,
      structure: this.structure,
      damage: this.damage,
      rng: this.rng,
      point: at.clone(),
      normal: new Vector3(0, 1, 0),
      direction: new Vector3(1, 0, 0),
      params: merged,
    });
  }

  /** Advances a number of seconds of simulated time. */
  run(seconds: number): void {
    const steps = Math.round(seconds / this.sim.clock.fixedDelta);
    for (let i = 0; i < steps; i++) this.sim.stepOnce();
  }

  /** Average height of the dynamic bodies, a cheap proxy for "is it standing". */
  averageHeight(filter: (entity: Entity) => boolean = () => true): number {
    let sum = 0;
    let count = 0;
    for (const entity of this.sim.entities.values()) {
      if (entity.isStatic || !filter(entity)) continue;
      sum += entity.body.translation().y;
      count++;
    }
    return count === 0 ? 0 : sum / count;
  }

  positionsOf(entities: readonly Entity[]): Vector3[] {
    return entities
      .filter((entity) => this.sim.entities.has(entity.id))
      .map((entity) => {
        const t = entity.body.translation();
        return new Vector3(t.x, t.y, t.z);
      });
  }
}
