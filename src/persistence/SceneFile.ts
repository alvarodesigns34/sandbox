import { Quaternion, Vector3 } from 'three';
import type { Simulation } from '@/sim/Simulation.ts';
import type { StructureSystem } from '@/sim/systems/StructureSystem.ts';
import type { ShapeSpec } from '@/sim/shapes.ts';
import { createGround } from '@/content/world.ts';

export const SCENE_FORMAT = 1;

interface StoredEntity {
  i: number;
  n: string;
  m: string;
  s: ShapeSpec;
  p: [number, number, number];
  r: [number, number, number, number];
  st: boolean;
  g: number;
  in: number;
  d: boolean;
  h: number;
  t: string[];
}

interface StoredBond {
  a: number;
  b: number;
}

export interface SceneFile {
  format: number;
  savedAt: string;
  settings: {
    gravity: number;
    destructionScale: number;
    debrisBudget: number;
  };
  entities: StoredEntity[];
  bonds: StoredBond[];
}

/**
 * Scenes are saved as data, not as commands.
 *
 * Every body is written with the shape it actually has — including fragments,
 * which are stored as their convex point set — so reloading gives back the
 * world in the exact state it was left, mid-collapse and all. Bonds are saved
 * separately because they are the part no amount of geometry would recover:
 * two touching blocks and two welded blocks look identical and behave nothing
 * alike.
 */
export function serialize(sim: Simulation, structure: StructureSystem): SceneFile {
  const entities: StoredEntity[] = [];
  const index = new Map<number, number>();

  for (const entity of sim.entities.values()) {
    if (entity.tags.has('ground')) continue;
    const t = entity.body.translation();
    const r = entity.body.rotation();
    index.set(entity.id, entities.length);
    entities.push({
      i: entity.id,
      n: entity.name,
      m: entity.material.id,
      s: entity.shape,
      p: [round(t.x), round(t.y), round(t.z)],
      r: [round(r.x, 5), round(r.y, 5), round(r.z, 5), round(r.w, 5)],
      st: entity.isStatic,
      g: entity.generation,
      in: round(entity.integrity, 3),
      d: entity.debris,
      h: entity.hollow,
      t: [...entity.tags],
    });
  }

  const bonds: StoredBond[] = [];
  const seen = new Set<string>();
  for (const entity of sim.entities.values()) {
    for (const bond of structure.bondsOf(entity.id)) {
      const key = bond.a < bond.b ? `${bond.a}-${bond.b}` : `${bond.b}-${bond.a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!index.has(bond.a) || !index.has(bond.b)) continue;
      bonds.push({ a: bond.a, b: bond.b });
    }
  }

  return {
    format: SCENE_FORMAT,
    savedAt: new Date().toISOString(),
    settings: {
      gravity: sim.settings.gravity,
      destructionScale: sim.settings.destructionScale,
      debrisBudget: sim.settings.debrisBudget,
    },
    entities,
    bonds,
  };
}

export function deserialize(
  file: SceneFile,
  sim: Simulation,
  structure: StructureSystem,
): void {
  if (file.format !== SCENE_FORMAT) {
    throw new Error(`Formato de escena no soportado: ${file.format}`);
  }

  structure.clear();
  sim.clear();
  createGround(sim);

  sim.setGravity(file.settings.gravity);
  sim.settings.destructionScale = file.settings.destructionScale;
  sim.settings.debrisBudget = file.settings.debrisBudget;

  // Ids are reassigned on spawn, so bonds are remapped through this table.
  const remap = new Map<number, number>();

  for (const stored of file.entities) {
    const entity = sim.spawn({
      shape: stored.s,
      material: stored.m,
      position: new Vector3(stored.p[0], stored.p[1], stored.p[2]),
      rotation: new Quaternion(stored.r[0], stored.r[1], stored.r[2], stored.r[3]),
      isStatic: stored.st,
      name: stored.n,
      generation: stored.g,
      integrity: stored.in,
      debris: stored.d,
      hollow: stored.h ?? 1,
      tags: stored.t,
    });
    remap.set(stored.i, entity.id);
  }

  for (const bond of file.bonds) {
    const a = sim.get(remap.get(bond.a) ?? -1);
    const b = sim.get(remap.get(bond.b) ?? -1);
    if (a && b) structure.bond(a, b);
  }
}

const STORAGE_KEY = 'sandbox.scene.autosave';

export function saveLocal(file: SceneFile): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(file));
  } catch {
    // Quota or a private window: losing an autosave is not worth an error.
  }
}

export function loadLocal(): SceneFile | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SceneFile) : null;
  } catch {
    return null;
  }
}

export function download(file: SceneFile, name = 'escena'): void {
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.sandbox.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
