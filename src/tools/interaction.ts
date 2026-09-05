import { Quaternion, Vector3 } from 'three';
import { defineTool, type PointerInfo } from './Tool.ts';
import type { SandboxContext } from '@/app/Context.ts';
import { materials } from '@/sim/materials/MaterialRegistry.ts';
import type { Entity } from '@/sim/Simulation.ts';

export const selectTool = defineTool({
  id: 'select',
  label: 'Inspeccionar',
  hint: 'Clic para seleccionar y leer las propiedades de un cuerpo. Doble clic para centrar la cámara en él.',
  shortcut: '1',
  icon: 'M5 3l14 8-6 1.6L10 19z',
  onPointerDown(ctx, pointer) {
    ctx.select(pointer.entity?.id ?? null);
  },
});

/**
 * Physical grabbing.
 *
 * The grabbed body is not teleported to the cursor; a critically damped spring
 * pulls it there. Everything that follows — a heavy beam lagging behind the
 * cursor, a crate knocking over what it is dragged through, an object you
 * simply cannot lift — is a consequence of that choice, and none of it would
 * happen if the transform were written directly.
 */
export const grabTool = defineTool({
  id: 'grab',
  label: 'Agarrar',
  hint: 'Arrastra un cuerpo con un muelle físico. Rueda para acercarlo o alejarlo, Shift para agarrar con más fuerza.',
  shortcut: '2',
  icon: 'M9 11V5.5a1.5 1.5 0 013 0V11m0-1.5a1.5 1.5 0 013 0V13m0-2a1.5 1.5 0 013 0v5a5 5 0 01-5 5h-2a6 6 0 01-6-6v-4a1.5 1.5 0 013 0',
  onPointerDown(ctx, pointer) {
    const entity = pointer.entity;
    if (!entity || entity.isStatic) return;
    const t = entity.body.translation();
    grab = {
      entity,
      distance: pointer.point.distanceTo(pointer.origin),
      // Grab offset in the body's own frame, so the object hangs from the
      // point you actually clicked rather than swinging from its centre.
      localOffset: pointer.point
        .clone()
        .sub(new Vector3(t.x, t.y, t.z))
        .applyQuaternion(quatOf(entity).invert()),
      stiffness: pointer.shift ? 90 : 32,
    };
    entity.body.wakeUp();
    ctx.select(entity.id);
  },
  onPointerUp() {
    grab = null;
  },
  onWheel(_ctx, delta) {
    if (!grab) return false;
    grab.distance = Math.max(1, grab.distance * (delta > 0 ? 1.12 : 0.89));
    return true;
  },
  onFrame(ctx, dt, pointer) {
    if (!grab || !pointer) return;
    const { entity } = grab;
    if (!ctx.sim.entities.has(entity.id)) {
      grab = null;
      return;
    }

    const target = pointer.origin.clone().addScaledVector(pointer.direction, grab.distance);
    const t = entity.body.translation();
    const centre = new Vector3(t.x, t.y, t.z);
    const anchor = grab.localOffset.clone().applyQuaternion(quatOf(entity)).add(centre);

    const v = entity.body.linvel();
    const velocity = new Vector3(v.x, v.y, v.z);

    // Critically damped: c = 2·sqrt(k) for unit mass, scaled by real mass so
    // that heavy things feel heavy instead of the spring feeling different.
    const k = grab.stiffness;
    const c = 2 * Math.sqrt(k);
    const force = target
      .sub(anchor)
      .multiplyScalar(k * entity.mass)
      .addScaledVector(velocity, -c * entity.mass);

    // Cap the force so grabbing cannot be used to bypass mass entirely.
    const maxForce = entity.mass * 260;
    if (force.length() > maxForce) force.setLength(maxForce);

    entity.body.applyImpulseAtPoint(force.multiplyScalar(dt), anchor, true);
  },
  onDeactivate() {
    grab = null;
  },
});

interface Grab {
  entity: Entity;
  distance: number;
  localOffset: Vector3;
  stiffness: number;
}
let grab: Grab | null = null;

export const impulseTool = defineTool({
  id: 'impulse',
  label: 'Empujar',
  hint: 'Aplica un impulso en el punto exacto donde apuntas. Fuera del centro de masas, gira el cuerpo.',
  shortcut: '3',
  icon: 'M4 12h11m0 0l-4-4m4 4l-4 4M18 5v14',
  onPointerDown(ctx, pointer) {
    const entity = pointer.entity;
    if (!entity || entity.isStatic) return;
    const magnitude = (pointer.shift ? 4200 : 900) * Math.max(1, Math.cbrt(entity.mass));
    const impulse = pointer.direction.clone().multiplyScalar(magnitude);
    entity.body.applyImpulseAtPoint(impulse, pointer.point, true);
    ctx.select(entity.id);
  },
});

export const deleteTool = defineTool({
  id: 'delete',
  label: 'Eliminar',
  hint: 'Borra cuerpos. Mantén pulsado y arrastra para barrer una zona.',
  shortcut: '4',
  icon: 'M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m-9 0l1 13a1 1 0 001 1h6a1 1 0 001-1l1-13',
  onPointerDown(ctx, pointer) {
    erasing = true;
    erase(ctx, pointer);
  },
  onPointerMove(ctx, pointer) {
    if (erasing) erase(ctx, pointer);
  },
  onPointerUp() {
    erasing = false;
  },
  onDeactivate() {
    erasing = false;
  },
});

let erasing = false;

function erase(ctx: SandboxContext, pointer: PointerInfo): void {
  const entity = pointer.entity;
  if (!entity) return;
  if (entity.tags.has('ground')) return;
  if (ctx.state.selected === entity.id) ctx.select(null);
  ctx.sim.remove(entity.id);
}

export const paintTool = defineTool({
  id: 'paint',
  label: 'Material',
  hint: 'Cambia el material de un cuerpo. Su masa, su fricción y su forma de romperse cambian con él.',
  shortcut: '5',
  panel: 'material',
  icon: 'M4 20h16M6 16l6-12 6 12M8.5 11h7',
  onPointerDown(ctx, pointer) {
    const entity = pointer.entity;
    if (!entity || entity.tags.has('ground')) return;
    const material = materials.get(ctx.state.materialId);
    if (entity.material.id === material.id) return;

    // Material is not a skin: swapping it changes mass, friction, restitution
    // and every failure threshold, so the body is rebuilt around the new one.
    const t = entity.body.translation();
    const r = entity.body.rotation();
    const v = entity.body.linvel();
    const w = entity.body.angvel();

    ctx.sim.removeNow(entity.id);
    const replacement = ctx.sim.spawn({
      shape: entity.shape,
      material,
      position: new Vector3(t.x, t.y, t.z),
      rotation: new Quaternion(r.x, r.y, r.z, r.w),
      isStatic: entity.isStatic,
      name: entity.name,
      linvel: new Vector3(v.x, v.y, v.z),
      angvel: new Vector3(w.x, w.y, w.z),
      generation: entity.generation,
      debris: entity.debris,
      hollow: entity.hollow,
      tags: [...entity.tags],
    });
    ctx.select(replacement.id);
  },
});

export const anchorTool = defineTool({
  id: 'anchor',
  label: 'Fijar',
  hint: 'Fija o libera un cuerpo respecto al mundo. Lo fijado sostiene, pero sigue pudiendo romperse.',
  shortcut: '6',
  icon: 'M12 7v14M12 7a2.5 2.5 0 100-5 2.5 2.5 0 000 5M5 13a7 7 0 0014 0M4 13h3m10 0h3',
  onPointerDown(ctx, pointer) {
    const entity = pointer.entity;
    if (!entity || entity.tags.has('ground')) return;

    const t = entity.body.translation();
    const r = entity.body.rotation();
    ctx.sim.removeNow(entity.id);
    const replacement = ctx.sim.spawn({
      shape: entity.shape,
      material: entity.material,
      position: new Vector3(t.x, t.y, t.z),
      rotation: new Quaternion(r.x, r.y, r.z, r.w),
      isStatic: !entity.isStatic,
      name: entity.name,
      generation: entity.generation,
      debris: entity.debris,
      hollow: entity.hollow,
      tags: [...entity.tags],
    });
    ctx.select(replacement.id);
    ctx.notify(replacement.isStatic ? 'Cuerpo fijado al mundo' : 'Cuerpo liberado');
  },
});

function quatOf(entity: Entity): Quaternion {
  const r = entity.body.rotation();
  return new Quaternion(r.x, r.y, r.z, r.w);
}
