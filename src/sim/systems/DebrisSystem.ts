import type { Entity, EntityId, Simulation } from '@/sim/Simulation.ts';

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
  /** Speeds below these count as "stopped", for sleeping purposes. */
  stillSpeed = 0.15;
  stillSpin = 0.6;
  /** How long a fragment must stay stopped before it is put to sleep. */
  stillSteps = 36;
  private readonly scratch: Entity[] = [];
  /** Consecutive steps each fragment has spent effectively motionless. */
  private readonly still = new Map<EntityId, number>();

  constructor(private readonly sim: Simulation) {
    sim.postStep.push(() => this.update());
    sim.events.on('entity:removed', (entity) => this.still.delete(entity.id));
    sim.events.on('world:cleared', () => this.still.clear());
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
      if (!entity.debris) continue;
      debris.push(entity);
      this.settle(entity);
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

  /**
   * Puts a fragment to sleep once it has genuinely stopped.
   *
   * Left alone, a heap of small rigid fragments never quite settles: resting
   * contacts keep resolving against each other and velocities hover just above
   * whatever threshold the engine uses, so every collapse permanently taxes
   * the rest of the session — after three of them the sandbox is unusable.
   * Sleeping them explicitly ends that, and costs nothing: the engine wakes a
   * sleeping body the moment anything touches it, so the rubble is still
   * there to be kicked, blown up or built on.
   */
  private settle(entity: Entity): void {
    const body = entity.body;
    if (body.isSleeping()) return;

    const v = body.linvel();
    const w = body.angvel();
    const moving =
      Math.hypot(v.x, v.y, v.z) > this.stillSpeed ||
      Math.hypot(w.x, w.y, w.z) > this.stillSpin;

    if (moving) {
      if (this.still.size > 0) this.still.delete(entity.id);
      return;
    }

    const count = (this.still.get(entity.id) ?? 0) + 1;
    if (count < this.stillSteps) {
      this.still.set(entity.id, count);
      return;
    }
    this.still.delete(entity.id);
    body.sleep();
  }
}
