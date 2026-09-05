import { Vector3 } from 'three';
import { definePhenomenon, param } from './Phenomenon.ts';
import { applyDrag } from '@/sim/systems/ForceFieldSystem.ts';

const air = new Vector3();

export const gust = definePhenomenon({
  id: 'gust',
  label: 'Ráfaga',
  description:
    'Un frente de viento que barre el mundo entero. Actúa por arrastre aerodinámico, así que se lleva lo ligero y apenas mueve lo pesado.',
  aim: 'global',
  icon: 'M3 8h11a3 3 0 100-6M3 12h15a3 3 0 110 6M3 16h7',
  params: [
    { key: 'speed', label: 'Velocidad', min: 5, max: 120, step: 1, value: 38, unit: 'm/s' },
    { key: 'duration', label: 'Duración', min: 0.5, max: 20, step: 0.5, value: 5, unit: 's' },
  ],
  trigger(ctx) {
    const speed = param(ctx, gust, 'speed');
    const duration = param(ctx, gust, 'duration');
    const direction = ctx.direction.clone().setY(0);
    if (direction.lengthSq() < 1e-4) direction.set(1, 0, 0);
    direction.normalize();

    ctx.fields.add({
      kind: 'gust',
      label: 'Ráfaga',
      ttl: duration,
      radius: Infinity,
      apply(entity, fieldCtx) {
        // Gusts are not steady: the turbulence is what makes loose objects
        // tumble instead of sliding along a straight line.
        const t = fieldCtx.age;
        const turbulence = 0.75 + 0.25 * Math.sin(t * 7.3) * Math.cos(t * 2.1 + entity.id);
        air.copy(direction).multiplyScalar(speed * turbulence);
        air.y += Math.sin(t * 4.1 + entity.id * 0.7) * speed * 0.08;
        applyDrag(entity, air);
      },
    });
  },
});

export const tornado = definePhenomenon({
  id: 'tornado',
  label: 'Tornado',
  description:
    'Vórtice con succión hacia el eje y ascenso en el núcleo. Se desplaza solo, así que arrasa una franja del escenario en lugar de un círculo.',
  aim: 'point',
  icon: 'M4 4h16M6 8h12M8 12h8M10 16h5M12 20h2',
  params: [
    { key: 'strength', label: 'Intensidad', min: 10, max: 300, step: 5, value: 95, unit: 'm/s' },
    { key: 'radius', label: 'Radio', min: 3, max: 50, step: 1, value: 14, unit: 'm' },
    { key: 'duration', label: 'Duración', min: 2, max: 90, step: 1, value: 22, unit: 's' },
    { key: 'drift', label: 'Avance', min: 0, max: 20, step: 0.5, value: 3.5, unit: 'm/s' },
  ],
  trigger(ctx) {
    const strength = param(ctx, tornado, 'strength');
    const radius = param(ctx, tornado, 'radius');
    const duration = param(ctx, tornado, 'duration');
    const drift = param(ctx, tornado, 'drift');

    const centre = ctx.point.clone();
    centre.y = 0;
    const heading = ctx.direction.clone().setY(0);
    if (heading.lengthSq() < 1e-4) heading.set(1, 0, 0);
    heading.normalize();

    const radial = new Vector3();
    const flow = new Vector3();

    ctx.fields.add({
      kind: 'tornado',
      label: 'Tornado',
      ttl: duration,
      origin: centre,
      radius: radius * 2.2,
      apply(entity, fieldCtx) {
        // The funnel walks across the scene as it lives.
        centre.addScaledVector(heading, drift * fieldCtx.dt);

        const p = entity.body.translation();
        radial.set(p.x - centre.x, 0, p.z - centre.z);
        const distance = Math.max(radial.length(), 0.4);
        if (distance > radius * 2.2) return;
        radial.divideScalar(distance);

        // Tangential speed peaks at the wall of the funnel and decays outside
        // it, the way a real vortex does — the eye is comparatively calm.
        const wall = radius * 0.55;
        const profile =
          distance < wall ? distance / wall : Math.pow(wall / distance, 1.35);

        // Tangent = up x radial, giving the rotation.
        flow.set(-radial.z, 0, radial.x).multiplyScalar(strength * profile);
        // Inward suction plus lift in the core: this is what picks things up.
        flow.addScaledVector(radial, -strength * 0.28 * profile);
        flow.y += strength * 0.42 * profile * Math.max(0, 1 - p.y / (radius * 3));

        applyDrag(entity, flow, 1.15);
      },
    });
  },
});

export const antigravity = definePhenomenon({
  id: 'antigravity',
  label: 'Burbuja antigravedad',
  description: 'Un volumen donde la gravedad se invierte parcialmente. Todo lo que entra flota y se queda suspendido.',
  aim: 'point',
  icon: 'M12 20V4m0 0l-5 5m5-5l5 5M4 20h16',
  params: [
    { key: 'radius', label: 'Radio', min: 2, max: 40, step: 0.5, value: 10, unit: 'm' },
    { key: 'lift', label: 'Empuje', min: 0.2, max: 4, step: 0.1, value: 1.35, unit: '×g' },
    { key: 'duration', label: 'Duración', min: 1, max: 120, step: 1, value: 15, unit: 's' },
  ],
  trigger(ctx) {
    const radius = param(ctx, antigravity, 'radius');
    const lift = param(ctx, antigravity, 'lift');
    const duration = param(ctx, antigravity, 'duration');
    const centre = ctx.point.clone();
    const force = new Vector3();

    ctx.fields.add({
      kind: 'antigravity',
      label: 'Antigravedad',
      ttl: duration,
      origin: centre,
      radius,
      apply(entity, fieldCtx) {
        const p = entity.body.translation();
        const d = Math.hypot(p.x - centre.x, p.y - centre.y, p.z - centre.z);
        // Soft edge, so objects drift in and out instead of snapping.
        const falloff = 1 - Math.min(1, d / radius) ** 2;
        force.set(0, entity.mass * fieldCtx.sim.settings.gravity * lift * falloff, 0);
        entity.body.addForce(force, true);
      },
    });
  },
});
