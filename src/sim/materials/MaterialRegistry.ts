import { Registry } from '@/core/Registry.ts';

/**
 * A physical material.
 *
 * These numbers are the contract between "what a thing is" and "how it
 * behaves". Nothing in the sandbox is animated or scripted: a pane of glass
 * shatters and a rubber block bounces because their entries here differ, not
 * because either has special-case code. Adding a material is therefore adding
 * behaviour, and that is deliberate — it is the cheapest axis of growth.
 */
export interface MaterialDef {
  readonly id: string;
  readonly label: string;

  // ---- Bulk properties -------------------------------------------------
  /** kg/m³. Drives mass, and therefore momentum, inertia and stacking. */
  readonly density: number;
  readonly friction: number;
  readonly restitution: number;

  // ---- Failure ---------------------------------------------------------
  /**
   * Contact force, in newtons per kilogram of body mass, that the material
   * survives when it arrives as a *blow*. Below this nothing happens; above
   * it, damage accumulates. Expressed per kilogram so that a small brick and a
   * large brick behave like the same material rather than the small one being
   * invincible.
   */
  readonly impactStrength: number;
  /**
   * The same figure for a *sustained load* — something heavy resting on it.
   *
   * These are separate numbers because real materials separate them, and
   * brittle ones separate them enormously: glass shatters at a tap and carries
   * tonnes in compression. Collapsing the two into one strength forces a
   * choice between glass that cannot be broken and a glass wall that cannot
   * stand up, and both are wrong.
   */
  readonly loadStrength: number;
  /**
   * How many multiples of `impactStrength` of overload it takes to go from
   * pristine to destroyed. Low = brittle (glass), high = ductile (steel).
   */
  readonly absorption: number;
  /** Fragments produced when a piece of this material fails. */
  readonly shatterPieces: number;
  /**
   * 0 = fragments follow the impact (a clean break, like stone).
   * 1 = fragments cluster hard at the impact point (spidered glass).
   */
  readonly shatterFocus: number;
  /** Can this ever break? Rubber and the ground cannot. */
  readonly breakable: boolean;
  /** How strongly this material holds onto its neighbours in a structure. */
  readonly bondStrength: number;

  // ---- Appearance ------------------------------------------------------
  readonly color: number;
  readonly roughness: number;
  readonly metalness: number;
  readonly opacity: number;
  readonly emissive?: number;
}

export const materials = new Registry<MaterialDef>('material');

function define(def: MaterialDef): MaterialDef {
  return materials.add(def);
}

// The catalogue is ordered from "gives way easily" to "survives almost
// anything", which is also the order the material picker shows them in.

define({
  id: 'glass',
  label: 'Cristal',
  density: 2500,
  friction: 0.25,
  restitution: 0.08,
  impactStrength: 22,
  loadStrength: 900,
  absorption: 0.6,
  shatterPieces: 22,
  shatterFocus: 0.85,
  breakable: true,
  bondStrength: 0.35,
  color: 0x9fd4de,
  roughness: 0.06,
  metalness: 0,
  opacity: 0.28,
});

define({
  id: 'ice',
  label: 'Hielo',
  density: 917,
  friction: 0.04,
  restitution: 0.1,
  impactStrength: 30,
  loadStrength: 260,
  absorption: 0.9,
  shatterPieces: 16,
  shatterFocus: 0.6,
  breakable: true,
  bondStrength: 0.4,
  color: 0xc7e6f2,
  roughness: 0.12,
  metalness: 0,
  opacity: 0.55,
});

define({
  id: 'plaster',
  label: 'Yeso',
  density: 850,
  friction: 0.7,
  restitution: 0.02,
  impactStrength: 58,
  loadStrength: 220,
  absorption: 1.3,
  shatterPieces: 12,
  shatterFocus: 0.55,
  breakable: true,
  bondStrength: 0.5,
  color: 0xe8e2d6,
  roughness: 0.95,
  metalness: 0,
  opacity: 1,
});

define({
  id: 'terracotta',
  label: 'Cerámica',
  density: 1900,
  friction: 0.65,
  restitution: 0.05,
  impactStrength: 55,
  loadStrength: 520,
  absorption: 1.2,
  shatterPieces: 14,
  shatterFocus: 0.7,
  breakable: true,
  bondStrength: 0.6,
  color: 0xb4623c,
  roughness: 0.72,
  metalness: 0,
  opacity: 1,
});

define({
  id: 'brick',
  label: 'Ladrillo',
  density: 1900,
  friction: 0.8,
  restitution: 0.03,
  impactStrength: 85,
  loadStrength: 850,
  absorption: 1.8,
  shatterPieces: 9,
  shatterFocus: 0.45,
  breakable: true,
  bondStrength: 0.9,
  color: 0x9c4a35,
  roughness: 0.86,
  metalness: 0.02,
  opacity: 1,
});

define({
  id: 'wood',
  label: 'Madera',
  density: 620,
  friction: 0.55,
  restitution: 0.18,
  impactStrength: 95,
  loadStrength: 320,
  absorption: 2.2,
  shatterPieces: 7,
  shatterFocus: 0.3,
  breakable: true,
  bondStrength: 1.0,
  color: 0xa8763f,
  roughness: 0.68,
  metalness: 0,
  opacity: 1,
});

define({
  id: 'concrete',
  label: 'Hormigón',
  density: 2400,
  friction: 0.85,
  restitution: 0.02,
  impactStrength: 140,
  loadStrength: 1300,
  absorption: 2.6,
  shatterPieces: 11,
  shatterFocus: 0.4,
  breakable: true,
  bondStrength: 1.4,
  color: 0x8d8b86,
  roughness: 0.92,
  metalness: 0.03,
  opacity: 1,
});

define({
  id: 'stone',
  label: 'Piedra',
  density: 2700,
  friction: 0.9,
  restitution: 0.02,
  impactStrength: 210,
  loadStrength: 1600,
  absorption: 3.4,
  shatterPieces: 8,
  shatterFocus: 0.35,
  breakable: true,
  bondStrength: 1.6,
  color: 0x6f7278,
  roughness: 0.95,
  metalness: 0.02,
  opacity: 1,
});

define({
  id: 'plastic',
  label: 'Plástico',
  density: 1050,
  friction: 0.4,
  restitution: 0.35,
  impactStrength: 260,
  loadStrength: 420,
  absorption: 6,
  shatterPieces: 5,
  shatterFocus: 0.3,
  breakable: true,
  bondStrength: 1.1,
  color: 0xd8562f,
  roughness: 0.42,
  metalness: 0,
  opacity: 1,
});

define({
  id: 'steel',
  label: 'Acero',
  density: 7850,
  friction: 0.42,
  restitution: 0.22,
  impactStrength: 620,
  loadStrength: 3200,
  absorption: 9,
  shatterPieces: 5,
  shatterFocus: 0.25,
  breakable: true,
  bondStrength: 3.2,
  color: 0x8a929c,
  roughness: 0.34,
  metalness: 0.92,
  opacity: 1,
});

define({
  id: 'rubber',
  label: 'Goma',
  density: 1200,
  friction: 1.15,
  restitution: 0.82,
  impactStrength: 4000,
  loadStrength: 6000,
  absorption: 40,
  shatterPieces: 3,
  shatterFocus: 0.2,
  breakable: false,
  bondStrength: 2.0,
  color: 0x2e3138,
  roughness: 0.88,
  metalness: 0,
  opacity: 1,
});

define({
  id: 'bedrock',
  label: 'Roca madre',
  density: 3000,
  friction: 0.95,
  restitution: 0.01,
  impactStrength: 100000,
  loadStrength: 200000,
  absorption: 1000,
  shatterPieces: 0,
  shatterFocus: 0,
  breakable: false,
  bondStrength: 100,
  color: 0x74787e,
  roughness: 1,
  metalness: 0,
  opacity: 1,
});

export const DEFAULT_MATERIAL = 'concrete';

/** The order the material palette is presented in. */
export const materialOrder = [
  'glass',
  'ice',
  'plaster',
  'terracotta',
  'brick',
  'wood',
  'concrete',
  'stone',
  'plastic',
  'steel',
  'rubber',
] as const;
