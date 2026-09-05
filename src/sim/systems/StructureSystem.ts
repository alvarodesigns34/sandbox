import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { Entity, EntityId, Simulation } from '@/sim/Simulation.ts';
import { shapeHalfExtents } from '@/sim/shapes.ts';
import { contactPointBetween, obbOverlap, type Obb } from '@/core/math/obb.ts';

export interface Bond {
  readonly id: number;
  a: EntityId;
  b: EntityId;
  joint: RAPIER.ImpulseJoint;
  /** Contact force, in newtons, that tears this bond apart. */
  strength: number;
  /** The weld point, in each body's own frame. They coincide in world space
   *  while the joint holds, and separate as the solver loses the fight. */
  anchorA: Vector3;
  anchorB: Vector3;
  /** How far the two anchors may drift apart before the bond gives way, in metres. */
  breakStrain: number;
}

const GRAVITY = 9.81;

/**
 * Holds built structures together, and lets them come apart.
 *
 * A stack of loose blocks is not a building: push it and it slides, hit it and
 * it scatters. What makes a wall behave like a wall is that its parts are
 * bonded, carry each other's load, and fail at a finite strength. That is what
 * this system adds — and it is where collapse comes from. Nothing simulates
 * "a house falling down"; bonds break where the load exceeded them, whatever
 * they were holding up loses its support, and the rest follows from gravity.
 *
 * Bonds fail two ways, because structures fail two ways:
 *  - **Shock**: a hard enough impact anywhere on a bonded part snaps its
 *    weakest bonds immediately. This is the sledgehammer, the car, the blast.
 *  - **Strain**: the solver cannot hold a joint whose load exceeds it, so the
 *    two anchors drift apart. Watching that drift catches slow failure — the
 *    tower that is simply too tall — which no impact would ever report.
 */
export class StructureSystem {
  /** Global multiplier on how strong every bond is. */
  strengthScale = 1;
  /** Simulation steps between strain checks. Strain changes slowly. */
  strainInterval = 4;
  /** Share of an object's damage that travels to each of its neighbours. */
  damageTransfer = 0.22;

  private readonly bonds = new Map<number, Bond>();
  private readonly adjacency = new Map<EntityId, Set<number>>();
  private nextId = 1;
  private stepCounter = 0;

  constructor(private readonly sim: Simulation) {
    sim.events.on('entity:removed', (entity) => this.dropBondsOf(entity.id));
    sim.events.on('impact', ({ a, b, force, speed }) => {
      if (a) this.shock(a, force, speed);
      if (b) this.shock(b, force, speed);
    });
    sim.events.on('entity:damaged', ({ entity, amount }) => this.spreadDamage(entity, amount));
    sim.postStep.push(() => this.checkStrain());
  }

  get count(): number {
    return this.bonds.size;
  }

  /**
   * Bonds two bodies at the point where they meet.
   *
   * Strength is derived from the weaker of the two materials and the smaller
   * of the two masses, so a steel beam pinned to a plaster wall is only as
   * strong as the plaster — which is the behaviour anyone would expect and
   * which no amount of tuning per-prefab would reproduce as reliably.
   */
  bond(a: Entity, b: Entity, worldPoint?: Vector3): Bond | null {
    if (a.id === b.id) return null;
    if (a.isStatic && b.isStatic) return null;

    const pa = a.body.translation();
    const pb = b.body.translation();
    const posA = new Vector3(pa.x, pa.y, pa.z);
    const posB = new Vector3(pb.x, pb.y, pb.z);
    const point = worldPoint ?? posA.clone().add(posB).multiplyScalar(0.5);

    const ra = a.body.rotation();
    const rb = b.body.rotation();
    const qa = new Quaternion(ra.x, ra.y, ra.z, ra.w);
    const qb = new Quaternion(rb.x, rb.y, rb.z, rb.w);

    const anchorA = point.clone().sub(posA).applyQuaternion(qa.clone().invert());
    const anchorB = point.clone().sub(posB).applyQuaternion(qb.clone().invert());
    // frame2 = R2⁻¹·R1 preserves the relative orientation the parts were built
    // with; identity frames would snap misaligned parts into alignment.
    const frameB = qb.clone().invert().multiply(qa);

    const params = RAPIER.JointData.fixed(
      anchorA,
      { x: 0, y: 0, z: 0, w: 1 },
      anchorB,
      { x: frameB.x, y: frameB.y, z: frameB.z, w: frameB.w },
    );

    const joint = this.sim.world.createImpulseJoint(params, a.body, b.body, true);
    // Welded parts must not also collide. Left enabled, the joint pulls the
    // two together while their contact pushes them apart, and the two fight:
    // the forces grow geometrically — a resting brick wall reaching two
    // meganewtons within a tenth of a second — until the material fails and
    // the building tears itself down for no reason at all. A weld means the
    // parts are one body, and one body does not collide with itself.
    joint.setContactsEnabled(false);

    const bondStrength = Math.min(a.material.bondStrength, b.material.bondStrength);
    const anchorMass = Math.min(
      a.isStatic ? b.mass : a.mass,
      b.isStatic ? a.mass : b.mass,
    );

    const bond: Bond = {
      id: this.nextId++,
      a: a.id,
      b: b.id,
      joint,
      strength: bondStrength * anchorMass * GRAVITY * 42 * this.strengthScale,
      anchorA,
      anchorB,
      // A healthy weld holds its anchors within a millimetre or two. Letting
      // them drift a few centimetres before failing gives the solver room to
      // settle a freshly built structure without shedding half its joints.
      breakStrain: 0.05 + 0.05 / (1 + bondStrength),
    };

    this.bonds.set(bond.id, bond);
    this.link(a.id, bond.id);
    this.link(b.id, bond.id);
    return bond;
  }

  /**
   * Bonds every pair of bodies in a group that are actually touching.
   *
   * Prefabs use this after placing their parts: authors describe the geometry,
   * and the structural connectivity is discovered rather than hand-listed. A
   * new prefab therefore never has to enumerate its own joints.
   *
   * "Touching" is decided by an oriented-box overlap test, not by comparing
   * bounding spheres. The difference is not academic: a six-metre ring beam
   * and a roof plank two metres away have overlapping bounding spheres, and
   * welding them produces a joint with metres of leverage that fails on the
   * first frame — so the roof falls off a house that should have stood. The
   * box test also gives a real contact point to anchor the joint at, instead
   * of a midpoint hanging in mid-air.
   */
  autoBond(entities: readonly Entity[], tolerance = 0.06): number {
    const boxes = entities.map((entity) => obbOf(entity));
    let created = 0;

    for (let i = 0; i < entities.length; i++) {
      const a = entities[i]!;
      const boxA = boxes[i]!;
      for (let j = i + 1; j < entities.length; j++) {
        const b = entities[j]!;
        const boxB = boxes[j]!;
        // Bounding spheres are still worth checking first: they reject most
        // pairs in three subtractions, and the box test is fifteen axes.
        if (boxA.centre.distanceTo(boxB.centre) > a.radius + b.radius + tolerance) continue;
        if (!obbOverlap(boxA, boxB, tolerance * 0.5)) continue;
        if (this.bond(a, b, contactPointBetween(boxA, boxB))) created++;
      }
    }
    return created;
  }

  bondsOf(id: EntityId): Bond[] {
    const set = this.adjacency.get(id);
    if (!set) return [];
    const out: Bond[] = [];
    for (const bondId of set) {
      const bond = this.bonds.get(bondId);
      if (bond) out.push(bond);
    }
    return out;
  }

  neighbours(id: EntityId): Entity[] {
    const out: Entity[] = [];
    for (const bond of this.bondsOf(id)) {
      const otherId = bond.a === id ? bond.b : bond.a;
      const other = this.sim.get(otherId);
      if (other) out.push(other);
    }
    return out;
  }

  breakBond(id: number): void {
    const bond = this.bonds.get(id);
    if (!bond) return;
    this.bonds.delete(id);
    this.adjacency.get(bond.a)?.delete(id);
    this.adjacency.get(bond.b)?.delete(id);
    try {
      this.sim.world.removeImpulseJoint(bond.joint, true);
    } catch {
      // The joint goes away with its body; a double removal is harmless.
    }
  }

  /** Severs everything holding an entity, e.g. just before it is destroyed. */
  dropBondsOf(id: EntityId): void {
    for (const bond of this.bondsOf(id)) this.breakBond(bond.id);
    this.adjacency.delete(id);
  }

  clear(): void {
    for (const id of [...this.bonds.keys()]) this.breakBond(id);
    this.bonds.clear();
    this.adjacency.clear();
  }

  private link(id: EntityId, bondId: number): void {
    let set = this.adjacency.get(id);
    if (!set) {
      set = new Set();
      this.adjacency.set(id, set);
    }
    set.add(bondId);
  }

  /**
   * A hard enough blow anywhere on a bonded part snaps what holds it.
   *
   * Only impacts do this. A resting load is reported as a contact force too,
   * and treating that the same way would tear apart the lower courses of any
   * wall tall enough to be interesting — which is the load they were built to
   * carry, not a shock.
   */
  private shock(entity: Entity, force: number, speed: number): void {
    if (speed < 1.2) return;
    for (const bond of this.bondsOf(entity.id)) {
      if (force > bond.strength) this.breakBond(bond.id);
    }
  }

  /**
   * Cracks spread. A part that takes damage passes a share of it to whatever
   * it is bonded to, which is why a struck wall fails around the impact rather
   * than losing exactly one brick.
   */
  private spreadDamage(entity: Entity, amount: number): void {
    if (amount < 0.02) return;
    const share = amount * this.damageTransfer;
    for (const neighbour of this.neighbours(entity.id)) {
      if (!neighbour.material.breakable || neighbour.integrity <= 0) continue;
      neighbour.integrity = Math.max(0, neighbour.integrity - share);
    }
  }

  private readonly worldA = new Vector3();
  private readonly worldB = new Vector3();
  private readonly quat = new Quaternion();

  /**
   * Fails bonds that the solver can no longer hold.
   *
   * The measurement is the separation between the two weld anchors, which are
   * the same point in space while the joint is intact. Comparing the bodies'
   * centres instead — the obvious thing to do — is wrong twice over: two parts
   * can rotate rigidly together with their centres unchanged while the weld is
   * being torn apart, and a long part can pivot a few degrees about a sound
   * joint and move its centre far more than any real strain. Measuring at the
   * anchors is measuring the joint itself.
   *
   * This is what catches slow failure. An impact announces itself as a contact
   * force; a tower that is simply too tall for its material never produces
   * one, it just quietly loses the argument with gravity.
   */
  private checkStrain(): void {
    if (this.bonds.size === 0) return;
    if (++this.stepCounter % this.strainInterval !== 0) return;

    for (const bond of [...this.bonds.values()]) {
      const a = this.sim.get(bond.a);
      const b = this.sim.get(bond.b);
      if (!a || !b) {
        this.breakBond(bond.id);
        continue;
      }

      const pa = a.body.translation();
      const ra = a.body.rotation();
      this.quat.set(ra.x, ra.y, ra.z, ra.w);
      this.worldA.copy(bond.anchorA).applyQuaternion(this.quat).add(TMP.set(pa.x, pa.y, pa.z));

      const pb = b.body.translation();
      const rb = b.body.rotation();
      this.quat.set(rb.x, rb.y, rb.z, rb.w);
      this.worldB.copy(bond.anchorB).applyQuaternion(this.quat).add(TMP.set(pb.x, pb.y, pb.z));

      if (this.worldA.distanceTo(this.worldB) > bond.breakStrain) this.breakBond(bond.id);
    }
  }
}

const TMP = new Vector3();

/** The entity's collision box, in world space. */
function obbOf(entity: Entity): Obb {
  const t = entity.body.translation();
  const r = entity.body.rotation();
  return {
    centre: new Vector3(t.x, t.y, t.z),
    half: shapeHalfExtents(entity.shape),
    rotation: new Quaternion(r.x, r.y, r.z, r.w),
  };
}
