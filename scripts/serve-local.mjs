import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mimeTypes = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'], ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'], ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.glb', 'model/gltf-binary'], ['.wasm', 'application/wasm'],
]);
const port = Number(process.env.PORT || 4175);

createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname); }
  catch { response.writeHead(400).end('Bad request'); return; }
  if (pathname === '/') pathname = '/index.html';
  const target = path.resolve(projectRoot, `.${pathname}`);
  if (target !== projectRoot && !target.startsWith(`${projectRoot}${path.sep}`)) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  const relative = path.relative(projectRoot, target).split(path.sep).filter(Boolean);
  const normalized = relative.map((part) => part.toLowerCase());
  const blockedDirectory = normalized.some((part) => part.startsWith('.') || part.startsWith('_tmp') || ['cloudflare', 'supabase', 'scripts', 'tests', 'test', 'node_modules'].includes(part));
  const internalArtifact = normalized.some((part) => part === 'package.json' || part === 'package-lock.json' || part === 'pnpm-lock.yaml' || part.endsWith('.map') || part.endsWith('.sql'));
  const privateSource = normalized.some((part) => ['portal-app.js', 'editor-case.js', 'serve-local.mjs'].includes(part));
  const clinicalFile = /\.(stl|dcm|dicom|r3d|blend|zip)$/i.test(target);
  const normalizedPath = normalized.join('/');
  const allowedThreeDependency = normalizedPath === 'geometry-deps/node_modules/three/build/three.module.js'
    || (normalized[0] === 'geometry-deps' && normalized[1] === 'node_modules' && normalized[2] === 'three'
      && normalized[3] === 'examples' && normalized[4] === 'jsm' && normalized.at(-1).endsWith('.js'));
  const allowedDicomDependencies = normalized.at(-1).endsWith('.js')
    && (normalizedPath.startsWith('geometry-deps/node_modules/dicom-parser/')
      || normalizedPath.startsWith('geometry-deps/node_modules/@zip.js/zip.js/')
      || normalizedPath.startsWith('geometry-deps/node_modules/@cornerstonejs/jpeg-lossless-decoder-js/'));
  const allowedGeometryDependency = allowedThreeDependency
    || allowedDicomDependencies
    || (normalized[0] === 'geometry-deps' && normalized[1] === 'node_modules' && normalized[2] === 'manifold-3d'
      && ['manifold.js', 'manifold.wasm'].includes(normalized.at(-1)));
  if (blockedDirectory && !allowedGeometryDependency || internalArtifact || privateSource || clinicalFile || normalized.some((part) => /^\.env/.test(part))) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('Not found');
    return;
  }
  try {
    const body = await readFile(target);
    response.writeHead(200, {
      'Content-Type': mimeTypes.get(path.extname(target).toLowerCase()) || 'application/octet-stream',
      'Content-Length': body.length,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cache-Control': 'no-store',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Exo Implant CAD disponível em http://127.0.0.1:${port}/`);
  console.log(`Central da clínica: http://127.0.0.1:${port}/portal.html`);
});
