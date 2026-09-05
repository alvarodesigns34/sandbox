import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { Clock } from '@/core/Clock.ts';
import { EventBus } from '@/core/EventBus.ts';
import { materials, type MaterialDef } from '@/sim/materials/MaterialRegistry.ts';
import {
  colliderDesc,
  shapeCrossSection,
  shapeRadius,
  shapeVolume,
  type ShapeSpec,
} from '@/sim/shapes.ts';

export type EntityId = number;

/**
 * A thing in the world.
 *
 * The physics body is the source of truth for position and velocity; every
 * other field is either descriptive (what it is made of, what shape it has) or
 * simulation state that no engine tracks for us (how damaged it is, how many
 * times it has already been broken).
 *
 * `data` is the extension slot. Systems added later — buoyancy, heat,
 * conductivity, flammability — attach their state there under a namespaced key
 * instead of growing this interface, so a new system is a new file rather than
 * an edit to the core.
 */
export interface Entity {
  readonly id: EntityId;
  name: string;
  material: MaterialDef;
  shape: ShapeSpec;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;

  /** Rest mass in kg, cached because we need it every damage event. */
  mass: number;
  /** Bounding-sphere radius, cached for culling and placement. */
  radius: number;
  /** Mean projected area in m², for drag and blast loading. */
  crossSection: number;

  /** 1 = pristine, 0 = about to come apart. */
  integrity: number;
  /** How many times this lineage has already been fractured. */
  generation: number;
  /** Debris is subject to the budget and may be culled when it piles up. */
  debris: boolean;
  /** Fixed to the world: the ground, and anything the user pins. */
  isStatic: boolean;
  /** Simulated seconds at which this entity appeared. */
  bornAt: number;

  /** Density multiplier applied at spawn; 1 for a solid body. */
  hollow: number;

  tags: Set<string>;
  data: Map<string, unknown>;
}

export interface SpawnOptions {
  shape: ShapeSpec;
  material: MaterialDef | string;
  position: Vector3;
  rotation?: Quaternion;
  isStatic?: boolean;
  name?: string;
  linvel?: Vector3;
  angvel?: Vector3;
  debris?: boolean;
  generation?: number;
  integrity?: number;
  ccd?: boolean;
  tags?: readonly string[];
  /**
   * Multiplier on the material's density, for bodies that are not solid.
   *
   * A car body modelled as a steel box weighs ten tonnes, because a solid
   * steel box of that size does. Real structures are mostly air: this keeps
   * the material — how it dents, how it breaks, how it sounds — while making
   * the mass honest about the fact that the thing is hollow.
   */
  hollow?: number;
}

export interface ImpactInfo {
  a: Entity | null;
  b: Entity | null;
  /** Peak contact force magnitude, in newtons. */
  force: number;
  /** World-space contact point. */
  point: Vector3;
  /** Relative approach speed along the contact, in m/s. */
  speed: number;
}

export interface DamageInfo {
  entity: Entity;
  amount: number;
  point: Vector3;
  direction: Vector3;
  force: number;
}

export type SimulationEvents = {
  'entity:spawned': Entity;
  'entity:removed': Entity;
  'entity:damaged': DamageInfo;
  /** Integrity reached zero: whoever handles destruction takes it from here. */
  'entity:failed': DamageInfo;
  impact: ImpactInfo;
  'world:cleared': void;
  'world:stepped': { steps: number };
};

export interface WorldSettings {
  gravity: number;
  timeScale: number;
  paused: boolean;
  /** Global multiplier on how readily materials break. 0 disables destruction. */
  destructionScale: number;
  /** Maximum number of debris pieces kept alive at once. */
  debrisBudget: number;
  windDirection: Vector3;
  windSpeed: number;
}

const GRAVITY_EARTH = 9.81;

/**
 * The simulated world.
 *
 * Owns the physics pipeline and the entity table, and advances both on a fixed
 * timestep. Deliberately knows nothing about rendering, input or the DOM: the
 * whole point is that it can later be moved onto a worker thread, or stepped
 * headlessly in a test, without dragging a renderer along.
 */
export class Simulation {
  readonly events = new EventBus<SimulationEvents>();
  readonly clock = new Clock(60);
  readonly entities = new Map<EntityId, Entity>();

  world!: RAPIER.World;
  private eventQueue!: RAPIER.EventQueue;
  private readonly byCollider = new Map<number, EntityId>();
  private nextId = 1;

  readonly settings: WorldSettings = {
    gravity: GRAVITY_EARTH,
    timeScale: 1,
    paused: false,
    destructionScale: 1,
    debrisBudget: 900,
    windDirection: new Vector3(1, 0, 0.35).normalize(),
    windSpeed: 0,
  };

  /** Entities queued for removal, so systems can iterate safely mid-step. */
  private readonly pendingRemoval = new Set<EntityId>();

  /** Wall-clock milliseconds spent inside the last physics step. */
  stepCost = 0;

  static async create(): Promise<Simulation> {
    await RAPIER.init();
    const sim = new Simulation();
    sim.build();
    return sim;
  }

  private build(): void {
    this.world = new RAPIER.World(new RAPIER.Vector3(0, -this.settings.gravity, 0));
    this.world.integrationParameters.dt = this.clock.fixedDelta;
    // A little above the default: stacked structures are the main thing built
    // here, and a mushy solver makes towers sag and jitter, which reads as
    // "fake" long before anything actually falls over. Going much higher
    // multiplies the cost of every step for no visible gain.
    this.world.integrationParameters.numSolverIterations = 5;
    this.eventQueue = new RAPIER.EventQueue(true);
  }

  // ---- Entity lifecycle --------------------------------------------------

  spawn(options: SpawnOptions): Entity {
    const material =
      typeof options.material === 'string' ? materials.get(options.material) : options.material;
    const isStatic = options.isStatic ?? false;

    const desc = isStatic ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic();
    desc.setTranslation(options.position.x, options.position.y, options.position.z);
    if (options.rotation) {
      const r = options.rotation;
      desc.setRotation({ x: r.x, y: r.y, z: r.z, w: r.w });
    }
    if (options.linvel) desc.setLinvel(options.linvel.x, options.linvel.y, options.linvel.z);
    if (options.angvel) desc.setAngvel(options.angvel);
    if (options.ccd) desc.setCcdEnabled(true);
    // Debris gets noticeably more damping than anything else. Real fragments
    // lose energy fast to friction, deformation and sound; rigid bodies do
    // not, so a heap of them skitters and jitters indefinitely instead of
    // coming to rest. This is the standard compensation, and it costs nothing
    // visible: damping is proportional to speed, so a fragment thrown by a
    // blast still travels, it just does not fidget once it lands.
    if (options.debris) desc.setLinearDamping(0.32).setAngularDamping(0.55);
    else desc.setLinearDamping(0.04).setAngularDamping(0.08);

    const body = this.world.createRigidBody(desc);

    const volume = shapeVolume(options.shape);
    const density = material.density * (options.hollow ?? 1);
    const mass = Math.max(density * volume, 0.01);

    const cd = colliderDesc(options.shape)
      .setDensity(density)
      .setFriction(material.friction)
      .setRestitution(material.restitution)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Average)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
      // Report contacts only once they could plausibly hurt this object. The
      // threshold scales with mass so that the same material behaves the same
      // whether the object is a pebble or a pillar.
      .setContactForceEventThreshold(this.failureThreshold(material, mass));

    const collider = this.world.createCollider(cd, body);

    const entity: Entity = {
      id: this.nextId++,
      name: options.name ?? material.label,
      material,
      shape: options.shape,
      body,
      collider,
      mass,
      radius: shapeRadius(options.shape),
      crossSection: shapeCrossSection(options.shape),
      integrity: options.integrity ?? 1,
      generation: options.generation ?? 0,
      debris: options.debris ?? false,
      hollow: options.hollow ?? 1,
      isStatic,
      bornAt: this.clock.elapsed,
      tags: new Set(options.tags ?? []),
      data: new Map(),
    };

    this.entities.set(entity.id, entity);
    this.byCollider.set(collider.handle, entity.id);
    this.events.emit('entity:spawned', entity);
    return entity;
  }

  /**
   * Newtons of contact force this material tolerates at this mass.
   *
   * `sustained` selects the compressive figure, used when something is merely
   * resting on the body rather than hitting it. The collider's own reporting
   * threshold always uses the impact figure, because that is the lower of the
   * two and events have to fire before anything can be judged.
   */
  failureThreshold(material: MaterialDef, mass: number, sustained = false): number {
    if (!material.breakable) return Number.MAX_VALUE / 4;
    const scale = this.settings.destructionScale > 0 ? 1 / this.settings.destructionScale : 1e6;
    const strength = sustained ? material.loadStrength : material.impactStrength;
    return Math.max(strength * mass * scale, 120);
  }

  remove(id: EntityId): void {
    this.pendingRemoval.add(id);
  }

  removeNow(id: EntityId): void {
    const entity = this.entities.get(id);
    if (!entity) return;
    this.entities.delete(id);
    this.byCollider.delete(entity.collider.handle);
    this.events.emit('entity:removed', entity);
    this.world.removeRigidBody(entity.body);
  }

  private flushRemovals(): void {
    if (this.pendingRemoval.size === 0) return;
    for (const id of this.pendingRemoval) this.removeNow(id);
    this.pendingRemoval.clear();
  }

  get(id: EntityId): Entity | undefined {
    return this.entities.get(id);
  }

  byColliderHandle(handle: number): Entity | undefined {
    const id = this.byCollider.get(handle);
    return id === undefined ? undefined : this.entities.get(id);
  }

  /**
   * True when this exact object is still the live entity for its id.
   *
   * Anything holding an entity across steps must ask this before touching its
   * body. Checking the id alone is not enough: tools rebuild bodies in place
   * when a material or anchoring changes, and the replacement carries the same
   * identity while the old object's handle is already freed.
   */
  isLive(entity: Entity): boolean {
    return this.entities.get(entity.id) === entity;
  }

  clear(): void {
    for (const id of [...this.entities.keys()]) this.removeNow(id);
    this.pendingRemoval.clear();
    // Ids are never reused, not even after the world is emptied. A queued
    // reference to a destroyed body would otherwise pass an id check against
    // a brand-new body that happened to inherit the number, and reading the
    // freed handle takes the engine down with it.
    this.clock.reset();
    this.events.emit('world:cleared', undefined);
  }

  // ---- Stepping ----------------------------------------------------------

  /** Runs before every physics step; used by force fields and phenomena. */
  readonly preStep: Array<(dt: number) => void> = [];
  /** Runs after every physics step; used by damage, fracture and lifetimes. */
  readonly postStep: Array<(dt: number) => void> = [];

  /**
   * Advances simulated time to match wall-clock `now`.
   * Returns the number of fixed steps actually taken.
   */
  update(now: number): number {
    if (this.settings.paused) {
      this.clock.advance(now, 0);
      this.flushRemovals();
      return 0;
    }
    const steps = this.clock.advance(now, this.settings.timeScale);
    if (steps === 0) return 0;

    const started = performance.now();
    const dt = this.clock.fixedDelta;
    for (let i = 0; i < steps; i++) {
      for (const fn of this.preStep) fn(dt);
      this.world.step(this.eventQueue);
      this.drainContacts();
      for (const fn of this.postStep) fn(dt);
      this.flushRemovals();
    }
    this.stepCost = (performance.now() - started) / steps;
    this.events.emit('world:stepped', { steps });
    return steps;
  }

  /**
   * Single deterministic step, for tests and headless runs.
   *
   * Reports `world:stepped` exactly like the frame-driven path. Anything
   * mirroring the simulation — the renderer, above all — updates on that
   * event, and a stepping path that stayed silent would leave those mirrors
   * quietly showing the world as it was some number of steps ago.
   */
  stepOnce(): void {
    const started = performance.now();
    const dt = this.clock.fixedDelta;
    for (const fn of this.preStep) fn(dt);
    this.world.step(this.eventQueue);
    this.drainContacts();
    for (const fn of this.postStep) fn(dt);
    this.flushRemovals();
    this.clock.elapsed += dt;
    this.clock.ticks++;
    this.stepCost = performance.now() - started;
    this.events.emit('world:stepped', { steps: 1 });
  }

  private readonly tmpPoint = new Vector3();
  private readonly tmpDir = new Vector3();
  /** Contact events captured during the drain, processed once it is over. */
  private readonly contactBuffer: Array<{
    a: Entity | undefined;
    b: Entity | undefined;
    force: number;
    nx: number;
    ny: number;
    nz: number;
  }> = [];

  /**
   * Turns engine contact events into sandbox-level impacts.
   *
   * Two constraints shape this. First, the engine is WebAssembly and holds a
   * mutable borrow of its own state for the duration of the drain callback, so
   * anything that touches the world from inside it — querying a manifold,
   * removing a joint, spawning a fragment — trips a Rust aliasing check and
   * takes the whole simulation down. Events are therefore captured into a
   * buffer first and only turned into gameplay once the drain has returned.
   *
   * Second, Rapier reports which colliders touched and how hard, but not
   * where. The contact manifold is queried separately so that fracture can
   * originate at the actual point of impact rather than at the object's
   * centre — which is most of the difference between "it exploded" and "you
   * hit it there and it broke there".
   */
  private drainContacts(): void {
    this.contactBuffer.length = 0;

    this.eventQueue.drainContactForceEvents((event) => {
      const a = this.byColliderHandle(event.collider1());
      const b = this.byColliderHandle(event.collider2());
      if (!a && !b) return;
      const dir = event.maxForceDirection();
      this.contactBuffer.push({
        a,
        b,
        force: event.maxForceMagnitude(),
        nx: dir.x,
        ny: dir.y,
        nz: dir.z,
      });
    });

    for (const contact of this.contactBuffer) {
      const { a, b } = contact;
      // Either body may already have been destroyed by an earlier contact in
      // this same batch.
      if (a && !this.entities.has(a.id)) continue;
      if (b && !this.entities.has(b.id)) continue;

      this.tmpDir.set(contact.nx, contact.ny, contact.nz);
      this.resolveContactPoint(a, b, this.tmpPoint);

      this.events.emit('impact', {
        a: a ?? null,
        b: b ?? null,
        force: contact.force,
        point: this.tmpPoint.clone(),
        speed: relativeSpeed(a, b, this.tmpDir),
      });
    }
    this.contactBuffer.length = 0;
  }

  private resolveContactPoint(a: Entity | undefined, b: Entity | undefined, out: Vector3): void {
    if (a && b) {
      let found = false;
      this.world.contactPair(a.collider, b.collider, (manifold) => {
        if (found || manifold.numContacts() === 0) return;
        const p = manifold.solverContactPoint(0);
        if (p) {
          out.set(p.x, p.y, p.z);
          found = true;
        }
      });
      if (found) return;
    }
    // Fall back to the midpoint of the two centres, or the single body we know.
    const one = a ?? b;
    const other = b ?? a;
    if (!one || !other) {
      out.set(0, 0, 0);
      return;
    }
    const p1 = one.body.translation();
    const p2 = other.body.translation();
    out.set((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, (p1.z + p2.z) / 2);
  }

  // ---- World settings ----------------------------------------------------

  setGravity(value: number): void {
    this.settings.gravity = value;
    this.world.gravity = new RAPIER.Vector3(0, -value, 0);
    this.wakeAll();
  }

  wakeAll(): void {
    for (const entity of this.entities.values()) {
      if (!entity.isStatic) entity.body.wakeUp();
    }
  }

  /** Recomputes contact thresholds after `destructionScale` changes. */
  refreshThresholds(): void {
    for (const entity of this.entities.values()) {
      entity.collider.setContactForceEventThreshold(
        this.failureThreshold(entity.material, entity.mass),
      );
    }
  }

  // ---- Queries -----------------------------------------------------------

  raycast(
    origin: Vector3,
    direction: Vector3,
    maxDistance = 500,
    exclude?: Entity,
  ): { entity: Entity | null; point: Vector3; normal: Vector3; distance: number } | null {
    const ray = new RAPIER.Ray(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: direction.x, y: direction.y, z: direction.z },
    );
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxDistance,
      true,
      undefined,
      undefined,
      undefined,
      exclude?.body,
    );
    if (!hit) return null;
    const distance = hit.timeOfImpact;
    return {
      entity: this.byColliderHandle(hit.collider.handle) ?? null,
      point: new Vector3(
        origin.x + direction.x * distance,
        origin.y + direction.y * distance,
        origin.z + direction.z * distance,
      ),
      normal: new Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      distance,
    };
  }

  /** Every dynamic entity whose centre lies within `radius` of `centre`. */
  queryRadius(centre: Vector3, radius: number, out: Entity[] = []): Entity[] {
    out.length = 0;
    const r2 = radius * radius;
    for (const entity of this.entities.values()) {
      const t = entity.body.translation();
      const dx = t.x - centre.x;
      const dy = t.y - centre.y;
      const dz = t.z - centre.z;
      if (dx * dx + dy * dy + dz * dz <= r2) out.push(entity);
    }
    return out;
  }

  get dynamicCount(): number {
    let n = 0;
    for (const e of this.entities.values()) if (!e.isStatic) n++;
    return n;
  }

  get debrisCount(): number {
    let n = 0;
    for (const e of this.entities.values()) if (e.debris) n++;
    return n;
  }
}

function relativeSpeed(a: Entity | undefined, b: Entity | undefined, normal: Vector3): number {
  const va = a && !a.isStatic ? a.body.linvel() : ZERO;
  const vb = b && !b.isStatic ? b.body.linvel() : ZERO;
  const dx = va.x - vb.x;
  const dy = va.y - vb.y;
  const dz = va.z - vb.z;
  return Math.abs(dx * normal.x + dy * normal.y + dz * normal.z);
}

const ZERO = { x: 0, y: 0, z: 0 };
