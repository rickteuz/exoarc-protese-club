import * as THREE from './vendor/three/build/three.module.js';

export const REALISTIC_STL_PROFILES = Object.freeze({
  gingiva: {
    color: 0xd1747a,
    metalness: 0,
    roughness: 0.44,
    clearcoat: 0.36,
    clearcoatRoughness: 0.22,
    sheen: 0.28,
    sheenColor: 0xffb8b4,
    bumpScale: 0.085,
    envMapIntensity: 0.55,
    uvScaleMm: 12,
  },
  bone: {
    color: 0xdcc39b,
    metalness: 0,
    roughness: 0.72,
    clearcoat: 0.08,
    clearcoatRoughness: 0.48,
    sheen: 0.1,
    sheenColor: 0xf7e4c4,
    bumpScale: 0.16,
    envMapIntensity: 0.45,
    uvScaleMm: 16,
  },
  prosthesis: {
    color: 0xede7db,
    metalness: 0.02,
    roughness: 0.24,
    clearcoat: 0.72,
    clearcoatRoughness: 0.14,
    sheen: 0.08,
    sheenColor: 0xfffaf0,
    bumpScale: 0.03,
    envMapIntensity: 1.0,
    uvScaleMm: 14,
  },
  fasteners: {
    color: 0x2c68c9,
    metalness: 0.88,
    roughness: 0.22,
    clearcoat: 0.45,
    clearcoatRoughness: 0.14,
    sheen: 0,
    sheenColor: 0xffffff,
    bumpScale: 0.03,
    envMapIntensity: 1.45,
    uvScaleMm: 8,
  },
  nerve: {
    color: 0xc94854,
    metalness: 0,
    roughness: 0.38,
    clearcoat: 0.26,
    clearcoatRoughness: 0.24,
    sheen: 0.2,
    sheenColor: 0xff9a9e,
    bumpScale: 0.06,
    envMapIntensity: 0.55,
    uvScaleMm: 10,
  },
  reference: {
    color: 0xdfd3c2,
    metalness: 0,
    roughness: 0.64,
    clearcoat: 0.08,
    clearcoatRoughness: 0.46,
    sheen: 0.08,
    sheenColor: 0xf2e5d3,
    bumpScale: 0.055,
    envMapIntensity: 0.42,
    uvScaleMm: 14,
  },
  variant: {
    color: 0xc8bfb4,
    metalness: 0,
    roughness: 0.68,
    clearcoat: 0.05,
    clearcoatRoughness: 0.52,
    sheen: 0.05,
    sheenColor: 0xe3d8cc,
    bumpScale: 0.05,
    envMapIntensity: 0.38,
    uvScaleMm: 14,
  },
  other: {
    color: 0xcbc2b6,
    metalness: 0,
    roughness: 0.66,
    clearcoat: 0.05,
    clearcoatRoughness: 0.54,
    sheen: 0.05,
    sheenColor: 0xe6d9c8,
    bumpScale: 0.05,
    envMapIntensity: 0.38,
    uvScaleMm: 14,
  },
});

/**
 * Generates seamless box-projected UV coordinates for raw STL BufferGeometries
 * that have no UV attribute, choosing the projection plane per triangle from
 * its dominant normal axis to avoid texture stretching.
 */
export function ensureBoxProjectedUVs(geometry, scaleMm = 14) {
  if (!geometry?.attributes?.position) return geometry;
  if (geometry.attributes.uv && geometry.userData?.boxProjectedUvScale === scaleMm) return geometry;
  const pos = geometry.attributes.position;
  const count = pos.count;
  const uvs = new Float32Array(count * 2);
  const inv = 1 / Math.max(1, Number(scaleMm) || 14);
  const index = geometry.index;

  const projectVertex = (vi, axis) => {
    const x = pos.getX(vi), y = pos.getY(vi), z = pos.getZ(vi);
    if (axis === 0) { uvs[vi * 2] = z * inv; uvs[vi * 2 + 1] = y * inv; }
    else if (axis === 1) { uvs[vi * 2] = x * inv; uvs[vi * 2 + 1] = z * inv; }
    else { uvs[vi * 2] = x * inv; uvs[vi * 2 + 1] = y * inv; }
  };

  const triCount = index ? Math.floor(index.count / 3) : Math.floor(count / 3);
  for (let t = 0; t < triCount; t += 1) {
    const a = index ? index.getX(t * 3) : t * 3;
    const b = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const c = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const abx = pos.getX(b) - pos.getX(a), aby = pos.getY(b) - pos.getY(a), abz = pos.getZ(b) - pos.getZ(a);
    const acx = pos.getX(c) - pos.getX(a), acy = pos.getY(c) - pos.getY(a), acz = pos.getZ(c) - pos.getZ(a);
    const nx = Math.abs(aby * acz - abz * acy);
    const ny = Math.abs(abz * acx - abx * acz);
    const nz = Math.abs(abx * acy - aby * acx);
    const axis = nx >= ny && nx >= nz ? 0 : (ny >= nz ? 1 : 2);
    projectVertex(a, axis);
    projectVertex(b, axis);
    projectVertex(c, axis);
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.userData = { ...(geometry.userData || {}), boxProjectedUvScale: scaleMm };
  return geometry;
}

/**
 * Computes area-weighted smooth vertex normals across coincident vertices of a
 * non-indexed STL without moving, adding, or removing any triangle coordinate.
 * Geometry stays 100% faithful to the original scan; shading becomes smooth.
 */
export function computeWeldedStlNormals(geometry, creaseAngleDeg = 55) {
  const pos = geometry?.attributes?.position;
  if (!pos?.count || pos.count % 3 !== 0) return geometry;
  const count = pos.count;
  const scale = 10000;
  const keys = new Array(count);
  const faceNormals = new Float32Array(count * 3);
  const groups = new Map();

  for (let i = 0; i < count; i += 3) {
    const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i);
    const bx = pos.getX(i + 1), by = pos.getY(i + 1), bz = pos.getZ(i + 1);
    const cx = pos.getX(i + 2), cy = pos.getY(i + 2), cz = pos.getZ(i + 2);
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    const ux = len > 1e-12 ? nx / len : 0;
    const uy = len > 1e-12 ? ny / len : 1;
    const uz = len > 1e-12 ? nz / len : 0;
    for (let k = 0; k < 3; k += 1) {
      const vi = i + k;
      faceNormals[vi * 3] = ux;
      faceNormals[vi * 3 + 1] = uy;
      faceNormals[vi * 3 + 2] = uz;
      const key = `${Math.round(pos.getX(vi) * scale)},${Math.round(pos.getY(vi) * scale)},${Math.round(pos.getZ(vi) * scale)}`;
      keys[vi] = key;
      let list = groups.get(key);
      if (!list) { list = []; groups.set(key, list); }
      list.push(nx, ny, nz, ux, uy, uz);
    }
  }

  const cosThreshold = Math.cos((creaseAngleDeg * Math.PI) / 180);
  const normals = new Float32Array(count * 3);
  for (let vi = 0; vi < count; vi += 1) {
    const fx = faceNormals[vi * 3], fy = faceNormals[vi * 3 + 1], fz = faceNormals[vi * 3 + 2];
    const list = groups.get(keys[vi]);
    let sx = 0, sy = 0, sz = 0;
    if (list) {
      for (let j = 0; j < list.length; j += 6) {
        const dot = fx * list[j + 3] + fy * list[j + 4] + fz * list[j + 5];
        if (dot >= cosThreshold) {
          sx += list[j];
          sy += list[j + 1];
          sz += list[j + 2];
        }
      }
    }
    const slen = Math.hypot(sx, sy, sz);
    if (slen > 1e-12) {
      normals[vi * 3] = sx / slen;
      normals[vi * 3 + 1] = sy / slen;
      normals[vi * 3 + 2] = sz / slen;
    } else {
      normals[vi * 3] = fx;
      normals[vi * 3 + 1] = fy;
      normals[vi * 3 + 2] = fz;
    }
  }

  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geometry;
}

const texturePackCache = new Map();

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvasTexture(drawFn, { srgb = false, size = 256 } = {}) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  drawFn(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildRoleTexturePack(role) {
  if (texturePackCache.has(role)) return texturePackCache.get(role);
  if (typeof document === 'undefined') {
    const empty = { map: null, bumpMap: null, roughnessMap: null };
    texturePackCache.set(role, empty);
    return empty;
  }

  let pack;
  if (role === 'gingiva') {
    const rand = seededRandom(104729);
    const map = makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#f5e2e3';
      ctx.fillRect(0, 0, s, s);
      // Soft organic mucosal mottling
      for (let i = 0; i < 90; i += 1) {
        const x = rand() * s, y = rand() * s, r = 14 + rand() * 36;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        const warm = rand() > 0.45;
        g.addColorStop(0, warm ? 'rgba(210, 128, 134, 0.16)' : 'rgba(255, 232, 232, 0.14)');
        g.addColorStop(1, 'rgba(245, 226, 227, 0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
      // Faint capillary threads
      ctx.strokeStyle = 'rgba(186, 86, 98, 0.11)';
      ctx.lineWidth = 1.1;
      for (let i = 0; i < 24; i += 1) {
        let x = rand() * s, y = rand() * s;
        ctx.beginPath(); ctx.moveTo(x, y);
        for (let step = 0; step < 5; step += 1) {
          x += (rand() - 0.5) * 34; y += (rand() - 0.5) * 34;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }, { srgb: true });

    const bumpRand = seededRandom(33911);
    const bumpMap = makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, s, s);
      // Keratinized gingiva stippling (subtle orange-peel micro-dimples)
      for (let i = 0; i < 950; i += 1) {
        const x = bumpRand() * s, y = bumpRand() * s, r = 1.2 + bumpRand() * 2.8;
        const v = 104 + Math.floor(bumpRand() * 48);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    });

    const roughRand = seededRandom(55123);
    const roughnessMap = makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#787878';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 160; i += 1) {
        const x = roughRand() * s, y = roughRand() * s, r = 10 + roughRand() * 28;
        const v = 95 + Math.floor(roughRand() * 60);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(${v},${v},${v},0.35)`);
        g.addColorStop(1, 'rgba(120,120,120,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    });
    pack = { map, bumpMap, roughnessMap };
  } else if (role === 'bone') {
    const rand = seededRandom(88421);
    const map = makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#f5e8d0';
      ctx.fillRect(0, 0, s, s);
      // Warm cortical ivory-sand tone variation
      for (let i = 0; i < 120; i += 1) {
        const x = rand() * s, y = rand() * s, r = 12 + rand() * 34;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, rand() > 0.5 ? 'rgba(182, 148, 102, 0.24)' : 'rgba(255, 246, 228, 0.2)');
        g.addColorStop(1, 'rgba(245, 232, 208, 0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
      // Fine bone nutrient pores & lamellar grain
      for (let i = 0; i < 420; i += 1) {
        const x = rand() * s, y = rand() * s, r = 0.7 + rand() * 1.6;
        ctx.fillStyle = 'rgba(146, 116, 78, 0.2)';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    }, { srgb: true });

    const bumpRand = seededRandom(99213);
    const bumpMap = makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#848484';
      ctx.fillRect(0, 0, s, s);
      // Cortical grain + trabecular micro-relief
      for (let i = 0; i < 110; i += 1) {
        const x = bumpRand() * s, y = bumpRand() * s, r = 10 + bumpRand() * 26;
        const v = 112 + Math.floor(bumpRand() * 36);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(${v},${v},${v},0.4)`);
        g.addColorStop(1, 'rgba(132,132,132,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
      for (let i = 0; i < 700; i += 1) {
        const x = bumpRand() * s, y = bumpRand() * s, r = 0.8 + bumpRand() * 2.2;
        const v = 74 + Math.floor(bumpRand() * 44);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    });

    const roughRand = seededRandom(77319);
    const roughnessMap = makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#cfcfcf';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 200; i += 1) {
        const x = roughRand() * s, y = roughRand() * s, r = 6 + roughRand() * 20;
        const v = 175 + Math.floor(roughRand() * 65);
        ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    });
    pack = { map, bumpMap, roughnessMap };
  } else if (role === 'prosthesis') {
    const rand = seededRandom(41903);
    const bumpMap = makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, s, s);
      // Subtle perikymata / enamel micro-striations
      for (let y = 0; y < s; y += 4) {
        const v = 122 + Math.floor(rand() * 14);
        ctx.fillStyle = `rgba(${v},${v},${v},0.45)`;
        ctx.fillRect(0, y, s, 2);
      }
    });
    pack = { map: null, bumpMap, roughnessMap: null };
  } else {
    const rand = seededRandom(61231 + role.length * 97);
    const bumpMap = makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 500; i += 1) {
        const x = rand() * s, y = rand() * s, r = 0.8 + rand() * 1.8;
        const v = 112 + Math.floor(rand() * 32);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    });
    pack = { map: null, bumpMap, roughnessMap: null };
  }

  texturePackCache.set(role, pack);
  return pack;
}

export function applyRealisticStlMaterial(material, role = 'other', { envMap = null, metalMicrotexture = null } = {}) {
  const profile = REALISTIC_STL_PROFILES[role] || REALISTIC_STL_PROFILES.other;
  const pack = buildRoleTexturePack(role);
  material.color.setHex(profile.color);
  material.metalness = profile.metalness;
  material.roughness = profile.roughness;
  material.clearcoat = profile.clearcoat;
  material.clearcoatRoughness = profile.clearcoatRoughness;
  material.sheen = profile.sheen;
  if ('sheenColor' in material) material.sheenColor.setHex(profile.sheenColor || 0xffffff);
  material.map = pack.map;
  material.bumpMap = pack.bumpMap;
  material.bumpScale = pack.bumpMap ? profile.bumpScale : 0;
  material.roughnessMap = role === 'fasteners' && metalMicrotexture ? metalMicrotexture : pack.roughnessMap;
  if (envMap) {
    material.envMap = envMap;
    material.envMapIntensity = profile.envMapIntensity;
  }
  material.side = THREE.DoubleSide;
  material.needsUpdate = true;
  return material;
}
