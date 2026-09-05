import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { Entity, EntityId, Simulation } from '@/sim/Simulation.ts';

export interface WheelRef {
  entity: Entity;
  joint: RAPIER.RevoluteImpulseJoint;
  driven: boolean;
  steered: boolean;
}

export interface VehicleConfig {
  /** Maximum wheel angular velocity, rad/s. */
  topSpeed: number;
  /** Motor torque available at the wheels, N·m. */
  torque: number;
  /** Yaw authority, N·m per unit of steering input. */
  steerTorque: number;
  /** Braking torque, N·m. */
  brakeTorque: number;
}

export interface Vehicle {
  chassis: Entity;
  wheels: WheelRef[];
  config: VehicleConfig;
}

export interface DriveInput {
  throttle: number;
  steer: number;
  brake: number;
}

/**
 * Drives whatever the user is currently sitting in.
 *
 * The vehicle is not scripted movement: the wheels are real bodies on real
 * hinges, the motors spin them, and everything after that — grip, weight
 * transfer, rolling over, losing a wheel in a crash — is the solver's doing.
 * That is why a car here can be damaged into uselessness rather than switching
 * to a "broken" state.
 */
export class VehicleSystem {
  readonly vehicles = new Map<EntityId, Vehicle>();
  active: EntityId | null = null;
  readonly input: DriveInput = { throttle: 0, steer: 0, brake: 0 };

  constructor(private readonly sim: Simulation) {
    sim.preStep.push(() => this.update());
    sim.events.on('entity:removed', (entity) => {
      if (this.vehicles.has(entity.id)) this.unregister(entity.id);
      // A wheel torn off stops being driven, but the car keeps going on three.
      for (const vehicle of this.vehicles.values()) {
        const index = vehicle.wheels.findIndex((w) => w.entity.id === entity.id);
        if (index >= 0) vehicle.wheels.splice(index, 1);
      }
    });
  }

  register(vehicle: Vehicle): void {
    this.vehicles.set(vehicle.chassis.id, vehicle);
    vehicle.chassis.tags.add('vehicle');
    if (this.active === null) this.active = vehicle.chassis.id;
  }

  unregister(id: EntityId): void {
    this.vehicles.delete(id);
    if (this.active === id) this.active = this.vehicles.keys().next().value ?? null;
  }

  /** The vehicle a given entity belongs to, chassis or wheel. */
  vehicleOf(id: EntityId): Vehicle | null {
    const direct = this.vehicles.get(id);
    if (direct) return direct;
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.wheels.some((w) => w.entity.id === id)) return vehicle;
    }
    return null;
  }

  private readonly torque = new Vector3();
  private readonly forward = new Vector3();
  private readonly quat = new Quaternion();

  private update(): void {
    if (this.active === null) return;
    const vehicle = this.vehicles.get(this.active);
    if (!vehicle || !this.sim.entities.has(vehicle.chassis.id)) {
      this.active = null;
      return;
    }

    const { throttle, steer, brake } = this.input;
    const { config } = vehicle;

    for (const wheel of vehicle.wheels) {
      if (!this.sim.entities.has(wheel.entity.id)) continue;
      if (brake > 0) {
        wheel.joint.configureMotorVelocity(0, config.brakeTorque);
      } else if (wheel.driven && throttle !== 0) {
        wheel.joint.configureMotorVelocity(-throttle * config.topSpeed, config.torque);
      } else {
        // Free-wheeling with a trace of engine braking.
        wheel.joint.configureMotorVelocity(0, config.torque * 0.02);
      }
      wheel.entity.body.wakeUp();
    }

    if (steer !== 0) {
      const body = vehicle.chassis.body;
      const r = body.rotation();
      this.quat.set(r.x, r.y, r.z, r.w);
      this.forward.set(1, 0, 0).applyQuaternion(this.quat);
      const v = body.linvel();
      const speed = this.forward.x * v.x + this.forward.y * v.y + this.forward.z * v.z;

      // Steering authority grows with speed and saturates: a stationary car
      // should not be able to pirouette on the spot.
      const authority = Math.tanh(Math.abs(speed) / 6) * Math.sign(speed || 1);
      this.torque.set(0, -steer * config.steerTorque * authority, 0);
      body.addTorque(this.torque, true);
    }
  }
}
