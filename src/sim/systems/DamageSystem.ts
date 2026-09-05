import { Vector3 } from 'three';
import type { DamageInfo, Entity, Simulation } from '@/sim/Simulation.ts';

/**
 * Turns impacts into damage.
 *
 * The rule is deliberately simple and entirely material-driven: a contact
 * force below what the material tolerates does nothing at all; above it, the
 * overload is divided by the material's ability to absorb it and subtracted
 * from the object's integrity. Nothing here knows what a house or a car is.
 *
 * The one nuance is the distinction between an impact and a load. The same
 * 200 kN means very different things when it arrives at 12 m/s (something hit
 * this) and at 0 m/s (something heavy is resting on this). Both damage, but
 * sustained load damages far more slowly, which is what lets a tall tower
 * groan and crack under its own weight instead of detonating on contact.
 */
export class DamageSystem {
  /** Relative speed above which a contact counts as an impact rather than load. */
  impactSpeed = 1.2;
  /**
   * Damage per second of sustained overload, as a fraction of the overload.
   *
   * Expressed per *second*, not per contact event: the engine reports an
   * overloaded resting contact on every single step, so a per-event figure is
   * silently multiplied by sixty and a wall that should groan for half a
   * minute disintegrates in half a second.
   */
  creepRate = 0.35;
  /**
   * Ceiling on the damage a single contact may do.
   *
   * Solvers occasionally report an absurd force for one step — a body wedged
   * into a corner, a stack resolving all at once. Without a ceiling, one such
   * spike deletes whatever it touched and the scene loses a wall for reasons
   * nobody watching could account for. Capped, a genuinely lethal impact still
   * destroys within a few steps.
   */
  maxDamagePerContact = 0.5;

  private readonly failed: DamageInfo[] = [];
  private readonly seen = new Set<number>();

  constructor(private readonly sim: Simulation) {
    sim.events.on('impact', (impact) => {
      if (impact.a) this.apply(impact.a, impact.force, impact.point, impact.speed);
      if (impact.b) this.apply(impact.b, impact.force, impact.point, impact.speed);
    });
    // Failures are reported after the step, never from inside the engine's own
    // event drain: whoever handles them will be creating and destroying bodies.
    sim.events.on('world:cleared', () => {
      this.failed.length = 0;
      this.seen.clear();
    });
    sim.postStep.push(() => this.flush());
  }

  /**
   * Damages an entity directly, bypassing the contact model.
   *
   * Phenomena use this: a blast wave damages what it reaches without any
   * collider ever touching it. Failure is still routed through the same queue,
   * so an object destroyed by an explosion breaks exactly like one destroyed
   * by a hammer.
   */
  inflict(entity: Entity, amount: number, point: Vector3, force = 0): void {
    if (!entity.material.breakable || entity.integrity <= 0 || amount <= 0) return;
    entity.integrity = Math.max(0, entity.integrity - amount);

    const centre = entity.body.translation();
    const direction = new Vector3(point.x - centre.x, point.y - centre.y, point.z - centre.z);
    if (direction.lengthSq() < 1e-8) direction.set(0, 1, 0);
    direction.normalize();

    const info: DamageInfo = { entity, amount, point: point.clone(), direction, force };
    this.sim.events.emit('entity:damaged', info);

    if (entity.integrity <= 0 && !this.seen.has(entity.id)) {
      this.seen.add(entity.id);
      this.failed.push(info);
    }
  }

  private apply(entity: Entity, force: number, point: Vector3, speed: number): void {
    const material = entity.material;
    if (!material.breakable || entity.integrity <= 0) return;
    if (this.sim.settings.destructionScale <= 0) return;

    const impulsive = speed >= this.impactSpeed;
    const threshold = this.sim.failureThreshold(material, entity.mass, !impulsive);
    if (force <= threshold) return;

    const overload = force / threshold - 1;
    const amount = Math.min(
      this.maxDamagePerContact,
      (overload / material.absorption) *
        (impulsive ? 1 : this.creepRate * this.sim.clock.fixedDelta),
    );
    if (amount <= 1e-4) return;

    entity.integrity = Math.max(0, entity.integrity - amount);

    const centre = entity.body.translation();
    const direction = new Vector3(
      point.x - centre.x,
      point.y - centre.y,
      point.z - centre.z,
    );
    if (direction.lengthSq() < 1e-8) direction.set(0, 1, 0);
    direction.normalize();

    const info: DamageInfo = { entity, amount, point: point.clone(), direction, force };
    this.sim.events.emit('entity:damaged', info);

    if (entity.integrity <= 0 && !this.seen.has(entity.id)) {
      this.seen.add(entity.id);
      this.failed.push(info);
    }
  }

  private flush(): void {
    if (this.failed.length === 0) return;
    const batch = this.failed.splice(0, this.failed.length);
    this.seen.clear();
    for (const info of batch) {
      if (!this.sim.isLive(info.entity)) continue;
      this.sim.events.emit('entity:failed', info);
    }
  }
}
