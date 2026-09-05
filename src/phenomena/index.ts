/**
 * Importing this module is what puts the phenomena in the registry.
 * Adding one means writing a file and adding a line here — nothing else.
 */
export * from './Phenomenon.ts';
export { explosion, implosion } from './blast.ts';
export { gust, tornado, antigravity } from './atmosphere.ts';
export { singularity, earthquake, impactor } from './forces.ts';
