import Module from './geometry-deps/node_modules/manifold-3d/manifold.js';
import * as THREE from './vendor/three/build/three.module.js';
import { auditMesh } from './mesh-audit.mjs?v=3';
import { repairQuantizedDegenerateFaces } from './mesh-cleanup.mjs';

export const SUPERSTRUCTURE_BAR_MODELS = Object.freeze([
  {
    id: 'square',
    name: 'Quadrada lisa',
    shortLabel: 'Quadrada',
    description: 'Barra protocolo clássica 3,5 × 3,5 mm com cantos suavizados para resina ou zircônia.',
    defaultWidthMm: 3.5,
    defaultHeightMm: 3.5
  },
  {
    id: 'serrated',
    name: 'Serrilhada (dentada)',
    shortLabel: 'Serrilhada',
    description: 'Retenção mecânica superior em dentes estilo serrote para máxima fixação acrílica.',
    defaultWidthMm: 3.4,
    defaultHeightMm: 3.5
  },
  {
    id: 'ringed',
    name: 'Anelada',
    shortLabel: 'Anelada',
    description: 'Sequência contínua de anéis vazados com retenção mecânica envolvente para resina.',
    defaultWidthMm: 4.2,
    defaultHeightMm: 2.8
  },
  {
    id: 'hexagonal',
    name: 'Sextavada',
    shortLabel: 'Sextavada',
    description: 'Elos hexagonais alternados com pescoços de travamento mecânico ao longo da arcada.',
    defaultWidthMm: 3.6,
    defaultHeightMm: 3.4
  }
]);

// Technical dimensions from Ricardo's cylinder/TiBase drawing (mm):
// Total nominal sleeve length 10 mm, collar Ø5.0 × 2.15 mm, upper body Ø4.80 mm,
// internal TiBase cone Ø4.30 -> Ø2.30 over 2.40 mm (45 deg), chimney bore Ø2.30 / Ø1.50 mm.
export const TIBASE_CYLINDER_DRAWING = Object.freeze({
  collarOuterDiameterMm: 5.2,
  collarHeightMm: 2.2,
  bodyOuterDiameterMm: 4.8,
  recessBottomDiameterMm: 4.45,
  recessChimneyDiameterMm: 3.8,
  recessChimneyHeightMm: 3.4,
  recessHeightMm: 2.1,
  screwChannelDiameterMm: 2.3
});

let engine;

function orientTransform(origin, axis) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis.clone().normalize());
  return new THREE.Matrix4().compose(origin, q, new THREE.Vector3(1, 1, 1)).elements;
}

function orientBasisTransform(origin, xAxis, yAxis, zAxis) {
  const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  m.setPosition(origin);
  return m.elements;
}

/**
 * Builds a closed, watertight upper prosthetic bar (superstructure) supported
 * on vertical cylinders rising from each mini pillar.
 *
 * Each cylinder receives an individual height so that the upper bar remains
 * perfectly level/straight in the shared occlusal plane, and includes the
 * internal TiBase seating recess + through screw channel from the technical drawing.
 */
export async function generateSuperstructure({
  miniPillars = [],
  style = 'square',
  barWidthMm = 3.5,
  barHeightMm = 3.5,
  planeOffsetMm = 5.5,
  tibaseRecess = true,
  tolerance = 0.03
} = {}) {
  if (!Array.isArray(miniPillars) || miniPillars.length < 2) {
    throw Error('Posicione pelo menos 2 mini pilares na arcada para gerar a barra superior.');
  }
  const validStyle = SUPERSTRUCTURE_BAR_MODELS.some(m => m.id === style) ? style : 'square';
  const width = Math.max(2.2, Math.min(6.0, Number(barWidthMm) || 3.5));
  const height = Math.max(2.0, Math.min(6.0, Number(barHeightMm) || 3.5));
  const liftMm = Math.max(3.0, Math.min(12.0, Number(planeOffsetMm) || 5.5));
  const circularSegments = Math.max(32, Math.min(64, Math.ceil(Math.PI / Math.acos(1 - Math.max(0.01, tolerance) / 3.0))));

  engine ??= Module().then(m => { m.setup(); return m; });
  const { Manifold } = await engine;
  const owned = [];
  const keep = obj => (owned.push(obj), obj);

  try {
    // Work near origin for numerical precision, then translate back.
    const rawPositions = miniPillars.map(p => {
      const src = Array.isArray(p.previewPosition) ? p.previewPosition : p.position;
      if (!Array.isArray(src) || src.length !== 3 || !src.every(Number.isFinite)) {
        throw Error('Posição de mini pilar inválida para gerar a barra superior.');
      }
      return new THREE.Vector3(...src);
    });
    const rawNormals = miniPillars.map(p => {
      const src = Array.isArray(p.previewNormal) ? p.previewNormal : p.normal;
      if (!Array.isArray(src) || src.length !== 3 || !src.every(Number.isFinite)) {
        return new THREE.Vector3(0, 1, 0);
      }
      const v = new THREE.Vector3(...src);
      return v.lengthSq() > 1e-6 ? v.normalize() : new THREE.Vector3(0, 1, 0);
    });

    const shift = new THREE.Vector3();
    for (const p of rawPositions) shift.add(p);
    shift.divideScalar(rawPositions.length);
    const localBases = rawPositions.map(p => p.clone().sub(shift));

    // Shared occlusal "up" axis so the upper bar lies on one straight level plane.
    const upAxis = new THREE.Vector3();
    for (const n of rawNormals) upAxis.add(n);
    if (upAxis.lengthSq() < 1e-4) upAxis.set(0, 1, 0);
    else upAxis.normalize();

    // Order pillars cleanly around the arch if needed (preserve input order if >= 2).
    const baseProjections = localBases.map(p => p.dot(upAxis));
    const maxBaseProj = Math.max(...baseProjections);
    const barCenterProj = maxBaseProj + liftMm;
    const barTopProj = barCenterProj + height / 2;

    // Project each mini pillar straight up along upAxis (or its own axis up to the level plane)
    // so every cylinder connects its mini pillar cleanly to the level upper bar.
    const rawStations = localBases.map((base, idx) => {
      const axis = rawNormals[idx].clone();
      const cosAngle = axis.dot(upAxis);
      const effectiveAxis = cosAngle > 0.55 ? axis : upAxis.clone();
      const denom = Math.max(0.55, effectiveAxis.dot(upAxis));
      const axialToCenter = Math.max(2.2, (barCenterProj - baseProjections[idx]) / denom);
      const axialToTop = Math.max(axialToCenter + height / 2, (barTopProj - baseProjections[idx]) / denom);
      const barAnchor = base.clone().addScaledVector(effectiveAxis, axialToCenter);
      const topPoint = base.clone().addScaledVector(effectiveAxis, axialToTop);
      return {
        id: miniPillars[idx].id ?? idx + 1,
        base,
        axis: effectiveAxis,
        barAnchor,
        topPoint,
        heightMm: axialToTop
      };
    });

    // Automatically sort stations monotonically around the horseshoe arch so pillars
    // placed in arbitrary order (e.g. MP 1, MP 2, MP 3, MP 4) never zigzag the bar.
    let stations = rawStations;
    if (rawStations.length >= 3) {
      const refX = Math.abs(upAxis.x) < 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      const uPlane = new THREE.Vector3().crossVectors(upAxis, refX).normalize();
      const vPlane = new THREE.Vector3().crossVectors(upAxis, uPlane).normalize();
      const centroid = new THREE.Vector3();
      for (const st of rawStations) centroid.add(st.barAnchor);
      centroid.divideScalar(rawStations.length);
      const withAng = rawStations.map(st => {
        const d = st.barAnchor.clone().sub(centroid);
        return { st, ang: Math.atan2(d.dot(vPlane), d.dot(uPlane)) };
      }).sort((a, b) => a.ang - b.ang);
      let maxGap = -1, startIdx = 0;
      for (let i = 0; i < withAng.length; i++) {
        const cur = withAng[i].ang;
        const nxt = i + 1 < withAng.length ? withAng[i + 1].ang : withAng[0].ang + Math.PI * 2;
        const gap = nxt - cur;
        if (gap > maxGap) {
          maxGap = gap;
          startIdx = (i + 1) % withAng.length;
        }
      }
      stations = [];
      for (let i = 0; i < withAng.length; i++) {
        stations.push(withAng[(startIdx + i) % withAng.length].st);
      }
    }

    const bodies = [];
    const cutters = [];

    // 1. Vertical cylinders (chimneys) matching Ricardo's technical drawing
    const collarR = TIBASE_CYLINDER_DRAWING.collarOuterDiameterMm / 2;
    const bodyR = TIBASE_CYLINDER_DRAWING.bodyOuterDiameterMm / 2;
    const collarH = TIBASE_CYLINDER_DRAWING.collarHeightMm;
    const recessBotR = TIBASE_CYLINDER_DRAWING.recessBottomDiameterMm / 2;
    const recessChimneyR = TIBASE_CYLINDER_DRAWING.recessChimneyDiameterMm / 2;
    const recessH = TIBASE_CYLINDER_DRAWING.recessHeightMm;
    const recessChimneyH = TIBASE_CYLINDER_DRAWING.recessChimneyHeightMm;
    const boreR = TIBASE_CYLINDER_DRAWING.screwChannelDiameterMm / 2;

    for (const st of stations) {
      const h = st.heightMm;
      const ch = Math.min(collarH, h * 0.45);
      const cylProfile = [
        [0, 0],
        [collarR - 0.15, 0],
        [collarR, 0.15],
        [collarR, ch],
        [bodyR, ch + 0.18],
        [bodyR, h - 0.15],
        [bodyR - 0.15, h],
        [0, h]
      ];
      const cyl = keep(keep(Manifold.revolve([cylProfile], circularSegments)).transform(orientTransform(st.base, st.axis)));
      bodies.push(cyl);

      // Hollow bottom TiBase socket (flared mouth + bonding chimney) + top screw channel
      const rh = Math.min(recessH, h * 0.48);
      const rch = Math.min(recessChimneyH, h * 0.72);
      const boreProfile = tibaseRecess
        ? [
            [0, -0.6],
            [recessBotR, -0.6],
            [recessBotR, 0.18],
            [recessChimneyR, rh],
            [recessChimneyR, rch],
            [boreR, rch + 0.35],
            [boreR, h + 1.2],
            [0, h + 1.2]
          ]
        : [
            [0, -0.6],
            [boreR, -0.6],
            [boreR, h + 1.2],
            [0, h + 1.2]
          ];
      cutters.push(keep(keep(Manifold.revolve([boreProfile], circularSegments)).transform(orientTransform(st.base, st.axis))));
    }

    // 2. Smooth level arch curve connecting all cylinder bar anchors
    const anchorPoints = stations.map(st => st.barAnchor.clone());
    const curve = new THREE.CatmullRomCurve3(anchorPoints, false, 'centripetal');
    const curveLength = Math.max(1, curve.getLength());

    const makeRoundedRectSection = (w, h, r = 0.28) => {
      const hw = w / 2, hh = h / 2;
      const cr = Math.min(r, hw * 0.35, hh * 0.35);
      const pts = [];
      const corners = [
        [hw - cr, -hh + cr, -Math.PI / 2, 0],
        [hw - cr, hh - cr, 0, Math.PI / 2],
        [-hw + cr, hh - cr, Math.PI / 2, Math.PI],
        [-hw + cr, -hh + cr, Math.PI, Math.PI * 1.5]
      ];
      for (const [cx, cy, a0, a1] of corners) {
        for (let j = 0; j <= 3; j++) {
          const a = a0 + (a1 - a0) * (j / 3);
          pts.push([cx + cr * Math.cos(a), cy + cr * Math.sin(a)]);
        }
      }
      return pts;
    };

    const frameAt = (u) => {
      const clamped = Math.max(0, Math.min(1, u));
      const pos = curve.getPointAt(clamped);
      const tang = curve.getTangentAt(clamped).normalize();
      const side = new THREE.Vector3().crossVectors(upAxis, tang);
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
      else side.normalize();
      const orthoUp = new THREE.Vector3().crossVectors(tang, side).normalize();
      return { pos, tang, side, orthoUp };
    };

    const buildSweptSpine = (spineW, spineH, zShift = 0) => {
      const steps = Math.max(12, Math.min(96, Math.ceil(curveLength / 1.4)));
      const section = makeRoundedRectSection(spineW, spineH, 0.25);
      const slice = keep(Manifold.extrude([section], 0.14, 0, 0, [1, 1], true));
      const slices = [];
      for (let i = 0; i <= steps; i++) {
        const { pos, tang, side, orthoUp } = frameAt(i / steps);
        const center = pos.clone().addScaledVector(orthoUp, zShift);
        slices.push(keep(slice.transform(orientBasisTransform(center, side, orthoUp, tang))));
      }
      for (let i = 1; i < slices.length; i++) {
        bodies.push(keep(Manifold.hull([slices[i - 1], slices[i]])));
      }
    };

    const nearAnyStation = (pt, clearanceR = bodyR + 0.35) => {
      const rSq = clearanceR * clearanceR;
      return stations.some(st => pt.distanceToSquared(st.barAnchor) < rSq);
    };

    if (validStyle === 'square') {
      buildSweptSpine(width, height, 0);
    } else if (validStyle === 'serrated') {
      // Solid lower spine + evenly spaced sawtooth retention blocks along the top
      const spineH = height * 0.62;
      const toothH = height * 0.44;
      const zSpine = -(height - spineH) / 2;
      buildSweptSpine(width, spineH, zSpine);

      const pitch = 2.6;
      const toothLen = 1.35;
      const count = Math.max(2, Math.floor(curveLength / pitch));
      const toothBox = keep(Manifold.cube([width * 0.94, toothH, toothLen], true));
      for (let i = 1; i < count; i++) {
        const u = i / count;
        const { pos, tang, side, orthoUp } = frameAt(u);
        if (nearAnyStation(pos, bodyR + 0.4)) continue;
        const center = pos.clone().addScaledVector(orthoUp, (height - toothH) / 2);
        bodies.push(keep(toothBox.transform(orientBasisTransform(center, side, orthoUp, tang))));
      }
    } else if (validStyle === 'ringed') {
      // Continuous chain of interlocking rings (top bar in Ricardo's Photo 2)
      const outerR = Math.max(1.85, width * 0.52);
      const innerR = Math.max(0.85, outerR - 0.95);
      const ringPitch = outerR * 1.62;
      const count = Math.max(3, Math.round(curveLength / ringPitch));
      const ringOuter = keep(Manifold.cylinder(height, outerR, outerR, 28, true));
      const ringHole = keep(Manifold.cylinder(height + 1.4, innerR, innerR, 24, true));
      // Thin internal tie rail ensures guaranteed single-component overlap at sharp turns
      buildSweptSpine(Math.min(width * 0.48, outerR * 0.85), height * 0.65, 0);
      for (let i = 0; i <= count; i++) {
        const u = i / count;
        const { pos, tang, side, orthoUp } = frameAt(u);
        const basis = orientBasisTransform(pos, side, tang, orthoUp);
        bodies.push(keep(ringOuter.transform(basis)));
        if (!nearAnyStation(pos, bodyR + 0.45)) {
          cutters.push(keep(ringHole.transform(basis)));
        }
      }
    } else if (validStyle === 'hexagonal') {
      // Alternating hexagonal faceted nodes linked by narrower necks (bottom bar in Photo 2)
      buildSweptSpine(width * 0.64, height * 0.68, 0);
      const hexR = Math.max(1.6, width * 0.54);
      const pitch = 3.4;
      const count = Math.max(3, Math.floor(curveLength / pitch));
      const hexNode = keep(Manifold.cylinder(height * 0.96, hexR, hexR, 6, true));
      for (let i = 1; i < count; i++) {
        const u = i / count;
        const { pos, tang, side, orthoUp } = frameAt(u);
        if (nearAnyStation(pos, bodyR + 0.3)) continue;
        bodies.push(keep(hexNode.transform(orientBasisTransform(pos, side, tang, orthoUp))));
      }
    }

    const combined = keep(Manifold.union(bodies));
    const finalSolid = cutters.length
      ? keep(combined.subtract(keep(Manifold.union(cutters))))
      : combined;
    if (finalSolid.status() !== 'NoError' || finalSolid.isEmpty()) {
      throw Error('Não foi possível gerar a barra superior. Verifique o espaçamento dos mini pilares.');
    }

    const parts = finalSolid.decompose();
    parts.forEach(keep);
    const solids = parts.filter(c => c.volume() >= 1e-3).sort((a, b) => b.volume() - a.volume());
    if (!solids.length) throw Error('A barra superior gerada resultou vazia.');

    const worldSolid = keep(solids[0].translate([shift.x, shift.y, shift.z]));
    const mesh = worldSolid.getMesh();
    const vertices = new Float32Array(mesh.numVert * 3);
    for (let i = 0; i < mesh.numVert; i++) {
      vertices.set(mesh.vertProperties.slice(i * mesh.numProp, i * mesh.numProp + 3), i * 3);
    }
    const indices = repairQuantizedDegenerateFaces(vertices, new Uint32Array(mesh.triVerts));
    const audit = auditMesh(vertices, indices);

    return {
      vertices,
      indices,
      volume: worldSolid.volume(),
      triangles: indices.length / 3,
      components: solids.length,
      audit,
      style: validStyle,
      barWidthMm: width,
      barHeightMm: height,
      planeOffsetMm: liftMm,
      tibaseRecess: Boolean(tibaseRecess),
      cylinders: stations.map(st => ({
        id: st.id,
        basePosition: st.base.clone().add(shift).toArray(),
        topPosition: st.topPoint.clone().add(shift).toArray(),
        axis: st.axis.toArray(),
        heightMm: Number(st.heightMm.toFixed(2))
      })),
      tibaseSeats: stations.map(st => ({
        id: st.id,
        position: st.base.clone().add(shift).toArray(),
        axis: st.axis.toArray()
      }))
    };
  } finally {
    for (const obj of owned.reverse()) obj.delete();
  }
}
