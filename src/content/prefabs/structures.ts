import { Euler, Vector3 } from 'three';
import { Builder, definePrefab } from '@/content/Prefab.ts';
import type { Entity } from '@/sim/Simulation.ts';
import { box, cylinder } from '@/sim/shapes.ts';

/**
 * The building blocks of a scene.
 *
 * Every prefab here is just parts placed in a local frame and welded. None of
 * them knows how it will fail — that comes entirely from the material of the
 * parts and the bonds between them, which is why the same wall behaves like
 * masonry in brick and like a curtain wall in glass.
 */

const BRICK = { x: 0.5, y: 0.22, z: 0.24 };

export const wall = definePrefab({
  id: 'wall',
  label: 'Muro',
  description: 'Aparejo a soga con juntas alternadas. Se traba solo, y se desmorona por donde lo golpees.',
  category: 'estructura',
  footprint: { x: 6, y: 2.6, z: 0.24 },
  icon: 'M3 6h18M3 12h18M3 18h18M8 6v6M16 6v6M4 12v6M12 12v6M20 12v6',
  honoursMaterial: true,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const rows = Math.max(2, Math.round(9 * ctx.scale));
    const cols = Math.max(2, Math.round(11 * ctx.scale));
    const local = new Vector3();

    for (let row = 0; row < rows; row++) {
      // Half-brick offset on odd courses: a running bond, not a stack of
      // columns. It is the reason a real wall does not split down a seam.
      const stagger = row % 2 === 0 ? 0 : BRICK.x;
      for (let col = 0; col < cols; col++) {
        local.set(
          (col - (cols - 1) / 2) * BRICK.x * 2 + stagger,
          BRICK.y + row * BRICK.y * 2,
          0,
        );
        b.add(box(BRICK.x, BRICK.y, BRICK.z), ctx.material, local, undefined, {
          isStatic: row === 0,
        });
      }
    }
    b.weld();
    return b.parts;
  },
});

export const tower = definePrefab({
  id: 'tower',
  label: 'Torre',
  description: 'Pila esbelta. Sirve para ver dónde está el límite antes de que su propio peso la rompa.',
  category: 'estructura',
  footprint: { x: 1.4, y: 9, z: 1.4 },
  icon: 'M9 21V3h6v18M9 8h6M9 13h6',
  honoursMaterial: true,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const levels = Math.max(4, Math.round(16 * ctx.scale));
    const half = 0.35;
    for (let i = 0; i < levels; i++) {
      // Alternating orientation interlocks the courses, the way a real
      // stacked pier is laid.
      const rotate = i % 2 === 1;
      b.add(
        box(rotate ? half * 0.45 : half, 0.18, rotate ? half : half * 0.45),
        ctx.material,
        new Vector3(0, 0.18 + i * 0.36, 0),
        undefined,
        { isStatic: i === 0 },
      );
    }
    b.weld();
    return b.parts;
  },
});

export const house = definePrefab({
  id: 'house',
  label: 'Casa',
  description:
    'Cuatro muros de aparejo trabado con puerta y ventanas adinteladas, zuncho perimetral y cubierta a dos aguas sobre cumbrera.',
  category: 'edificio',
  footprint: { x: 7, y: 5, z: 6 },
  icon: 'M3 11l9-7 9 7v9a1 1 0 01-1 1H4a1 1 0 01-1-1z M10 21v-6h4v6',
  honoursMaterial: true,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const s = ctx.scale;
    const width = 6 * s;
    const depth = 5 * s;
    const height = 3.0 * s;

    // Block size, not brick size: at 0.6 x 0.3 x 0.34 m the courses are fine
    // enough that a door reads as a door rather than as a missing wall, and
    // coarse enough that a house is a few hundred bodies rather than a few
    // thousand.
    const brick = { x: 0.3 * s, y: 0.15 * s, z: 0.17 * s };
    const course = brick.y * 2;
    const courses = Math.max(4, Math.round(height / course));

    type Face = 'front' | 'back' | 'left' | 'right';
    interface Opening {
      face: Face;
      from: number;
      to: number;
      bottom: number;
      top: number;
    }

    // Openings are given in metres from the centre of their wall. The course
    // directly above each one is reserved: masonry cannot span a hole, and a
    // course of bricks left hanging over a doorway sags and drags the wall
    // down with it. That is what a lintel is for.
    const openings: Opening[] = [
      { face: 'front', from: -0.55, to: 0.55, bottom: 0, top: 2.0 },
      { face: 'front', from: 1.5, to: 2.4, bottom: 1.2, top: 2.0 },
      { face: 'back', from: -2.4, to: -1.5, bottom: 1.2, top: 2.0 },
      { face: 'back', from: 1.2, to: 2.1, bottom: 1.2, top: 2.0 },
      { face: 'left', from: -0.9, to: 0, bottom: 1.2, top: 2.0 },
      { face: 'right', from: -0.3, to: 0.6, bottom: 1.2, top: 2.0 },
    ].map((o) => ({
      ...o,
      face: o.face as Face,
      from: o.from * s,
      to: o.to * s,
      bottom: o.bottom * s,
      top: o.top * s,
    }));

    const lintelCourse = (o: Opening) => Math.ceil(o.top / course);

    // Long walls run the full width; short walls stop exactly where the long
    // ones begin. Overlapping colliders at the corners are invisible and
    // catastrophic: the solver pushes them apart and the house takes off.
    const sideSpan = depth - brick.z * 2 - brick.x * 2;
    const faces = [
      { name: 'front' as Face, axis: 'x' as const, span: width, offset: depth / 2 },
      { name: 'back' as Face, axis: 'x' as const, span: width, offset: -depth / 2 },
      { name: 'left' as Face, axis: 'z' as const, span: sideSpan, offset: -width / 2 },
      { name: 'right' as Face, axis: 'z' as const, span: sideSpan, offset: width / 2 },
    ];

    /** Centre positions of the bricks in one course of one wall. */
    const positionsIn = (span: number, row: number): number[] => {
      const count = Math.max(2, Math.round(span / (brick.x * 2)));
      const stagger = row % 2 === 0 ? 0 : brick.x;
      const out: number[] = [];
      for (let i = 0; i < count; i++) {
        const along = (i - (count - 1) / 2) * brick.x * 2 + stagger;
        if (Math.abs(along) <= span / 2) out.push(along);
      }
      return out;
    };

    /**
     * A block is omitted when more than half of it falls inside an opening,
     * and when it sits in the course reserved for that opening's lintel.
     *
     * Half is the right threshold. Removing anything that touches the opening
     * eats most of a wall for a modest window; removing only what is centred
     * inside it leaves blocks jutting halfway across the hole. Half gives a
     * jamb that steps by a few centimetres per course — which is what a real
     * opening in blockwork looks like.
     */
    const omitted = (face: Face, along: number, row: number): boolean => {
      const bottom = row * course;
      const top = bottom + course;
      for (const o of openings) {
        if (o.face !== face) continue;
        const overlap = Math.min(along + brick.x, o.to) - Math.max(along - brick.x, o.from);
        if (overlap <= brick.x) continue;
        if (top > o.bottom && bottom < o.top) return true;
        if (row === lintelCourse(o)) return true;
      }
      return false;
    };

    const local = new Vector3();
    for (const face of faces) {
      for (let row = 0; row < courses; row++) {
        const y = brick.y + row * course;
        for (const along of positionsIn(face.span, row)) {
          if (omitted(face.name, along, row)) continue;
          if (face.axis === 'x') local.set(along, y, face.offset);
          else local.set(face.offset, y, along);
          b.add(
            face.axis === 'x' ? box(brick.x, brick.y, brick.z) : box(brick.z, brick.y, brick.x),
            ctx.material,
            local.clone(),
            undefined,
            { isStatic: row === 0, name: 'Ladrillo' },
          );
        }
      }
    }

    // Lintels fill the reserved course, spanning exactly the bricks that were
    // left out so that they bear on the masonry at both ends.
    for (const o of openings) {
      const face = faces.find((f) => f.name === o.face)!;
      const row = lintelCourse(o);
      if (row >= courses) continue;
      const removed = positionsIn(face.span, row).filter(
        (along) =>
          Math.min(along + brick.x, o.to) - Math.max(along - brick.x, o.from) > brick.x,
      );
      if (removed.length === 0) continue;
      const from = Math.min(...removed) - brick.x;
      const to = Math.max(...removed) + brick.x;
      const centre = (from + to) / 2;
      const half = (to - from) / 2;
      const y = brick.y + row * course;
      if (face.axis === 'x') local.set(centre, y, face.offset);
      else local.set(face.offset, y, centre);
      b.add(
        face.axis === 'x' ? box(half, brick.y, brick.z) : box(brick.z, brick.y, half),
        'concrete',
        local.clone(),
        undefined,
        { name: 'Dintel' },
      );
    }

    // Ring beam: without it the top course has nothing to tie the walls
    // together and the roof simply pushes them outwards. It sits on the last
    // course, not inside it.
    const top = course * courses;
    const beamHalf = 0.09;
    const beamY = top + beamHalf;
    const frontBeam = b.add(
      box(width / 2 + brick.x, beamHalf, brick.z),
      'wood',
      new Vector3(0, beamY, depth / 2),
      undefined,
      { name: 'Zuncho' },
    );
    const backBeam = b.add(
      box(width / 2 + brick.x, beamHalf, brick.z),
      'wood',
      new Vector3(0, beamY, -depth / 2),
      undefined,
      { name: 'Zuncho' },
    );
    b.add(
      box(brick.z, beamHalf, depth / 2 - brick.z),
      'wood',
      new Vector3(-width / 2, beamY, 0),
      undefined,
      { name: 'Zuncho' },
    );
    b.add(
      box(brick.z, beamHalf, depth / 2 - brick.z),
      'wood',
      new Vector3(width / 2, beamY, 0),
      undefined,
      { name: 'Zuncho' },
    );

    // Pitched roof. Two planes of rafters running from the eaves up to a ridge
    // beam, with a deliberate gap where they meet: rafters modelled as boxes
    // and inclined in opposite directions interpenetrate at the apex, and two
    // heavy interpenetrating bodies is not a roof — the solver pushes them
    // apart with whatever force it takes.
    const pitch = 0.62;
    const run = depth / 2;
    const fullSlope = run / Math.cos(pitch);
    const slope = fullSlope - 0.24;
    const rafters = Math.max(3, Math.round(width / 0.7));
    const eaves = beamY + beamHalf;
    const thickness = 0.06;
    const ridgeY = eaves + Math.sin(pitch) * fullSlope;

    // Sized to close the clearance the rafters need, so the apex reads as a
    // ridge rather than as a slot in the roof.
    const ridge = b.add(
      box(width / 2 + brick.x, 0.16, 0.2),
      'wood',
      new Vector3(0, ridgeY - 0.15, 0),
      undefined,
      { name: 'Cumbrera' },
    );

    const beams: Record<number, Entity> = { [-1]: backBeam, [1]: frontBeam };
    for (const side of [-1, 1]) {
      for (let i = 0; i < rafters; i++) {
        const x = (i - (rafters - 1) / 2) * (width / rafters);
        // Measured from the eave upward, so the foot always lands on the wall
        // however the ridge clearance is tuned.
        const z = side * (run - (Math.cos(pitch) * slope) / 2);
        const y = eaves + thickness + (Math.sin(pitch) * slope) / 2;
        const rafter = b.add(
          box(width / rafters / 2, thickness, slope / 2),
          'wood',
          new Vector3(x, y, z),
          new Euler(side * pitch, 0, 0),
          { name: 'Par' },
        );
        // Explicit connections at both ends: the roof is carpentry, and the
        // clearances that keep it from exploding also put it out of reach of
        // the automatic weld.
        b.join(rafter, ridge, new Vector3(x, ridgeY - 0.15, side * 0.16));
        b.join(rafter, beams[side]!, new Vector3(x, eaves, side * run));
      }
    }

    // Gables: the triangle of wall that closes each end of the roof. Without
    // them the house is a shed with two flat sides and a hole at each end, and
    // the roof has nothing to bear on but its own rafters.
    const tan = Math.tan(pitch);
    for (const face of [-1, 1]) {
      for (let row = 0; ; row++) {
        const bottom = beamY + beamHalf + row * course;
        const gableTop = bottom + course;
        // Widest the course may be and still sit under the roof plane, with a
        // little clearance so the masonry never fights the rafters.
        const halfSpan = run - (gableTop - eaves) / tan - 0.08;
        if (halfSpan < brick.x || row > 40) break;
        const count = Math.max(1, Math.floor(halfSpan / brick.x));
        for (let i = 0; i < count; i++) {
          const z = (i - (count - 1) / 2) * ((halfSpan * 2) / count);
          b.add(
            box(brick.z, brick.y, (halfSpan / count) * 0.98),
            ctx.material,
            new Vector3((face * width) / 2, bottom + brick.y, z),
            undefined,
            { name: 'Hastial' },
          );
        }
      }
    }

    b.weld(0.1);
    return b.parts;
  },
});

export const apartment = definePrefab({
  id: 'apartment',
  label: 'Bloque',
  description:
    'Pórticos de pilares y forjados. Quita un pilar de la planta baja y observa cómo se redistribuye la carga.',
  category: 'edificio',
  footprint: { x: 8, y: 14, z: 8 },
  icon: 'M4 21V4h16v17M8 4v17M16 4v17M4 9h16M4 14h16',
  honoursMaterial: true,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const floors = Math.max(2, Math.round(5 * ctx.scale));
    const bays = 2;
    const bay = 3.0;
    const storey = 2.8;
    const columnHalf = 0.22;
    const slabHalf = 0.12;

    for (let floor = 0; floor < floors; floor++) {
      const base = floor * storey;
      for (let i = 0; i <= bays; i++) {
        for (let j = 0; j <= bays; j++) {
          b.add(
            box(columnHalf, storey / 2 - slabHalf, columnHalf),
            ctx.material,
            new Vector3(
              (i - bays / 2) * bay,
              base + storey / 2 - slabHalf,
              (j - bays / 2) * bay,
            ),
            undefined,
            { isStatic: floor === 0, name: 'Pilar' },
          );
        }
      }
      // One slab per bay rather than a single monolithic plate: a big slab
      // behaves like an unbreakable lid and hides everything happening below.
      for (let i = 0; i < bays; i++) {
        for (let j = 0; j < bays; j++) {
          b.add(
            box(bay / 2, slabHalf, bay / 2),
            ctx.material,
            new Vector3(
              (i - bays / 2 + 0.5) * bay,
              base + storey - slabHalf,
              (j - bays / 2 + 0.5) * bay,
            ),
            undefined,
            { name: 'Forjado' },
          );
        }
      }
    }

    b.weld(0.35);
    return b.parts;
  },
});

export const bridge = definePrefab({
  id: 'bridge',
  label: 'Puente',
  description: 'Tablero sobre pilas. Carga un vano de más y comprueba dónde cede primero.',
  category: 'estructura',
  footprint: { x: 20, y: 5, z: 3 },
  icon: 'M2 14h20M4 14v6M12 14v6M20 14v6M2 10c5-5 15-5 20 0',
  honoursMaterial: true,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const spans = Math.max(2, Math.round(4 * ctx.scale));
    const spanLength = 5;
    const deckY = 3.2;
    const half = 1.2;

    for (let i = 0; i <= spans; i++) {
      const x = (i - spans / 2) * spanLength;
      const pierEnds = i === 0 || i === spans;
      b.add(
        box(0.45, deckY / 2, 0.6),
        pierEnds ? 'concrete' : ctx.material,
        new Vector3(x, deckY / 2, 0),
        undefined,
        { isStatic: pierEnds, name: 'Pila' },
      );
    }
    for (let i = 0; i < spans; i++) {
      const x = (i - spans / 2 + 0.5) * spanLength;
      const segments = 4;
      for (let s = 0; s < segments; s++) {
        b.add(
          box(spanLength / segments / 2, 0.16, half),
          ctx.material,
          new Vector3(x + (s - (segments - 1) / 2) * (spanLength / segments), deckY + 0.16, 0),
          undefined,
          { name: 'Tablero' },
        );
      }
    }
    b.weld(0.3);
    return b.parts;
  },
});

export const dominoes = definePrefab({
  id: 'dominoes',
  label: 'Dominó',
  description: 'Una hilera en curva. Nada las conecta: la cadena es transferencia de momento y nada más.',
  category: 'experimento',
  footprint: { x: 14, y: 1, z: 6 },
  icon: 'M5 6v12M9 6v12M13 6v12M17 6v12',
  honoursMaterial: true,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const count = Math.max(6, Math.round(26 * ctx.scale));
    const spacing = 0.52;
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const angle = t * Math.PI * 1.1;
      const radius = 4.5;
      b.add(
        box(0.05, 0.45, 0.24),
        ctx.material,
        new Vector3(Math.sin(angle) * radius, 0.45, Math.cos(angle) * radius - radius),
        new Euler(0, -angle, 0),
        { name: 'Ficha' },
      );
      void spacing;
    }
    // Deliberately not welded: the chain reaction is the point.
    return b.parts;
  },
});

export const pyramid = definePrefab({
  id: 'pyramid',
  label: 'Pirámide',
  description: 'Escalonada y muy estable. Un buen suelo de referencia para medir la potencia de cualquier fenómeno.',
  category: 'estructura',
  footprint: { x: 8, y: 5, z: 8 },
  icon: 'M12 3L2 21h20z M7.5 12h9M5 16.5h14',
  honoursMaterial: true,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const levels = Math.max(3, Math.round(6 * ctx.scale));
    const half = 0.4;
    for (let level = 0; level < levels; level++) {
      const n = levels - level;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          b.add(
            box(half, half, half),
            ctx.material,
            new Vector3(
              (i - (n - 1) / 2) * half * 2,
              half + level * half * 2,
              (j - (n - 1) / 2) * half * 2,
            ),
            undefined,
            { isStatic: level === 0 },
          );
        }
      }
    }
    b.weld();
    return b.parts;
  },
});

export const colonnade = definePrefab({
  id: 'colonnade',
  label: 'Columnata',
  description: 'Fustes de tambores con arquitrabe. Los tambores no están pegados: se sostienen por rozamiento.',
  category: 'estructura',
  footprint: { x: 14, y: 5, z: 2 },
  icon: 'M4 20V8M10 20V8M16 20V8M2 8h16M2 20h16M4 4h12',
  honoursMaterial: true,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const columns = Math.max(3, Math.round(5 * ctx.scale));
    const drums = 6;
    const spacing = 2.6;
    const drumH = 0.35;
    const tops = [];

    for (let c = 0; c < columns; c++) {
      const x = (c - (columns - 1) / 2) * spacing;
      for (let d = 0; d < drums; d++) {
        const part = b.add(
          cylinder(drumH, 0.34),
          ctx.material,
          new Vector3(x, drumH + d * drumH * 2, 0),
          undefined,
          { isStatic: d === 0, name: 'Tambor' },
        );
        if (d === drums - 1) tops.push({ x, y: drumH * 2 * drums, part });
      }
    }
    for (let i = 0; i < tops.length - 1; i++) {
      const a = tops[i]!;
      const c = tops[i + 1]!;
      b.add(
        box(spacing / 2, 0.24, 0.4),
        ctx.material,
        new Vector3((a.x + c.x) / 2, a.y + 0.24, 0),
        undefined,
        { name: 'Arquitrabe' },
      );
    }
    // Dry-stone joints: welded, but with stone's own cohesion and nothing
    // more. It stands, and it comes apart drum by drum rather than shattering,
    // which is exactly how this kind of structure really fails.
    b.weld(0.08);
    return b.parts;
  },
});

export const crates = definePrefab({
  id: 'crates',
  label: 'Cajas',
  description: 'Un apilado desordenado de cajas de madera. Material fungible para cualquier prueba.',
  category: 'experimento',
  footprint: { x: 4, y: 3, z: 4 },
  icon: 'M3 8h8v8H3zM13 8h8v8h-8zM8 3h8v5H8z',
  honoursMaterial: true,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const layers = Math.max(2, Math.round(4 * ctx.scale));
    const half = 0.4;
    for (let y = 0; y < layers; y++) {
      const n = Math.max(1, layers - y);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          b.add(
            box(half, half, half),
            ctx.material,
            new Vector3(
              (i - (n - 1) / 2) * half * 2.05 + ctx.rng.range(-0.03, 0.03),
              half + y * half * 2.02,
              (j - (n - 1) / 2) * half * 2.05 + ctx.rng.range(-0.03, 0.03),
            ),
            new Euler(0, ctx.rng.range(-0.08, 0.08), 0),
            { name: 'Caja' },
          );
        }
      }
    }
    return b.parts;
  },
});

export const ramp = definePrefab({
  id: 'ramp',
  label: 'Rampa',
  description: 'Plano inclinado fijo. Para convertir gravedad en velocidad sin depender de ningún fenómeno.',
  category: 'terreno',
  footprint: { x: 8, y: 3, z: 5 },
  icon: 'M3 20h18L3 8z',
  honoursMaterial: false,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const length = 9 * ctx.scale;
    const angle = 0.42;
    b.add(
      box(length / 2, 0.18, 2.5),
      'concrete',
      new Vector3(0, (Math.sin(angle) * length) / 2, 0),
      new Euler(0, 0, angle),
      { isStatic: true, name: 'Rampa' },
    );
    return b.parts;
  },
});
