import { Registry } from '@/core/Registry.ts';
import { box, capsule, cylinder, sphere, type ShapeSpec } from '@/sim/shapes.ts';

/**
 * The hand-placed primitives.
 *
 * Deliberately a short list of *building* shapes rather than a geometry
 * sampler: a slab, a beam, a post. Most of what anyone builds by hand is one
 * of these repeated, and each one is defined by a function of scale so the
 * same entry covers a kerbstone and a bridge pier.
 */
export interface ShapeEntry {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  make(scale: number): ShapeSpec;
  /** Half-height, so the piece can be dropped resting on a surface. */
  rest(scale: number): number;
}

export const shapeCatalog = new Registry<ShapeEntry>('shape');

function define(entry: ShapeEntry): ShapeEntry {
  return shapeCatalog.add(entry);
}

define({
  id: 'cube',
  label: 'Cubo',
  icon: 'M4 7l8-4 8 4v10l-8 4-8-4z M4 7l8 4 8-4M12 11v10',
  make: (s) => box(0.5 * s, 0.5 * s, 0.5 * s),
  rest: (s) => 0.5 * s,
});

define({
  id: 'slab',
  label: 'Losa',
  icon: 'M3 10l9-4 9 4-9 4z M3 10v3l9 4 9-4v-3',
  make: (s) => box(1.2 * s, 0.14 * s, 1.2 * s),
  rest: (s) => 0.14 * s,
});

define({
  id: 'beam',
  label: 'Viga',
  icon: 'M2 10h20v4H2z M2 10l3-3h20',
  make: (s) => box(1.8 * s, 0.18 * s, 0.18 * s),
  rest: (s) => 0.18 * s,
});

define({
  id: 'post',
  label: 'Poste',
  icon: 'M10 3h4v18h-4z M8 21h8',
  make: (s) => box(0.16 * s, 1.4 * s, 0.16 * s),
  rest: (s) => 1.4 * s,
});

define({
  id: 'panel',
  label: 'Panel',
  icon: 'M5 3h14v18H5z M5 8h14M5 16h14',
  make: (s) => box(1.1 * s, 1.4 * s, 0.06 * s),
  rest: (s) => 1.4 * s,
});

define({
  id: 'ball',
  label: 'Esfera',
  icon: 'M12 12m-9 0a9 9 0 1018 0a9 9 0 10-18 0 M3 12h18M12 3c3 3.5 3 14.5 0 18',
  make: (s) => sphere(0.5 * s),
  rest: (s) => 0.5 * s,
});

define({
  id: 'drum',
  label: 'Cilindro',
  icon: 'M12 6m-8 0a8 3 0 1016 0a8 3 0 10-16 0 M4 6v12a8 3 0 0016 0V6',
  make: (s) => cylinder(0.5 * s, 0.45 * s),
  rest: (s) => 0.5 * s,
});

define({
  id: 'pill',
  label: 'Cápsula',
  icon: 'M12 2a5 5 0 015 5v10a5 5 0 01-10 0V7a5 5 0 015-5z',
  make: (s) => capsule(0.45 * s, 0.32 * s),
  rest: (s) => 0.45 * s + 0.32 * s,
});

export const DEFAULT_SHAPE = 'cube';
