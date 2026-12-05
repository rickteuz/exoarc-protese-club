export function alignSurfaceNormalsToPins(surface, points) {
  const count = Math.min(Math.floor((surface?.positions?.length || 0) / 3), Math.floor((surface?.normals?.length || 0) / 3));
  if (!count || !Array.isArray(points) || !points.length) return surface;
  const aligned = new Float32Array(surface.normals);
  for (let i = 0; i < count; i++) {
    const px = surface.positions[i * 3], py = surface.positions[i * 3 + 1], pz = surface.positions[i * 3 + 2];
    let bestSq = Infinity, bestPin = points[0];
    for (const pin of points) {
      const dx = px - pin.position[0], dy = py - pin.position[1], dz = pz - pin.position[2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestSq) { bestSq = d; bestPin = pin; }
    }
    const dot = aligned[i * 3] * bestPin.normal[0] + aligned[i * 3 + 1] * bestPin.normal[1] + aligned[i * 3 + 2] * bestPin.normal[2];
    // Só inverta quando a discordância for clara. Normais quase tangenciais
    // não têm confiança suficiente para decidir o lado da superfície.
    if (dot < -0.25) {
      aligned[i * 3] = -aligned[i * 3];
      aligned[i * 3 + 1] = -aligned[i * 3 + 1];
      aligned[i * 3 + 2] = -aligned[i * 3 + 2];
    }
  }
  return { ...surface, normals: aligned };
}

export function signedSurfaceClearance(vertices, surface, maxSamples = 1200, translation = [0, 0, 0], exemptRegions = []) {
  const count = Math.min(Math.floor((surface?.positions?.length || 0) / 3), Math.floor((surface?.normals?.length || 0) / 3));
  if (!count) return Infinity;
  const vertexCount = Math.floor(vertices.length / 3), stride = Math.max(1, Math.ceil(vertexCount / maxSamples)), surfaceStride = Math.max(1, Math.ceil(count / 1800));
  let minimum = Infinity;
  const projectTriangle = createSurfaceProjector(surface?.triangles);
  for (let vi = 0; vi < vertexCount; vi += stride) {
    const vx = vertices[vi * 3] + translation[0], vy = vertices[vi * 3 + 1] + translation[1], vz = vertices[vi * 3 + 2] + translation[2];
    if (pointInExemptRegion([vx, vy, vz], exemptRegions, .08, translation)) continue;
    let nearest = Infinity, index = 0;
    for (let si = 0; si < count; si += surfaceStride) {
      const dx = vx - surface.positions[si * 3], dy = vy - surface.positions[si * 3 + 1], dz = vz - surface.positions[si * 3 + 2], distance = dx * dx + dy * dy + dz * dz;
      if (distance < nearest) { nearest = distance; index = si; }
    }
    let sx=surface.positions[index*3],sy=surface.positions[index*3+1],sz=surface.positions[index*3+2],nx=surface.normals[index*3],ny=surface.normals[index*3+1],nz=surface.normals[index*3+2];
    if(projectTriangle){const hit=projectTriangle(new THREE.Vector3(vx,vy,vz),new THREE.Vector3(nx,ny,nz));sx=hit.point.x;sy=hit.point.y;sz=hit.point.z;nx=hit.normal.x;ny=hit.normal.y;nz=hit.normal.z;}
    const signed = (vx - sx) * nx + (vy - sy) * ny + (vz - sz) * nz;
    const distance = projectTriangle ? Math.hypot(vx - sx, vy - sy, vz - sz) : Math.abs(signed);
    minimum = Math.min(minimum, signed < -MAX_GINGIVA_PENETRATION_MM ? -distance : distance);
  }
  return minimum;
}
import { createSurfaceProjector } from './surface-projector.mjs?v=4';
import * as THREE from './vendor/three/build/three.module.js';
import { MAX_GINGIVA_PENETRATION_MM, pointInExemptRegion } from './distance-map.mjs?v=9';


