import { cp, mkdir, rm } from 'node:fs/promises';

const threeSource = new URL('../geometry-deps/node_modules/three/', import.meta.url);
const threeTarget = new URL('../vendor/three/', import.meta.url);

await rm(threeTarget, { recursive: true, force: true });
await mkdir(new URL('build/', threeTarget), { recursive: true });
await mkdir(new URL('examples/jsm/', threeTarget), { recursive: true });
await cp(new URL('build/', threeSource), new URL('build/', threeTarget), { recursive: true });
await cp(new URL('examples/jsm/', threeSource), new URL('examples/jsm/', threeTarget), { recursive: true });

console.log('Three.js e módulos JSM preparados para publicação estática.');
