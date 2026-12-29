/**
 * Browser-safe core entry (BM13): the pure document engine — operations, presets, catalogues,
 * captions, audio FX, commands, film length, history, merge, registry and the pure importers —
 * with no `node:` imports. The web build of the editor aliases `@xuemint/core` to this module.
 */
export * from './apply.js';
export * from './ops/index.js';
export * from './presets.js';
export * from './motion-catalogue.js';
export * from './text-catalogue.js';
export * from './text-fx-catalogue.js';
export * from './vfx-catalogue.js';
export * from './captions.js';
export * from './audio-fx.js';
export * from './commands.js';
export * from './film.js';
export * from './history.js';
export * from './merge.js';
export * from './registry.js';
export * from './interop.js';
export * from './interop-import.js';
export * from './aep.js';
export * from './blender.js';
export * from './cfb.js';
export * from './figma.js';
export * from './omf.js';
export * from './aaf-dictionary.js';
