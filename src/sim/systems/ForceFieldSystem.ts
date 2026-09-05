import { Vector3 } from 'three';
import type { Entity, Simulation } from '@/sim/Simulation.ts';

export interface FieldContext {
  sim: Simulation;
  dt: number;
  /** Seconds this field has been alive. */
  age: number;
}

/**
 * A continuous influence on the world.
 *
 * Everything that pushes on things over time — wind, a gravity well, a
 * tornado, a current — is one of these. They are plain objects with an
 * `apply`, which means a new natural phenomenon is a new file and a
 * `fields.add(...)` call, with nothing else in the engine to modify.
 */
export interface ForceField {
  readonly id: number;
  readonly kind: string;
  label: string;
  /** Seconds remaining. `Infinity` for a permanent field. */
  ttl: number;
  /** World position, for fields that have one. Used for culling and for gizmos. */
  origin?: Vector3;
  /** Radius of influence; `Infinity` for global fields. */
  radius: number;
  apply(entity: Entity, ctx: FieldContext): void;
}

export type FieldSpec = Omit<ForceField, 'id'> & { id?: number };

/**
 * Applies every active field to every affected body, once per physics step.
 *
 * Fields act through forces rather than by writing velocities directly. That
 * distinction matters: a force respects mass, so wind moves a plank and barely
 * troubles a steel beam, and the result composes correctly with gravity,
 * contacts and everything else the solver is doing.
 */
export class ForceFieldSystem {
  private readonly fields = new Map<number, ForceField>();
  private readonly ages = new Map<number, number>();
  private nextId = 1;

  constructor(private readonly sim: Simulation) {
    sim.preStep.push((dt) => this.update(dt));
  }

  add(spec: FieldSpec): ForceField {
    const field: ForceField = { ...spec, id: this.nextId++ } as ForceField;
    this.fields.set(field.id, field);
    this.ages.set(field.id, 0);
    return field;
  }

  remove(id: number): void {
    this.fields.delete(id);
    this.ages.delete(id);
  }

  removeKind(kind: string): void {
    for (const [id, field] of this.fields) {
      if (field.kind === kind) this.remove(id);
    }
  }

  clear(): void {
    this.fields.clear();
    this.ages.clear();
  }

  list(): ForceField[] {
    return [...this.fields.values()];
  }

  private readonly ctx: FieldContext = { sim: null as never, dt: 0, age: 0 };

  private update(dt: number): void {
    if (this.fields.size === 0) return;
    this.ctx.sim = this.sim;
    this.ctx.dt = dt;

    for (const [id, field] of this.fields) {
      const age = (this.ages.get(id) ?? 0) + dt;
      this.ages.set(id, age);
      if (field.ttl !== Infinity) {
        field.ttl -= dt;
        if (field.ttl <= 0) {
          this.remove(id);
          continue;
        }
      }
      this.ctx.age = age;

      if (field.origin && field.radius !== Infinity) {
        for (const entity of this.sim.entities.values()) {
          if (entity.isStatic) continue;
          const t = entity.body.translation();
          const dx = t.x - field.origin.x;
          const dy = t.y - field.origin.y;
          const dz = t.z - field.origin.z;
          if (dx * dx + dy * dy + dz * dz > field.radius * field.radius) continue;
          field.apply(entity, this.ctx);
        }
      } else {
        for (const entity of this.sim.entities.values()) {
          if (entity.isStatic) continue;
          field.apply(entity, this.ctx);
        }
      }
    }
  }
}

// ---- Shared helpers used by the phenomena ---------------------------------

const scratch = new Vector3();
const scratchB = new Vector3();

/**
 * Aerodynamic drag against a moving air mass.
 *
 * `F = ½ ρ Cd A |v_rel| v_rel`. Using the real form rather than a constant
 * push is what produces the behaviour people expect for free: light objects
 * are carried, heavy ones resist, and everything reaches a terminal speed
 * instead of accelerating forever.
 */
export function applyDrag(entity: Entity, airVelocity: Vector3, dragCoefficient = 1.05): void {
  const v = entity.body.linvel();
  scratch.set(airVelocity.x - v.x, airVelocity.y - v.y, airVelocity.z - v.z);
  const speed = scratch.length();
  if (speed < 0.01) return;

  // Mean projected area rather than the bounding disc, so a plank and a cube
  // of the same overall size catch the wind differently — which is the whole
  // reason wind is interesting.
  const magnitude = 0.5 * AIR_DENSITY * dragCoefficient * entity.crossSection * speed;
  scratchB.copy(scratch).multiplyScalar(magnitude);
  entity.body.addForce(scratchB, true);
}

export const AIR_DENSITY = 1.225;

/** Impulse applied at a world point, so off-centre hits also spin the body. */
export function applyImpulseAt(entity: Entity, impulse: Vector3, point: Vector3): void {
  entity.body.applyImpulseAtPoint(impulse, point, true);
}
