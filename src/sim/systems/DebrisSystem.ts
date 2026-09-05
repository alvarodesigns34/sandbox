import type { Entity, Simulation } from '@/sim/Simulation.ts';

/**
 * Keeps the world from drowning in its own rubble.
 *
 * Destruction is only fun if it stays responsive, and every fragment is a body
 * the solver has to consider forever. Two rules do almost all the work: things
 * that fall out of the world are gone, and when debris exceeds the budget the
 * oldest, smallest, already-asleep pieces are retired first — so the rubble
 * you are currently looking at survives and the rubble from ten collapses ago
 * quietly leaves.
 */
export class DebrisSystem {
  /** Anything below this height has left the world. */
  killPlane = -60;
  private readonly scratch: Entity[] = [];

  constructor(private readonly sim: Simulation) {
    sim.postStep.push(() => this.update());
  }

  private update(): void {
    const { sim } = this;
    const budget = sim.settings.debrisBudget;
    const debris = this.scratch;
    debris.length = 0;

    // A single pass does both jobs. The kill plane has to run every step —
    // a body falling out of the world would otherwise keep being simulated —
    // and counting debris while we are already iterating costs nothing.
    for (const entity of sim.entities.values()) {
      if (entity.isStatic) continue;
      if (entity.body.translation().y < this.killPlane) {
        sim.remove(entity.id);
        continue;
      }
      if (entity.debris) debris.push(entity);
    }

    if (debris.length <= budget) return;

    // Retire order: asleep before awake, then oldest, then smallest. Sorting
    // by "least likely to be watched" rather than purely by age keeps a fresh
    // collapse intact even when the world is already full of old rubble.
    debris.sort((a, b) => {
      const sleepA = a.body.isSleeping() ? 0 : 1;
      const sleepB = b.body.isSleeping() ? 0 : 1;
      if (sleepA !== sleepB) return sleepA - sleepB;
      if (a.bornAt !== b.bornAt) return a.bornAt - b.bornAt;
      return a.mass - b.mass;
    });

    const excess = debris.length - budget;
    for (let i = 0; i < excess; i++) sim.remove(debris[i]!.id);
  }
}
