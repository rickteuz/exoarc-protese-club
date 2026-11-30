import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import { createSurfaceProjector } from './surface-projector.mjs?v=3';

const SAFE_RGB = [0.18, 0.78, 0.45];
const CONTACT_RGB = [0.94, 0.27, 0.27];
const NEUTRAL_RGB = [0.78, 0.76, 0.74];
// Só sinaliza invasão além da tolerância acordada para esta prévia.
export const MAX_GINGIVA_PENETRATION_MM = 0.05;

const projectorCache = new WeakMap();
function getProjector(triangles) {
  if (!triangles?.length) return null;
  let cached = projectorCache.get(triangles);
  if (cached === undefined) {
    cached = createSurfaceProjector(triangles);
    projectorCache.set(triangles, cached);
  }
  return cached;
}

/**
 * Computes per-vertex RGB clearance colors against a reference surface.
 * Uses exact triangle BVH distance when surface triangles are available, and
 * propagates local underside fit clearance onto top-facing vertices when
 * vertexNormals are provided.
 */
export function computeVertexDistanceMap(
  vertices,
  surface,
  translation = [0, 0, 0],
  vertexNormals = null,
  legacyVertexNormals = null
) {
  // Accept the previous (clearance, normals) call shape while ignoring its
  // obsolete minimum-clearance argument.
  if (typeof vertexNormals === 'number') vertexNormals = legacyVertexNormals;
  const vertexCount = Math.floor((vertices?.length || 0) / 3);
  const colors = new Float32Array(vertexCount * 3);
  const contactMask = new Uint8Array(vertexCount);
  const surfaceCount = Math.min(
    Math.floor((surface?.positions?.length || 0) / 3),
    Math.floor((surface?.normals?.length || 0) / 3)
  );

  if (!vertexCount || !surfaceCount) {
    for (let i = 0; i < vertexCount; i++) {
      colors.set(NEUTRAL_RGB, i * 3);
    }
    return { colors, contactMask, minDistanceMm: Infinity, worstPoint: null, counts: { safe: 0, caution: 0, contact: 0 } };
  }

  const projector = getProjector(surface?.triangles);
  const stride = Math.max(1, Math.ceil(surfaceCount / 1800));
  const [tx, ty, tz] = translation;
  const hasNormals = Boolean(vertexNormals && vertexNormals.length >= vertexCount * 3);
  const effectiveValues = new Float32Array(vertexCount);
  const surfaceNormalsPerVert = hasNormals ? new Float32Array(vertexCount * 3) : null;
  const isTopFacing = hasNormals ? new Uint8Array(vertexCount) : null;
  const tissueIndices = [];
  const pt = new THREE.Vector3();
  const refNormal = new THREE.Vector3();

  let minDistanceMm = Infinity;
  let worstPoint = null;
  let safe = 0;
  let contact = 0;

  for (let vi = 0; vi < vertexCount; vi++) {
    const vx = vertices[vi * 3] + tx;
    const vy = vertices[vi * 3 + 1] + ty;
    const vz = vertices[vi * 3 + 2] + tz;

    let nearestSq = Infinity;
    let nearestIndex = 0;
    for (let si = 0; si < surfaceCount; si += stride) {
      const dx = vx - surface.positions[si * 3];
      const dy = vy - surface.positions[si * 3 + 1];
      const dz = vz - surface.positions[si * 3 + 2];
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < nearestSq) {
        nearestSq = distSq;
        nearestIndex = si;
      }
    }

    let nx = surface.normals[nearestIndex * 3];
    let ny = surface.normals[nearestIndex * 3 + 1];
    let nz = surface.normals[nearestIndex * 3 + 2];
    let effective;

    if (projector) {
      const hit = projector(pt.set(vx, vy, vz), refNormal.set(nx, ny, nz));
      nx = hit.normal.x;
      ny = hit.normal.y;
      nz = hit.normal.z;
      const signedDot = (vx - hit.point.x) * nx + (vy - hit.point.y) * ny + (vz - hit.point.z) * nz;
      effective = signedDot < -MAX_GINGIVA_PENETRATION_MM ? -hit.distance : hit.distance;
    } else {
      const sx = surface.positions[nearestIndex * 3];
      const sy = surface.positions[nearestIndex * 3 + 1];
      const sz = surface.positions[nearestIndex * 3 + 2];
      const signedDot = (vx - sx) * nx + (vy - sy) * ny + (vz - sz) * nz;
      const dist = Math.sqrt(nearestSq);
      effective = signedDot < -MAX_GINGIVA_PENETRATION_MM ? -dist : dist;
    }

    effectiveValues[vi] = effective;
    if (effective < minDistanceMm) {
      minDistanceMm = effective;
      worstPoint = [vx, vy, vz];
    }

    if (hasNormals) {
      surfaceNormalsPerVert[vi * 3] = nx;
      surfaceNormalsPerVert[vi * 3 + 1] = ny;
      surfaceNormalsPerVert[vi * 3 + 2] = nz;
      const dotMesh = vertexNormals[vi * 3] * nx + vertexNormals[vi * 3 + 1] * ny + vertexNormals[vi * 3 + 2] * nz;
      if (dotMesh > 0.25) {
        isTopFacing[vi] = 1;
      } else {
        tissueIndices.push(vi);
      }
    }
  }

  const tissueStride = Math.max(1, Math.floor(tissueIndices.length / 900));
  for (let vi = 0; vi < vertexCount; vi++) {
    let evalDist = effectiveValues[vi];
    if (hasNormals && isTopFacing[vi] && tissueIndices.length) {
      const vx = vertices[vi * 3] + tx;
      const vy = vertices[vi * 3 + 1] + ty;
      const vz = vertices[vi * 3 + 2] + tz;
      const nx = surfaceNormalsPerVert[vi * 3];
      const ny = surfaceNormalsPerVert[vi * 3 + 1];
      const nz = surfaceNormalsPerVert[vi * 3 + 2];
      let bestLatSq = 2.25;
      let matched = false;
      let matchedDist = evalDist;
      for (let ti = 0; ti < tissueIndices.length; ti += tissueStride) {
        const ui = tissueIndices[ti];
        const dx = vx - (vertices[ui * 3] + tx);
        const dy = vy - (vertices[ui * 3 + 1] + ty);
        const dz = vz - (vertices[ui * 3 + 2] + tz);
        const axial = dx * nx + dy * ny + dz * nz;
        if (axial <= 0.15) continue;
        const latSq = dx * dx + dy * dy + dz * dz - axial * axial;
        if (latSq < bestLatSq) {
          bestLatSq = latSq;
          matched = true;
          matchedDist = effectiveValues[ui];
        }
      }
      if (matched) evalDist = matchedDist;
    }

    let rgb=SAFE_RGB;
    if (evalDist < -MAX_GINGIVA_PENETRATION_MM) {
      rgb=CONTACT_RGB;
      contactMask[vi]=1;
      contact++;
    } else {
      safe++;
    }
    colors.set(rgb, vi * 3);
  }

  return { colors, contactMask, minDistanceMm, worstPoint, counts: { safe, caution: 0, contact } };
}
