import { Quaternion, Vector3 } from 'three';
import { Random } from '@/core/Random.ts';
import { fractureShape } from '@/fracture/fracture.ts';
import type { DamageInfo, Simulation } from '@/sim/Simulation.ts';
import { shapeVolume } from '@/sim/shapes.ts';

/**
 * Replaces a failed body with the pieces it broke into.
 *
 * Everything about *how* it breaks comes from the material and from where it
 * was hit; this system only handles the bookkeeping that a physics engine will
 * not do for you: converting the impact point into the body's local frame,
 * inheriting the parent's linear and angular velocity so fragments continue
 * along the trajectory the whole object had, and adding the outward kick that
 * separates them.
 *
 * Fracture is budgeted rather than immediate. A collapsing building can fail a
 * hundred bodies in the same step, and doing all of that work in one frame is
 * a visible stall; spreading it over a few steps is imperceptible.
 */
export class FractureSystem {
  /** How many generations of breaking a lineage is allowed. */
  maxGeneration = 2;
  /** Bodies smaller than this (m³) crumble away instead of subdividing. */
  minFractureVolume = 0.0015;
  /** Fractures processed per simulation step. */
  budgetPerStep = 3;

  private readonly queue: DamageInfo[] = [];
  private readonly rng = new Random(0x5eed);

  constructor(private readonly sim: Simulation) {
    sim.events.on('entity:failed', (info) => this.queue.push(info));
    sim.events.on('world:cleared', () => {
      this.queue.length = 0;
    });
    sim.postStep.push(() => this.process());
  }

  private process(): void {
    let budget = this.budgetPerStep;
    while (budget > 0 && this.queue.length > 0) {
      const info = this.queue.shift()!;
      if (!this.sim.isLive(info.entity)) continue;
      this.break(info);
      budget--;
    }
  }

  private break(info: DamageInfo): void {
    const { sim } = this;
    const entity = info.entity;
    const material = entity.material;
    const volume = shapeVolume(entity.shape);

    const exhausted = entity.generation >= this.maxGeneration || volume < this.minFractureVolume;
    if (!material.breakable) {
      entity.integrity = 0.001;
      return;
    }
    if (exhausted) {
      // The lineage has run out of detail. Small pieces disappear; large ones
      // survive as permanently damaged rubble rather than vanishing mid-scene.
      if (entity.debris || volume < this.minFractureVolume) sim.remove(entity.id);
      else entity.integrity = 0.001;
      return;
    }

    const translation = entity.body.translation();
    const rotation = entity.body.rotation();
    const position = new Vector3(translation.x, translation.y, translation.z);
    const quat = new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
    const invQuat = quat.clone().invert();

    const localImpact = info.point.clone().sub(position).applyQuaternion(invQuat);

    const generation = entity.generation + 1;
    const pieces = Math.max(
      3,
      Math.round(material.shatterPieces / (1 + entity.generation * 1.1)),
    );

    const fragments = fractureShape({
      shape: entity.shape,
      impact: localImpact,
      pieces,
      focus: material.shatterFocus,
      rng: this.rng,
    });

    if (fragments.length < 2) {
      sim.remove(entity.id);
      return;
    }

    const linvel = entity.isStatic ? ZERO : entity.body.linvel();
    const angvel = entity.isStatic ? ZERO : entity.body.angvel();
    const parentVel = new Vector3(linvel.x, linvel.y, linvel.z);
    const parentSpin = new Vector3(angvel.x, angvel.y, angvel.z);

    // The kick that separates the pieces, scaled by how badly the object was
    // overloaded: a light crack barely opens, a heavy blow throws debris.
    const overload = info.force / Math.max(sim.failureThreshold(material, entity.mass), 1) - 1;
    const burst = Math.min(6, 0.4 + overload * 0.9);

    const worldImpact = info.point;
    const offsetWorld = new Vector3();
    const spawnPos = new Vector3();
    const velocity = new Vector3();
    const away = new Vector3();

    sim.remove(entity.id);

    for (const fragment of fragments) {
      offsetWorld.copy(fragment.offset).applyQuaternion(quat);
      spawnPos.copy(position).add(offsetWorld);

      // v = v_parent + omega x r, so pieces of a spinning object keep spinning.
      velocity.copy(parentSpin).cross(offsetWorld).add(parentVel);

      away.copy(spawnPos).sub(worldImpact);
      const distance = away.length();
      if (distance < 1e-4) away.set(0, 1, 0);
      else away.divideScalar(distance);
      // Nearer pieces are thrown harder — that gradient is what makes a break
      // look like it came from somewhere.
      velocity.addScaledVector(away, burst / (1 + distance * 1.6));

      sim.spawn({
        shape: fragment.shape,
        material,
        position: spawnPos,
        rotation: quat,
        name: `${entity.name} · fragmento`,
        linvel: velocity,
        angvel: new Vector3(
          this.rng.gaussian() * burst * 0.5,
          this.rng.gaussian() * burst * 0.5,
          this.rng.gaussian() * burst * 0.5,
        ),
        debris: true,
        generation,
        tags: ['debris'],
      });
    }
  }
}

const ZERO = { x: 0, y: 0, z: 0 };
