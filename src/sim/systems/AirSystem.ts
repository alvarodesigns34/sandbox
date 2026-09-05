import { Vector3 } from 'three';
import type { Simulation } from '@/sim/Simulation.ts';
import { applyDrag } from './ForceFieldSystem.ts';

/**
 * The atmosphere.
 *
 * Without it, a fragment thrown by an explosion keeps the speed the blast gave
 * it until it hits something. Small pieces receive the most: a blast delivers
 * impulse per unit of exposed area, area grows as the square of size and mass
 * as the cube, so the smaller the fragment the faster it goes — a few hundred
 * metres per second is routine. Nothing then slows them, and a demolition ends
 * with half its rubble somewhere above the map, still being simulated,
 * permanently taxing the session.
 *
 * Real debris behaves nothing like that, and the reason is drag. Modelling it
 * properly — quadratic in speed, proportional to exposed area — fixes the
 * problem at its source rather than by capping numbers, and it comes with a
 * dividend: paper and planks now flutter, steel does not, and wind becomes
 * something the world responds to instead of a force applied to everything
 * equally.
 *
 * The cost is kept where it matters. In still air only genuinely fast bodies
 * are considered, because below a few metres per second drag is a rounding
 * error next to damping and contact; once the wind is blowing, everything is.
 */
export class AirSystem {
  /**
   * Relative airspeed below which drag is not worth computing, in m/s.
   *
   * Set where drag stops being a rounding error. Below roughly twenty metres a
   * second, air resistance on a dense object is a small correction that the
   * bodies' linear damping already approximates, and charging every body for
   * it on every step buys nothing — while a coefficient tuned for tumbling
   * rubble would quietly tax anything else moving at ordinary speed, a car
   * most of all. Above it, drag is the dominant thing slowing a projectile or
   * a fragment down, and leaving it out is what puts debris into orbit.
   */
  minRelativeSpeed = 20;

  private readonly air = new Vector3();

  constructor(private readonly sim: Simulation) {
    sim.preStep.push(() => this.update());
  }

  private update(): void {
    const { windDirection, windSpeed } = this.sim.settings;
    this.air.copy(windDirection).multiplyScalar(windSpeed);

    // With wind blowing, everything is in play — that is the whole point of
    // wind. In still air, only what is moving fast enough to notice.
    const threshold = windSpeed > 0.4 ? 0.15 : this.minRelativeSpeed;
    const t2 = threshold * threshold;

    for (const entity of this.sim.entities.values()) {
      if (entity.isStatic) continue;
      const body = entity.body;
      if (body.isSleeping()) continue;

      const v = body.linvel();
      const dx = this.air.x - v.x;
      const dy = this.air.y - v.y;
      const dz = this.air.z - v.z;
      if (dx * dx + dy * dy + dz * dz < t2) continue;

      applyDrag(entity, this.air);
    }
  }
}
