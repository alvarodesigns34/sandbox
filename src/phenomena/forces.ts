import { Vector3 } from 'three';
import { definePhenomenon, param } from './Phenomenon.ts';
import { sphere } from '@/sim/shapes.ts';

export const singularity = definePhenomenon({
  id: 'singularity',
  label: 'Singularidad',
  description:
    'Un pozo gravitatorio puntual con caída cuadrática. Atrae por masa, así que el mundo entero cae hacia el mismo sitio a la vez.',
  aim: 'point',
  icon: 'M12 12m-3 0a3 3 0 106 0a3 3 0 10-6 0M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8l2 2m0-12l-2 2m-8 8l-2 2',
  params: [
    { key: 'mass', label: 'Masa', min: 1e5, max: 5e7, step: 1e5, value: 6e6, unit: 'kg' },
    { key: 'radius', label: 'Alcance', min: 5, max: 120, step: 1, value: 45, unit: 'm' },
    { key: 'duration', label: 'Duración', min: 1, max: 120, step: 1, value: 12, unit: 's' },
  ],
  trigger(ctx) {
    const mass = param(ctx, singularity, 'mass');
    const radius = param(ctx, singularity, 'radius');
    const duration = param(ctx, singularity, 'duration');
    const centre = ctx.point.clone();
    const pull = new Vector3();
    const G = 6.674e-11;

    ctx.fields.add({
      kind: 'singularity',
      label: 'Singularidad',
      ttl: duration,
      origin: centre,
      radius,
      apply(entity) {
        const p = entity.body.translation();
        pull.set(centre.x - p.x, centre.y - p.y, centre.z - p.z);
        // Clamp the distance: real inverse-square goes to infinity at zero and
        // would fling anything that reaches the centre out of the universe.
        const d = Math.max(pull.length(), 1.2);
        pull.divideScalar(d);
        pull.multiplyScalar((G * mass * entity.mass) / (d * d));
        entity.body.addForce(pull, true);
      },
    });
  },
});

export const earthquake = definePhenomenon({
  id: 'earthquake',
  label: 'Terremoto',
  description:
    'Aceleración del terreno en dos frecuencias. No empuja los objetos: sacude el suelo bajo ellos, y lo que se cae se cae por inercia.',
  aim: 'global',
  icon: 'M2 12h3l2-6 3 12 3-16 3 14 2-4h4',
  params: [
    { key: 'magnitude', label: 'Aceleración', min: 0.2, max: 14, step: 0.1, value: 4.5, unit: 'm/s²' },
    { key: 'duration', label: 'Duración', min: 1, max: 60, step: 1, value: 12, unit: 's' },
    { key: 'frequency', label: 'Frecuencia', min: 0.3, max: 8, step: 0.1, value: 1.9, unit: 'Hz' },
  ],
  trigger(ctx) {
    const magnitude = param(ctx, earthquake, 'magnitude');
    const duration = param(ctx, earthquake, 'duration');
    const frequency = param(ctx, earthquake, 'frequency');
    const force = new Vector3();
    const axis = new Vector3(Math.cos(ctx.rng.next() * 6.28), 0, Math.sin(ctx.rng.next() * 6.28));

    ctx.fields.add({
      kind: 'earthquake',
      label: 'Terremoto',
      ttl: duration,
      radius: Infinity,
      apply(entity, fieldCtx) {
        const t = fieldCtx.age;
        // Two components: a slow surface wave and a faster body wave. A single
        // sine reads as a machine; the beat between two reads as ground.
        const envelope = Math.min(1, t * 2) * Math.min(1, (duration - t) * 0.8);
        const a =
          Math.sin(t * frequency * 6.2832) * 0.7 +
          Math.sin(t * frequency * 2.7 * 6.2832 + 1.1) * 0.3;
        // Shaking is transmitted through contact, so it fades with height:
        // something in mid-air feels nothing.
        const p = entity.body.translation();
        const coupling = 1 / (1 + Math.max(0, p.y) * 0.06);
        const amplitude = magnitude * a * envelope * coupling * entity.mass;
        force.set(axis.x * amplitude, Math.abs(a) * amplitude * 0.18, axis.z * amplitude);
        entity.body.addForce(force, true);
      },
    });
  },
});

export const impactor = definePhenomenon({
  id: 'impactor',
  label: 'Meteorito',
  description:
    'Lanza un cuerpo denso a alta velocidad contra el punto señalado. Todo lo que pasa después es consecuencia de su energía cinética.',
  aim: 'point',
  icon: 'M20 4L9 15m11-11l-3 9-3-3-3 9M4 20l3-3',
  params: [
    { key: 'radius', label: 'Tamaño', min: 0.3, max: 8, step: 0.1, value: 1.6, unit: 'm' },
    { key: 'speed', label: 'Velocidad', min: 20, max: 600, step: 10, value: 160, unit: 'm/s' },
    { key: 'angle', label: 'Inclinación', min: 10, max: 90, step: 5, value: 55, unit: '°' },
  ],
  trigger(ctx) {
    const radius = param(ctx, impactor, 'radius');
    const speed = param(ctx, impactor, 'speed');
    const angle = (param(ctx, impactor, 'angle') * Math.PI) / 180;

    // Come in along the camera's heading so the strike arrives from where the
    // user is looking, which makes aiming predictable.
    const heading = ctx.direction.clone().setY(0);
    if (heading.lengthSq() < 1e-4) heading.set(1, 0, 0);
    heading.normalize();

    const direction = new Vector3(
      heading.x * Math.cos(angle),
      -Math.sin(angle),
      heading.z * Math.cos(angle),
    ).normalize();

    const standoff = 90;
    const origin = ctx.point.clone().addScaledVector(direction, -standoff);

    ctx.sim.spawn({
      shape: sphere(radius),
      material: 'stone',
      position: origin,
      name: 'Meteorito',
      linvel: direction.multiplyScalar(speed),
      // Continuous collision detection: at these speeds a body would otherwise
      // tunnel straight through a wall between two steps.
      ccd: true,
      tags: ['projectile'],
    });
  },
});
