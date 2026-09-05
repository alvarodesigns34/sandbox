import { Plane as MathPlane, Raycaster, Vector2, Vector3 } from 'three';
import { EventBus } from '@/core/EventBus.ts';
import { Random } from '@/core/Random.ts';
import { Simulation, type Entity, type EntityId } from '@/sim/Simulation.ts';
import { DamageSystem } from '@/sim/systems/DamageSystem.ts';
import { DebrisSystem } from '@/sim/systems/DebrisSystem.ts';
import { ForceFieldSystem, applyDrag } from '@/sim/systems/ForceFieldSystem.ts';
import { FractureSystem } from '@/sim/systems/FractureSystem.ts';
import { StructureSystem } from '@/sim/systems/StructureSystem.ts';
import { VehicleSystem, type Vehicle } from '@/sim/systems/VehicleSystem.ts';
import { Viewport } from '@/render/Viewport.ts';
import { SceneView } from '@/render/SceneView.ts';
import { addGrid, createGround } from '@/content/world.ts';
import { prefabs } from '@/content/Prefab.ts';
import { scenarios } from '@/content/scenarios/index.ts';
import { materials, DEFAULT_MATERIAL } from '@/sim/materials/MaterialRegistry.ts';
import { DEFAULT_SHAPE } from '@/content/shapes.ts';
import { phenomena } from '@/phenomena/index.ts';
import { tools, type PointerInfo, type ToolDef } from '@/tools/index.ts';
import type { EditorState, SandboxContext, UiEvents } from './Context.ts';
import {
  deserialize,
  download,
  loadLocal,
  saveLocal,
  serialize,
  type SceneFile,
} from '@/persistence/SceneFile.ts';

/**
 * The application.
 *
 * Its only real job is wiring: it owns one of each system, translates the
 * browser's input into the neutral `PointerInfo` the tools consume, and runs
 * the frame loop. Every actual behaviour — what a material does, what a
 * phenomenon does, what a tool does — lives in a registry entry somewhere
 * else, which is what makes it possible to keep adding to this for a long time
 * without this file growing.
 */
export class Sandbox implements SandboxContext {
  readonly sim: Simulation;
  readonly structure: StructureSystem;
  readonly fields: ForceFieldSystem;
  readonly damage: DamageSystem;
  readonly fracture: FractureSystem;
  readonly debris: DebrisSystem;
  readonly vehicles: VehicleSystem;
  readonly viewport: Viewport;
  readonly view: SceneView;
  readonly rng = new Random(20260905);
  readonly ui = new EventBus<UiEvents>();

  readonly state: EditorState = {
    toolId: 'select',
    materialId: DEFAULT_MATERIAL,
    prefabId: 'house',
    phenomenonId: 'explosion',
    shapeId: DEFAULT_SHAPE,
    params: {},
    placementYaw: 0,
    placementScale: 1,
    snap: 0.5,
    selected: null,
    hovered: null,
    spawnStatic: false,
  };

  /** Frames-per-second, smoothed. */
  fps = 60;

  private readonly raycaster = new Raycaster();
  private readonly pointerNdc = new Vector2();
  private pointer: PointerInfo | null = null;
  private pointerDown = false;
  private lastFrame = performance.now();
  private running = true;

  private constructor(readonly canvas: HTMLCanvasElement, sim: Simulation) {
    this.sim = sim;
    this.structure = new StructureSystem(sim);
    this.fields = new ForceFieldSystem(sim);
    this.damage = new DamageSystem(sim);
    this.fracture = new FractureSystem(sim);
    this.debris = new DebrisSystem(sim);
    this.vehicles = new VehicleSystem(sim);

    this.viewport = new Viewport(canvas);
    this.view = new SceneView(this.viewport.scene, sim);
    addGrid(this.viewport.scene);

    createGround(sim);
    this.installSteadyWind();
    this.installFeedback();
    this.bindInput();

    this.activeTool.onActivate?.(this);
  }

  static async create(canvas: HTMLCanvasElement): Promise<Sandbox> {
    const sim = await Simulation.create();
    return new Sandbox(canvas, sim);
  }

  // ---- Registries --------------------------------------------------------

  get activeTool(): ToolDef {
    return tools.get(this.state.toolId);
  }

  setTool(id: string): void {
    if (!tools.has(id) || id === this.state.toolId) return;
    this.activeTool.onDeactivate?.(this);
    this.state.toolId = id;
    this.activeTool.onActivate?.(this);
    this.touch();
  }

  touch(): void {
    this.ui.emit('state:changed', this.state);
  }

  notify(text: string, tone: 'info' | 'warn' = 'info'): void {
    this.ui.emit('notice', { text, tone });
  }

  select(id: EntityId | null): void {
    this.state.selected = id;
    this.view.select(id);
    if (id !== null) {
      const vehicle = this.vehicles.vehicleOf(id);
      if (vehicle) this.vehicles.active = vehicle.chassis.id;
    }
    this.touch();
  }

  // ---- World actions -----------------------------------------------------

  placePrefab(prefabId: string, at: Vector3): void {
    const def = prefabs.get(prefabId);
    const parts = def.build({
      sim: this.sim,
      structure: this.structure,
      origin: at.clone(),
      yaw: this.state.placementYaw,
      material: materials.get(
        def.honoursMaterial ? this.state.materialId : DEFAULT_MATERIAL,
      ),
      scale: this.state.placementScale,
      rng: this.rng,
    });

    // A prefab that declared itself a vehicle registers here rather than
    // reaching into the vehicle system from content code.
    for (const part of parts) {
      const vehicle = part.data.get('vehicle') as Vehicle | undefined;
      if (vehicle) this.vehicles.register(vehicle);
    }
    this.notify(`${def.label}: ${parts.length} piezas`);
  }

  triggerPhenomenon(id: string, at: Vector3, normal: Vector3, direction: Vector3): void {
    const def = phenomena.get(id);
    const params: Record<string, number> = {};
    for (const spec of def.params) {
      params[spec.key] = this.state.params[`${id}.${spec.key}`] ?? spec.value;
    }

    def.trigger({
      sim: this.sim,
      fields: this.fields,
      structure: this.structure,
      damage: this.damage,
      rng: this.rng,
      point: at.clone(),
      normal: normal.clone(),
      direction: direction.clone(),
      params,
    });

    // Feedback proportional to what was actually unleashed.
    const shake = id === 'earthquake' ? 1.1 : id === 'explosion' || id === 'impactor' ? 0.7 : 0.25;
    this.viewport.addShake(shake);
    this.notify(def.label);
  }

  loadScenario(id: string): void {
    const scenario = scenarios.get(id);
    this.resetWorld();
    scenario.build(this);
    this.notify(scenario.label);
    this.touch();
  }

  resetWorld(): void {
    this.select(null);
    this.structure.clear();
    this.fields.clear();
    this.vehicles.vehicles.clear();
    this.vehicles.active = null;
    this.sim.clear();
    createGround(this.sim);
    this.installSteadyWind();
  }

  // ---- Persistence -------------------------------------------------------

  save(): SceneFile {
    const file = serialize(this.sim, this.structure);
    saveLocal(file);
    return file;
  }

  exportScene(): void {
    download(this.save());
    this.notify('Escena exportada');
  }

  load(file: SceneFile): void {
    this.select(null);
    this.fields.clear();
    this.vehicles.vehicles.clear();
    this.vehicles.active = null;
    deserialize(file, this.sim, this.structure);
    this.installSteadyWind();
    this.notify(`Escena cargada · ${file.entities.length} cuerpos`);
    this.touch();
  }

  restoreAutosave(): boolean {
    const file = loadLocal();
    if (!file) return false;
    try {
      this.load(file);
      return true;
    } catch {
      return false;
    }
  }

  // ---- Ambient systems ---------------------------------------------------

  /**
   * Steady wind is a permanent field driven by the world settings, so it can be
   * dialled from zero to a storm without ever being a special case.
   */
  private installSteadyWind(): void {
    const air = new Vector3();
    this.fields.add({
      kind: 'ambient-wind',
      label: 'Viento',
      ttl: Infinity,
      radius: Infinity,
      apply: (entity, ctx) => {
        const speed = ctx.sim.settings.windSpeed;
        if (speed < 0.05) return;
        const t = ctx.age;
        const turbulence = 0.85 + 0.15 * Math.sin(t * 1.7 + entity.id * 0.3);
        air.copy(ctx.sim.settings.windDirection).multiplyScalar(speed * turbulence);
        applyDrag(entity, air);
      },
    });
  }

  /** Camera shake and status messages driven by what the simulation reports. */
  private installFeedback(): void {
    this.sim.events.on('impact', ({ force, point }) => {
      if (force < 60000) return;
      const distance = this.viewport.camera.position.distanceTo(point);
      this.viewport.addShake(Math.min(0.5, (force / 900000) / (1 + distance * 0.05)));
    });
  }

  // ---- Input -------------------------------------------------------------

  private bindInput(): void {
    const canvas = this.canvas;

    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      this.pointerDown = true;
      const pointer = this.readPointer(event);
      this.activeTool.onPointerDown?.(this, pointer);
    });

    canvas.addEventListener('pointermove', (event) => {
      const pointer = this.readPointer(event);
      this.state.hovered = pointer.entity?.id ?? null;
      this.activeTool.onPointerMove?.(this, pointer);
    });

    const release = (event: PointerEvent) => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      this.activeTool.onPointerUp?.(this, this.readPointer(event));
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);

    canvas.addEventListener(
      'wheel',
      (event) => {
        const pointer = this.readPointer(event as unknown as PointerEvent);
        // A tool that uses the wheel (sizing, grab depth) takes precedence
        // over zooming, but only while it is actually using it.
        if (this.activeTool.onWheel?.(this, event.deltaY, pointer)) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      { passive: false, capture: true },
    );

    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('dblclick', () => {
      const id = this.state.selected;
      if (id === null) return;
      const entity = this.sim.get(id);
      if (!entity) return;
      const t = entity.body.translation();
      this.viewport.controls.target.set(t.x, t.y, t.z);
    });

    addEventListener('keydown', (event) => this.onKey(event));
    addEventListener('keyup', (event) => this.onKeyUp(event));
    addEventListener('resize', () => this.viewport.resize());
  }

  private onKey(event: KeyboardEvent): void {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
      return;
    }

    for (const tool of tools.list()) {
      if (event.key === tool.shortcut) {
        this.setTool(tool.id);
        return;
      }
    }

    switch (event.code) {
      case 'Space':
        event.preventDefault();
        this.sim.settings.paused = !this.sim.settings.paused;
        this.notify(this.sim.settings.paused ? 'Simulación en pausa' : 'Simulación activa');
        this.touch();
        break;
      case 'KeyR':
        this.state.placementYaw =
          (this.state.placementYaw + (event.shiftKey ? -Math.PI / 12 : Math.PI / 12)) %
          (Math.PI * 2);
        this.touch();
        break;
      case 'KeyF':
        this.sim.settings.timeScale = this.sim.settings.timeScale === 1 ? 0.18 : 1;
        this.notify(
          this.sim.settings.timeScale === 1 ? 'Tiempo real' : 'Cámara lenta ×0,18',
        );
        this.touch();
        break;
      case 'Delete':
      case 'Backspace':
        if (this.state.selected !== null) {
          this.sim.remove(this.state.selected);
          this.select(null);
        }
        break;
      case 'ArrowUp':
        this.vehicles.input.throttle = 1;
        break;
      case 'ArrowDown':
        this.vehicles.input.throttle = -1;
        break;
      case 'ArrowLeft':
        this.vehicles.input.steer = -1;
        break;
      case 'ArrowRight':
        this.vehicles.input.steer = 1;
        break;
      case 'ShiftRight':
        this.vehicles.input.brake = 1;
        break;
    }
  }

  private onKeyUp(event: KeyboardEvent): void {
    switch (event.code) {
      case 'ArrowUp':
      case 'ArrowDown':
        this.vehicles.input.throttle = 0;
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
        this.vehicles.input.steer = 0;
        break;
      case 'ShiftRight':
        this.vehicles.input.brake = 0;
        break;
    }
  }

  private readonly groundPlane = new MathPlane(new Vector3(0, 1, 0), 0);
  private readonly planeHit = new Vector3();

  /**
   * Resolves a screen position into a world point, a surface normal and
   * whatever body is under the cursor.
   *
   * The ray is cast against the *physics* world rather than the rendered
   * meshes. They agree, but the physics world is the one that decides what is
   * really there, and using it means a tool can never act on something the
   * simulation does not have.
   */
  private readPointer(event: PointerEvent | WheelEvent): PointerInfo {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointerNdc, this.viewport.camera);

    const origin = this.raycaster.ray.origin.clone();
    const direction = this.raycaster.ray.direction.clone().normalize();

    // Picking goes through the rendered meshes rather than the physics world.
    // The engine's scene queries are only refreshed inside a simulation step,
    // so a physics ray reports a stale world while the simulation is paused
    // and knows nothing at all about a body created since the last step —
    // which would make building while paused, the most natural way to work,
    // silently not work. The meshes are the physics state, one interpolation
    // away, and they are always current.
    this.raycaster.far = 900;
    const hits = this.raycaster.intersectObjects(this.view.meshes, false);
    const hit = hits.length > 0 ? hits[0]! : null;

    let point: Vector3;
    let normal: Vector3;
    let entity: Entity | null = null;

    if (hit) {
      entity = this.sim.get(hit.object.userData.entityId as EntityId) ?? null;
      point = hit.point.clone();
      normal = hit.normal
        ? hit.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
        : new Vector3(0, 1, 0);
      // A ray leaving a body from inside reports an inward normal; flip it so
      // "place on this surface" always means outward.
      if (normal.dot(direction) > 0) normal.negate();
    } else if (this.raycaster.ray.intersectPlane(this.groundPlane, this.planeHit)) {
      point = this.planeHit.clone();
      normal = new Vector3(0, 1, 0);
    } else {
      point = origin.clone().addScaledVector(direction, 40);
      normal = new Vector3(0, 1, 0);
    }

    const pointer: PointerInfo = {
      ndcX: this.pointerNdc.x,
      ndcY: this.pointerNdc.y,
      origin,
      direction,
      entity,
      point,
      normal,
      shift: event.shiftKey,
      alt: event.altKey,
      ctrl: event.ctrlKey || event.metaKey,
      button: 'button' in event ? event.button : 0,
    };
    this.pointer = pointer;
    return pointer;
  }

  // ---- Frame loop --------------------------------------------------------

  start(): void {
    this.viewport.resize();
    const frame = (now: number) => {
      if (!this.running) return;
      const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
      this.lastFrame = now;
      this.fps += (1 / Math.max(dt, 1e-4) - this.fps) * 0.08;

      this.sim.update(now);
      this.activeTool.onFrame?.(this, dt, this.pointer);
      this.viewport.update(dt);
      this.view.sync(this.sim.settings.paused ? 1 : this.sim.clock.alpha);
      this.viewport.render();

      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  stop(): void {
    this.running = false;
  }

}
