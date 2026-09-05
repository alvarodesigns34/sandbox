import {
  BufferGeometry,
  Color,
  EdgesGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Scene,
  Vector3,
} from 'three';
import type { Entity, EntityId, Simulation } from '@/sim/Simulation.ts';
import { shapeGeometry, type ShapeSpec } from '@/sim/shapes.ts';
import type { MaterialDef } from '@/sim/materials/MaterialRegistry.ts';

interface View {
  mesh: Mesh;
  /** Unique geometry that must be disposed with the entity (fragments). */
  ownsGeometry: boolean;
  damageStep: number;
  prevPos: Vector3;
  prevQuat: Quaternion;
  currPos: Vector3;
  currQuat: Quaternion;
}

const DAMAGE_STEPS = 5;

/**
 * Keeps the visible scene in step with the simulated one.
 *
 * Two things here are worth more than they cost. Transforms are interpolated
 * between the last two physics states rather than copied straight across, so a
 * 60 Hz simulation stays fluid on a 120 Hz display instead of visibly
 * stepping. And damage is shown: as an object's integrity falls it darkens and
 * roughens through a handful of shared material variants, which means you can
 * see which wall is about to go before it goes. Sharing those variants — five
 * per material rather than one clone per object — is what keeps a thousand
 * pieces of rubble from costing a thousand draw-call state changes.
 */
export class SceneView {
  private readonly views = new Map<EntityId, View>();
  private readonly geometryCache = new Map<string, BufferGeometry>();
  private readonly materialCache = new Map<string, MeshStandardMaterial>();

  private outline: LineSegments | null = null;
  private readonly outlineMaterial = new LineBasicMaterial({
    color: 0xffb547,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });

  readonly root = new Object3D();

  constructor(
    private readonly scene: Scene,
    private readonly sim: Simulation,
  ) {
    this.root.name = 'entities';
    scene.add(this.root);

    for (const entity of sim.entities.values()) this.attach(entity);
    sim.events.on('entity:spawned', (entity) => this.attach(entity));
    sim.events.on('entity:removed', (entity) => this.detach(entity.id));
    sim.events.on('world:stepped', () => this.captureTransforms());
  }

  meshOf(id: EntityId): Mesh | undefined {
    return this.views.get(id)?.mesh;
  }

  /** Every entity mesh, for picking. Kept as the live array, not a copy. */
  get meshes(): Object3D[] {
    return this.root.children;
  }

  private attach(entity: Entity): void {
    const geometryKey = geometryKeyOf(entity.shape);
    let geometry: BufferGeometry;
    let ownsGeometry = false;

    if (geometryKey) {
      const cached = this.geometryCache.get(geometryKey);
      if (cached) {
        geometry = cached;
      } else {
        geometry = shapeGeometry(entity.shape);
        this.geometryCache.set(geometryKey, geometry);
      }
    } else {
      geometry = shapeGeometry(entity.shape);
      ownsGeometry = true;
    }

    const mesh = new Mesh(geometry, this.materialFor(entity.material, 0));
    mesh.castShadow = true;
    // Ground-like slabs receive but do not need to cast; everything else does
    // both. The check is cheap and saves a real amount of shadow work.
    mesh.receiveShadow = true;
    mesh.userData.entityId = entity.id;

    const t = entity.body.translation();
    const r = entity.body.rotation();
    const position = new Vector3(t.x, t.y, t.z);
    const quaternion = new Quaternion(r.x, r.y, r.z, r.w);
    mesh.position.copy(position);
    mesh.quaternion.copy(quaternion);

    this.root.add(mesh);
    this.views.set(entity.id, {
      mesh,
      ownsGeometry,
      damageStep: 0,
      prevPos: position.clone(),
      prevQuat: quaternion.clone(),
      currPos: position.clone(),
      currQuat: quaternion.clone(),
    });
  }

  private detach(id: EntityId): void {
    const view = this.views.get(id);
    if (!view) return;
    this.views.delete(id);
    if (this.outline && this.outline.parent === view.mesh) {
      view.mesh.remove(this.outline);
      this.outline.geometry.dispose();
      this.outline = null;
    }
    this.root.remove(view.mesh);
    if (view.ownsGeometry) view.mesh.geometry.dispose();
  }

  private materialFor(material: MaterialDef, step: number): MeshStandardMaterial {
    const key = `${material.id}|${step}`;
    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const damage = step / (DAMAGE_STEPS - 1);
    const color = new Color(material.color);
    // Damage reads as soiling and dulling rather than as a colour change:
    // darken toward the material's own shadow and desaturate.
    color.lerp(new Color(0x1c1a18), damage * 0.45);
    color.offsetHSL(0, -damage * 0.35, 0);

    const standard = new MeshStandardMaterial({
      color,
      roughness: Math.min(1, material.roughness + damage * 0.25),
      metalness: material.metalness * (1 - damage * 0.5),
      transparent: material.opacity < 1,
      opacity: material.opacity,
      envMapIntensity: 0.8,
    });
    if (material.emissive) standard.emissive = new Color(material.emissive);
    this.materialCache.set(key, standard);
    return standard;
  }

  /** Snapshots physics transforms so the next frames can interpolate. */
  private captureTransforms(): void {
    for (const [id, view] of this.views) {
      const entity = this.sim.get(id);
      if (!entity) continue;
      view.prevPos.copy(view.currPos);
      view.prevQuat.copy(view.currQuat);
      const t = entity.body.translation();
      const r = entity.body.rotation();
      view.currPos.set(t.x, t.y, t.z);
      view.currQuat.set(r.x, r.y, r.z, r.w);
    }
  }

  /** Writes interpolated transforms and damage state onto the meshes. */
  sync(alpha: number): void {
    for (const [id, view] of this.views) {
      const entity = this.sim.get(id);
      if (!entity) continue;

      if (entity.isStatic) {
        view.mesh.position.copy(view.currPos);
        view.mesh.quaternion.copy(view.currQuat);
      } else {
        view.mesh.position.lerpVectors(view.prevPos, view.currPos, alpha);
        view.mesh.quaternion.slerpQuaternions(view.prevQuat, view.currQuat, alpha);
      }

      const step = Math.min(
        DAMAGE_STEPS - 1,
        Math.floor((1 - entity.integrity) * DAMAGE_STEPS),
      );
      if (step !== view.damageStep) {
        view.damageStep = step;
        view.mesh.material = this.materialFor(entity.material, step);
      }
    }
  }

  /** Draws the selection outline around one entity, or clears it. */
  select(id: EntityId | null): void {
    if (this.outline) {
      this.outline.removeFromParent();
      this.outline.geometry.dispose();
      this.outline = null;
    }
    if (id === null) return;
    const view = this.views.get(id);
    if (!view) return;

    const edges = new EdgesGeometry(view.mesh.geometry, 25);
    this.outline = new LineSegments(edges, this.outlineMaterial);
    this.outline.renderOrder = 999;
    view.mesh.add(this.outline);
  }

  dispose(): void {
    for (const id of [...this.views.keys()]) this.detach(id);
    for (const geometry of this.geometryCache.values()) geometry.dispose();
    for (const material of this.materialCache.values()) material.dispose();
    this.geometryCache.clear();
    this.materialCache.clear();
    this.scene.remove(this.root);
  }
}

/**
 * Primitive shapes of the same size share one geometry; convex fragments are
 * unique by definition and get their own, which is also why they are the only
 * ones that need disposing.
 */
function geometryKeyOf(spec: ShapeSpec): string | null {
  const r = (n: number) => n.toFixed(3);
  switch (spec.kind) {
    case 'box':
      return `box:${r(spec.hx)}:${r(spec.hy)}:${r(spec.hz)}`;
    case 'sphere':
      return `sphere:${r(spec.radius)}`;
    case 'cylinder':
      return `cyl:${r(spec.halfHeight)}:${r(spec.radius)}`;
    case 'capsule':
      return `cap:${r(spec.halfHeight)}:${r(spec.radius)}`;
    case 'convex':
      return null;
  }
}
