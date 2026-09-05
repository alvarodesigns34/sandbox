import { Euler, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { defineTool, type PointerInfo } from './Tool.ts';
import type { SandboxContext } from '@/app/Context.ts';
import { shapeCatalog } from '@/content/shapes.ts';
import { prefabs } from '@/content/Prefab.ts';
import { materials } from '@/sim/materials/MaterialRegistry.ts';
import { shapeGeometry } from '@/sim/shapes.ts';

/**
 * Placement preview.
 *
 * A translucent ghost of exactly the geometry that is about to be created,
 * sitting where it will actually land. Without it, building is guesswork: the
 * whole difficulty of placing objects in a 3D scene with a 2D cursor is
 * knowing the depth, and showing the result at the depth the ray found is what
 * resolves it.
 */
class Ghost {
  private mesh: Mesh | null = null;
  private readonly material = new MeshStandardMaterial({
    color: 0xffb547,
    transparent: true,
    opacity: 0.32,
    roughness: 0.6,
    depthWrite: false,
  });

  show(ctx: SandboxContext, geometryKey: string, position: Vector3, yaw: number): void {
    if (!this.mesh || this.mesh.userData.key !== geometryKey) {
      this.clear(ctx);
      const entry = shapeCatalog.find(ctx.state.shapeId);
      if (!entry) return;
      const geometry = shapeGeometry(entry.make(ctx.state.placementScale));
      this.mesh = new Mesh(geometry, this.material);
      this.mesh.userData.key = geometryKey;
      ctx.viewport.scene.add(this.mesh);
    }
    this.mesh.position.copy(position);
    this.mesh.quaternion.setFromEuler(new Euler(0, yaw, 0));
    this.mesh.visible = true;
  }

  hide(): void {
    if (this.mesh) this.mesh.visible = false;
  }

  clear(ctx: SandboxContext): void {
    if (!this.mesh) return;
    ctx.viewport.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh = null;
  }
}

const ghost = new Ghost();

function snapped(value: number, snap: number): number {
  return snap > 0 ? Math.round(value / snap) * snap : value;
}

function placement(ctx: SandboxContext, pointer: PointerInfo, lift: number): Vector3 {
  const p = pointer.point.clone().addScaledVector(pointer.normal, lift);
  const snap = ctx.state.snap;
  if (snap > 0) {
    p.x = snapped(p.x, snap);
    p.z = snapped(p.z, snap);
    // Height is snapped against the surface it rests on, not the world grid,
    // so pieces stack cleanly on top of each other instead of floating.
    p.y = snapped(p.y - lift, snap) + lift;
  }
  return p;
}

export const buildTool = defineTool({
  id: 'build',
  label: 'Construir',
  hint: 'Coloca piezas sueltas. R gira, rueda cambia el tamaño, Shift coloca fijo al mundo.',
  shortcut: '7',
  panel: 'shape',
  icon: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5M12 12v9M12 12L4 7.5',
  onPointerMove(ctx, pointer) {
    const entry = shapeCatalog.find(ctx.state.shapeId);
    if (!entry) return;
    const lift = entry.rest(ctx.state.placementScale);
    ghost.show(
      ctx,
      `${ctx.state.shapeId}:${ctx.state.placementScale.toFixed(2)}`,
      placement(ctx, pointer, lift),
      ctx.state.placementYaw,
    );
  },
  onPointerDown(ctx, pointer) {
    const entry = shapeCatalog.find(ctx.state.shapeId);
    if (!entry) return;
    const scale = ctx.state.placementScale;
    const position = placement(ctx, pointer, entry.rest(scale));

    const entity = ctx.sim.spawn({
      shape: entry.make(scale),
      material: materials.get(ctx.state.materialId),
      position,
      rotation: new Quaternion().setFromEuler(new Euler(0, ctx.state.placementYaw, 0)),
      isStatic: pointer.shift || ctx.state.spawnStatic,
      name: entry.label,
      tags: ['built'],
    });

    // Bond to whatever it was dropped onto, so hand-built structures hold
    // together exactly like prefabricated ones.
    if (pointer.entity && !pointer.entity.tags.has('ground')) {
      ctx.structure.bond(entity, pointer.entity, pointer.point);
    }
    ctx.select(entity.id);
  },
  onWheel(ctx, delta) {
    ctx.state.placementScale = clamp(ctx.state.placementScale * (delta > 0 ? 0.9 : 1.11), 0.15, 8);
    ctx.touch();
    return true;
  },
  onDeactivate(ctx) {
    ghost.clear(ctx);
  },
});

export const placeTool = defineTool({
  id: 'place',
  label: 'Prefabricados',
  hint: 'Coloca estructuras completas ya trabadas. R gira, rueda cambia la escala.',
  shortcut: '8',
  panel: 'prefab',
  icon: 'M3 21V9l9-6 9 6v12M3 21h18M9 21v-6h6v6M7 12h2M15 12h2',
  onPointerMove() {
    // Prefabs vary too much in shape for a meaningful ghost; the placement
    // marker on the ground carries the position instead.
    ghost.hide();
  },
  onPointerDown(ctx, pointer) {
    const def = prefabs.find(ctx.state.prefabId);
    if (!def) return;
    const point = pointer.point.clone();
    if (ctx.state.snap > 0) {
      point.x = snapped(point.x, ctx.state.snap);
      point.z = snapped(point.z, ctx.state.snap);
    }
    ctx.placePrefab(def.id, point);
  },
  onWheel(ctx, delta) {
    ctx.state.placementScale = clamp(ctx.state.placementScale * (delta > 0 ? 0.9 : 1.11), 0.3, 3);
    ctx.touch();
    return true;
  },
  onDeactivate(ctx) {
    ghost.clear(ctx);
  },
});

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
