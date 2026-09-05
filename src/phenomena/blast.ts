import { Vector3 } from 'three';
import { definePhenomenon, param, type PhenomenonContext, type PhenomenonDef } from './Phenomenon.ts';
import { applyDrag } from '@/sim/systems/ForceFieldSystem.ts';

const toEntity = new Vector3();
const impulse = new Vector3();

/**
 * Shared blast core, used by both the outward and inward variants.
 *
 * The model is the one that actually governs explosions: a blast delivers
 * *specific impulse* — newton-seconds per square metre — falling off with
 * distance. Multiplying by the object's exposed area and dividing by its mass
 * gives the velocity change, which is why a plank is thrown across the map and
 * a steel block barely shifts, without either being special-cased.
 *
 * Line of sight is checked per object. A wall between the charge and a crate
 * absorbs the blast, so blowing a hole in the wall first and then detonating
 * gives a visibly different result. That is the difference between a
 * simulation and an effect.
 */
function detonate(ctx: PhenomenonContext, def: PhenomenonDef, sign: 1 | -1): void {
  const power = param(ctx, def, 'power');
  const radius = param(ctx, def, 'radius');
  const lethality = param(ctx, def, 'damage');

  const { sim, damage } = ctx;
  const origin = ctx.point.clone();
  const affected = sim.queryRadius(origin, radius);

  // Nothing can be accelerated past the medium accelerating it. Specific
  // impulse divided by mass diverges for small fragments — area grows as the
  // square of size and mass as the cube — so without this a charge launches
  // its own debris at several hundred metres per second, which is not what a
  // demolition looks like and leaves half the rubble somewhere above the map.
  // The cap stands in for the blast front's own particle velocity, and it
  // scales with the charge rather than being a flat fudge.
  const particleSpeed = 12 * Math.sqrt(power / 1000);

  for (const entity of affected) {
    if (entity.isStatic && !entity.material.breakable) continue;

    const t = entity.body.translation();
    toEntity.set(t.x - origin.x, t.y - origin.y, t.z - origin.z);
    const distance = Math.max(toEntity.length(), entity.radius * 0.5, 0.05);
    if (distance > radius) continue;
    toEntity.divideScalar(distance);

    // Occlusion: how much of the blast actually reaches this body.
    const exposure = lineOfSight(ctx, origin, entity.id, toEntity, distance);
    if (exposure <= 0.02) continue;

    // Specific impulse falls off with distance, but nothing like as fast as
    // an inverse square: in the near field a real blast decays closer to 1/d
    // to 1/d^1.5, and using the textbook inverse square makes explosions that
    // are violent at the centre and inert two metres away.
    const core = Math.max(radius * 0.35, 0.5);
    const falloff = 1 / (1 + Math.pow(distance / core, 1.5));
    const area = entity.crossSection;
    // Two different quantities, and conflating them is a mistake worth
    // naming. The *overpressure* — specific impulse, newton-seconds per square
    // metre — is what damages: it does not care how heavy the thing it is
    // pressing on happens to be. The *impulse* is what throws, and only that
    // is subject to the particle-velocity ceiling. Capping both would mean a
    // charge that cannot throw a slab also cannot crack it, which is the
    // opposite of how blasts work on heavy structures.
    const overpressure = power * falloff * exposure;
    const magnitude = Math.min(overpressure * area, entity.mass * particleSpeed);

    if (!entity.isStatic) {
      impulse.copy(toEntity).multiplyScalar(magnitude * sign);
      entity.body.applyImpulseAtPoint(
        impulse,
        { x: t.x - toEntity.x * entity.radius * 0.5, y: t.y - toEntity.y * entity.radius * 0.5, z: t.z - toEntity.z * entity.radius * 0.5 },
        true,
      );
    }

    // Overpressure damage, measured against what the material can take. The
    // constant is the one free parameter in this model: it sets how a given
    // charge compares to a given material, and it is tuned so that a default
    // charge shatters brick at close range and only cracks concrete — which is
    // the distinction the whole material catalogue exists to express.
    const resistance = entity.material.impactStrength * entity.material.absorption * 30;
    const hurt = ((overpressure / resistance) * lethality) / 100;
    if (hurt > 0.001) {
      const contact = new Vector3(
        t.x - toEntity.x * entity.radius,
        t.y - toEntity.y * entity.radius,
        t.z - toEntity.z * entity.radius,
      );
      damage.inflict(entity, hurt, contact, overpressure * area);
    }
  }

  // A short pressure wave follows the impulse, so loose debris keeps moving
  // outward for a moment instead of stopping the instant the impulse ends.
  //
  // The wave is moving *air*, so its speed is the blast's particle velocity —
  // the same figure that caps the impulse above. Scaling it off the charge
  // energy instead, as an air speed of `power × something`, produces a wind of
  // a thousand metres per second for a large charge; drag is quadratic, so
  // that does not merely push debris, it fires it out of the world and leaves
  // the rubble in orbit for the rest of the session.
  const wind = new Vector3();
  const waveLife = 0.45;
  ctx.fields.add({
    kind: 'blast-wave',
    label: 'Onda expansiva',
    ttl: waveLife,
    origin,
    radius,
    apply(entity, fieldCtx) {
      const p = entity.body.translation();
      wind.set(p.x - origin.x, p.y - origin.y, p.z - origin.z);
      const d = Math.max(wind.length(), 0.2);
      wind.divideScalar(d);
      const decay = (1 - fieldCtx.age / waveLife) / (1 + d * 0.25);
      wind.multiplyScalar(sign * particleSpeed * decay);
      applyDrag(entity, wind, 1.2);
    },
  });
}

/**
 * Fraction of the blast that reaches a body, from 0 (fully shielded) to 1.
 * A single ray is enough: partial shadowing is not worth the cost of the
 * multi-ray sampling it would take to resolve it.
 */
function lineOfSight(
  ctx: PhenomenonContext,
  origin: Vector3,
  targetId: number,
  direction: Vector3,
  distance: number,
): number {
  const hit = ctx.sim.raycast(origin, direction, distance);
  if (!hit || !hit.entity || hit.entity.id === targetId) return 1;
  // Something is in the way. Dense obstructions shield more than light ones.
  const blocker = hit.entity;
  const shielding = Math.min(0.92, blocker.material.density / 3200);
  return 1 - shielding;
}

export const explosion = definePhenomenon({
  id: 'explosion',
  label: 'Explosión',
  description:
    'Carga puntual. Reparte impulso específico con caída cuadrática y comprueba línea de visión: lo que esté detrás de un muro recibe menos.',
  aim: 'point',
  icon: 'M12 2l2.2 5.6L20 6l-3 5 3 5-5.8-1.6L12 20l-2.2-5.6L4 16l3-5-3-5 5.8 1.6z',
  params: [
    { key: 'power', label: 'Potencia', min: 200, max: 30000, step: 100, value: 9000, unit: 'N·s/m²' },
    { key: 'radius', label: 'Radio', min: 2, max: 60, step: 0.5, value: 12, unit: 'm' },
    { key: 'damage', label: 'Letalidad', min: 0, max: 300, step: 5, value: 100, unit: '%' },
  ],
  trigger(ctx) {
    detonate(ctx, explosion, 1);
  },
});

export const implosion = definePhenomenon({
  id: 'implosion',
  label: 'Implosión',
  description: 'La misma física con el signo invertido: todo es arrastrado hacia el punto y colapsa sobre sí mismo.',
  aim: 'point',
  icon: 'M12 3v6m0 6v6M3 12h6m6 0h6M6.5 6.5l3 3m5 5l3 3m0-11l-3 3m-5 5l-3 3',
  params: [
    { key: 'power', label: 'Potencia', min: 200, max: 30000, step: 100, value: 6000, unit: 'N·s/m²' },
    { key: 'radius', label: 'Radio', min: 2, max: 60, step: 0.5, value: 14, unit: 'm' },
    { key: 'damage', label: 'Letalidad', min: 0, max: 300, step: 5, value: 40, unit: '%' },
  ],
  trigger(ctx) {
    detonate(ctx, implosion, -1);
  },
});
