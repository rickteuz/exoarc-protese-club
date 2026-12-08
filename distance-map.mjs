import * as THREE from './vendor/three/build/three.module.js';
import { createSurfaceProjector } from './surface-projector.mjs?v=4';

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
 * Returns true when a point belongs to a deliberately exempted support sleeve
 * around a fixation screw. The exemption is local and axial: it never turns
 * off the gingiva check for the rest of the bar.
 */
export function pointInExemptRegion(point, regions = [], radialMarginMm = .08, translation = [0, 0, 0]) {
  if (!point || !Array.isArray(regions) || !regions.length) return false;
  const px = Number(point[0]), py = Number(point[1]), pz = Number(point[2]);
  if (![px, py, pz].every(Number.isFinite)) return false;
  for (const region of regions) {
    const base = region?.basePosition, top = region?.topPosition;
    if (!Array.isArray(base) || !Array.isArray(top) || base.length !== 3 || top.length !== 3) continue;
    const axis = [top[0] - base[0], top[1] - base[1], top[2] - base[2]];
    const axisLength = Math.hypot(...axis);
    if (!Number.isFinite(axisLength) || axisLength < 1e-6) continue;
    const ux = axis[0] / axisLength, uy = axis[1] / axisLength, uz = axis[2] / axisLength;
    const dx = px - base[0] - translation[0], dy = py - base[1] - translation[1], dz = pz - base[2] - translation[2];
    const axial = dx * ux + dy * uy + dz * uz;
    const endTolerance = Math.max(.12, Number(region.endToleranceMm) || 0);
    if (axial < -endTolerance || axial > axisLength + endTolerance) continue;
    const rx = dx - ux * axial, ry = dy - uy * axial, rz = dz - uz * axial;
    const radius = Number(region.outerRadiusMm);
    if (!Number.isFinite(radius) || radius <= 0) continue;
    if (rx * rx + ry * ry + rz * rz <= (radius + radialMarginMm) ** 2) return true;
  }
  return false;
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
  legacyVertexNormals = null,
  exemptRegions = []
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
  const stride = Math.max(1, Math.ceil(surfaceCount / 4000));
  const [tx, ty, tz] = translation;
  const hasNormals = Boolean(vertexNormals && vertexNormals.length >= vertexCount * 3);
  const exemptions = Array.isArray(exemptRegions) ? exemptRegions : [];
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

    if (pointInExemptRegion([vx, vy, vz], exemptions, .35, translation)) {
      effectiveValues[vi] = Infinity;
      if (hasNormals) {
        surfaceNormalsPerVert[vi * 3] = 0;
        surfaceNormalsPerVert[vi * 3 + 1] = 1;
        surfaceNormalsPerVert[vi * 3 + 2] = 0;
      }
      continue;
    }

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
      let bestLatSq = 1.25;
      let matched = false;
      let matchedDist = evalDist;
      for (let ti = 0; ti < tissueIndices.length; ti += tissueStride) {
        const ui = tissueIndices[ti];
        const dx = vx - (vertices[ui * 3] + tx);
        const dy = vy - (vertices[ui * 3 + 1] + ty);
        const dz = vz - (vertices[ui * 3 + 2] + tz);
        const axial = dx * nx + dy * ny + dz * nz;
        if (axial <= 0.15 || axial > 3.0) continue;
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
