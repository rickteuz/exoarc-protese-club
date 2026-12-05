import * as THREE from './vendor/three/build/three.module.js';
import { interleaveMiniPillars } from './mini-pillar-route.mjs?v=2';

function toVec3(value) {
  return value instanceof THREE.Vector3 ? value.clone() : new THREE.Vector3(value[0], value[1], value[2]);
}

function normalizeArray(value) {
  const v = toVec3(value);
  if (v.lengthSq() < 1e-12) return [0, 1, 0];
  v.normalize();
  return [v.x, v.y, v.z];
}

/**
 * Computes the ordered route points for the live placement guide ribbon,
 * combining already placed screws/mini-pillars with the optional hovered ghost.
 */
export function buildPlacementGuideRoute({
  pins = [],
  miniPillars = [],
  ghost = null,
  offset = 0,
  thickness = 1.5,
  stepsPerSpan = 14,
} = {}) {
  const routePins = pins.map((p, index) => ({
    position: toVec3(p.position).toArray(),
    normal: normalizeArray(p.normal),
    role: p.role || 'fixation',
    id: p.id ?? index + 1,
  }));
  let routePillars = miniPillars
    .filter((p) => Array.isArray(p.position) && p.position.length === 3)
    .map((p) => ({
      id: p.id,
      position: toVec3(p.position).toArray(),
      normal: normalizeArray(p.normal || [0, 1, 0]),
      role: 'miniPillar',
    }));

  if (ghost && Array.isArray(ghost.position) && ghost.position.length === 3) {
    const entry = {
      id: ghost.replaceId ?? 9999,
      position: toVec3(ghost.position).toArray(),
      normal: normalizeArray(ghost.normal || [0, 1, 0]),
      role: ghost.kind === 'miniPillar' ? 'miniPillar' : 'fixation',
      isGhost: true,
    };
    if (ghost.kind === 'miniPillar') {
      if (ghost.replaceId != null) {
        routePillars = routePillars.filter((item) => item.id !== ghost.replaceId);
      }
      routePillars.push(entry);
    } else {
      routePins.push(entry);
    }
  }

  let ordered = [];
  if (routePins.length >= 2) {
    ordered = routePillars.length
      ? interleaveMiniPillars(routePins, routePillars).points
      : routePins;
  } else {
    ordered = [...routePins, ...routePillars];
  }

  if (ordered.length < 2) return null;

  const lift = Math.max(0, Number(offset) || 0) + Math.max(0.5, Number(thickness) || 1.5) * 0.5;
  const normals = ordered.map((item) => toVec3(item.normal).normalize());
  const centers = ordered.map((item, i) => toVec3(item.position).addScaledVector(normals[i], lift));

  // Filter near-duplicate consecutive points to prevent CatmullRom NaNs.
  const cleanCenters = [centers[0]];
  const cleanNormals = [normals[0]];
  for (let i = 1; i < centers.length; i += 1) {
    if (centers[i].distanceTo(cleanCenters[cleanCenters.length - 1]) >= 0.15) {
      cleanCenters.push(centers[i]);
      cleanNormals.push(normals[i]);
    }
  }
  if (cleanCenters.length < 2) return null;

  const curve = new THREE.CatmullRomCurve3(cleanCenters, false, 'centripetal');
  const totalSteps = Math.max(12, Math.min(220, (cleanCenters.length - 1) * stepsPerSpan));
  const samples = [];
  for (let s = 0; s <= totalSteps; s += 1) {
    const t = s / totalSteps;
    const scaled = t * (cleanCenters.length - 1);
    const seg = Math.min(cleanCenters.length - 2, Math.floor(scaled));
    const frac = scaled - seg;
    const normal = cleanNormals[seg].clone().lerp(cleanNormals[seg + 1], frac);
    if (normal.lengthSq() < 1e-6) normal.copy(cleanNormals[seg]);
    else normal.normalize();
    samples.push({
      point: curve.getPoint(t),
      normal,
    });
  }

  return {
    orderedCount: cleanCenters.length,
    centers: cleanCenters,
    normals: cleanNormals,
    samples,
  };
}

/**
 * Builds a lightweight 3D ribbon BufferGeometry following the preview route
 * with the configured bar width.
 */
export function buildPlacementGuideGeometry(route, width = 4) {
  if (!route || !route.samples || route.samples.length < 2) return null;
  const halfWidth = Math.max(0.8, (Number(width) || 4) * 0.5);
  const count = route.samples.length;
  const positions = new Float32Array(count * 2 * 3);
  const indices = [];
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const prevSide = new THREE.Vector3();

  for (let i = 0; i < count; i += 1) {
    const cur = route.samples[i];
    const prev = route.samples[Math.max(0, i - 1)];
    const next = route.samples[Math.min(count - 1, i + 1)];
    tangent.subVectors(next.point, prev.point);
    if (tangent.lengthSq() < 1e-10) tangent.set(1, 0, 0);
    else tangent.normalize();
    side.crossVectors(cur.normal, tangent);
    if (side.lengthSq() < 1e-6) {
      if (prevSide.lengthSq() > 0.5) side.copy(prevSide);
      else side.set(0, 0, 1);
    } else {
      side.normalize();
      if (i > 0 && side.dot(prevSide) < 0) side.negate();
    }
    prevSide.copy(side);

    const lx = cur.point.x - side.x * halfWidth;
    const ly = cur.point.y - side.y * halfWidth;
    const lz = cur.point.z - side.z * halfWidth;
    const rx = cur.point.x + side.x * halfWidth;
    const ry = cur.point.y + side.y * halfWidth;
    const rz = cur.point.z + side.z * halfWidth;

    const base = i * 6;
    positions[base] = lx;
    positions[base + 1] = ly;
    positions[base + 2] = lz;
    positions[base + 3] = rx;
    positions[base + 4] = ry;
    positions[base + 5] = rz;

    if (i < count - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
