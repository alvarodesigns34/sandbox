import RAPIER from '@dimforge/rapier3d-compat';
import { Euler, Quaternion, Vector3 } from 'three';
import { Builder, definePrefab } from '@/content/Prefab.ts';
import { box, cylinder } from '@/sim/shapes.ts';
import type { WheelRef } from '@/sim/systems/VehicleSystem.ts';

/**
 * A drivable car, assembled the same way anything else is: bodies and joints.
 *
 * The wheels hang off real hinges with motors on them. Nothing about the
 * vehicle is a special case in the engine — which is precisely why it can be
 * crashed, torn apart, buried under a collapsing building, or thrown by an
 * explosion, and still behave correctly the whole way down.
 */
export const car = definePrefab({
  id: 'car',
  label: 'Coche',
  description:
    'Chasis y cuatro ruedas sobre bisagras motorizadas. Conducible con WASD. Se puede destrozar como cualquier otra cosa.',
  category: 'vehículo',
  footprint: { x: 4, y: 1.6, z: 2 },
  icon: 'M3 13l2-5h14l2 5v4h-3a2 2 0 10-4 0H10a2 2 0 10-4 0H3z',
  honoursMaterial: false,
  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const scale = Math.max(0.6, ctx.scale);

    const chassisHalf = new Vector3(1.15 * scale, 0.22 * scale, 0.62 * scale);
    const wheelRadius = 0.38 * scale;
    const wheelWidth = 0.16 * scale;
    const rideHeight = wheelRadius + 0.06 * scale;

    const chassis = b.add(
      box(chassisHalf.x, chassisHalf.y, chassisHalf.z),
      'steel',
      new Vector3(0, rideHeight + chassisHalf.y, 0),
      undefined,
      // A monocoque is mostly air. Solid steel at this size would be a ten
      // tonne block that no plausible engine could move and that would flatten
      // anything it touched.
      { name: 'Chasis', hollow: 0.09 },
    );

    // Cabin and bonnet, welded on. They can be knocked off in a crash.
    b.add(
      box(chassisHalf.x * 0.5, 0.3 * scale, chassisHalf.z * 0.86),
      'glass',
      new Vector3(-0.1 * scale, rideHeight + chassisHalf.y * 2 + 0.3 * scale, 0),
      undefined,
      { name: 'Cabina', hollow: 0.06 },
    );

    // Wheels sit entirely outside the chassis box. Overlapping colliders are
    // the classic way to build a car that detonates on creation: the solver
    // resolves the interpenetration with whatever force it takes, and it takes
    // a lot.
    const track = chassisHalf.z + wheelWidth + 0.03 * scale;
    const offsets: Array<{ x: number; z: number; driven: boolean; steered: boolean }> = [
      { x: 0.78 * scale, z: track, driven: false, steered: true },
      { x: 0.78 * scale, z: -track, driven: false, steered: true },
      { x: -0.78 * scale, z: track, driven: true, steered: false },
      { x: -0.78 * scale, z: -track, driven: true, steered: false },
    ];

    // Weld the bodywork together *before* the wheels exist. `weld` bonds every
    // pair of parts that touch, and a fixed joint between a wheel and the
    // chassis would quietly cancel the hinge it is supposed to turn on.
    b.weld(0.05);

    const wheels: WheelRef[] = [];
    const yawQuat = new Quaternion().setFromEuler(new Euler(0, ctx.yaw, 0));

    for (const offset of offsets) {
      const local = new Vector3(offset.x, rideHeight, offset.z);
      const wheel = ctx.sim.spawn({
        // A Rapier cylinder stands on Y; rolling it about X means rotating it.
        shape: cylinder(wheelWidth, wheelRadius),
        material: 'rubber',
        position: local.clone().applyQuaternion(yawQuat).add(ctx.origin),
        // -90° about Z sends the cylinder's local +Y (its axis of revolution)
        // to world +X, which is the axis the hinge below expects. Rotating the
        // other way points it at -X, and the joint then has to swing the wheel
        // through half a turn to satisfy itself.
        rotation: new Quaternion()
          .setFromEuler(new Euler(0, 0, -Math.PI / 2))
          .premultiply(yawQuat),
        name: 'Rueda',
        hollow: 0.16,
        tags: ['built', 'wheel'],
      });

      const params = RAPIER.JointData.revoluteWithAxes(
        { x: offset.x, y: rideHeight - (rideHeight + chassisHalf.y), z: offset.z },
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
      );
      const joint = ctx.sim.world.createImpulseJoint(
        params,
        chassis.body,
        wheel.body,
        true,
      ) as RAPIER.RevoluteImpulseJoint;
      // The hinge already fixes the wheel to the body; letting them also
      // collide adds nothing but jitter at the wheel arch.
      joint.setContactsEnabled(false);
      joint.configureMotorModel(RAPIER.MotorModel.AccelerationBased);

      wheels.push({ entity: wheel, joint, driven: offset.driven, steered: offset.steered });
      b.parts.push(wheel);
    }

    ctx.sim.get(chassis.id)?.data.set('vehicle', {
      chassis,
      wheels,
      config: {
        topSpeed: 52,
        torque: 900,
        steerTorque: 2600 * scale,
        brakeTorque: 1400,
      },
    });

    return b.parts;
  },
});
