import * as THREE from './vendor/three/build/three.module.js';
import { createSurfaceProjector } from './surface-projector.mjs?v=4';

/**
 * Ray-triangle intersection (Möller–Trumbore) returning all positive-t hits
 * along `origin + t * dir` (dir must be unit length).
 */
export function raycastTriangles(triangles, origin, dir) {
  if (!triangles?.length) return [];
  const ox = origin[0], oy = origin[1], oz = origin[2];
  const dx = dir[0], dy = dir[1], dz = dir[2];
  const hits = [];
  const EPS = 1e-7;

  for (let i = 0; i < triangles.length; i += 9) {
    const ax = triangles[i], ay = triangles[i + 1], az = triangles[i + 2];
    const bx = triangles[i + 3], by = triangles[i + 4], bz = triangles[i + 5];
    const cx = triangles[i + 6], cy = triangles[i + 7], cz = triangles[i + 8];

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const px = dy * e2z - dz * e2y;
    const py = dz * e2x - dx * e2z;
    const pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < EPS) continue;

    const invDet = 1 / det;
    const tx = ox - ax, ty = oy - ay, tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) * invDet;
    if (u < -1e-5 || u > 1 + 1e-5) continue;

    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * invDet;
    if (v < -1e-5 || u + v > 1 + 1e-5) continue;

    const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
    if (t < -50 || t > 80) continue;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz) || 1;
    hits.push({
      t,
      point: [ox + dx * t, oy + dy * t, oz + dz * t],
      normal: [nx / nl, ny / nl, nz / nl]
    });
  }
  hits.sort((a, b) => a.t - b.t);
  return hits;
}

/**
 * Even-odd parity ray test to determine whether `point` lies inside a closed
 * triangle mesh. Casts along 3 orthogonal directions and takes majority vote
 * so grazing triangle edges do not flip classification.
 */
function pointInsideMesh(triangles, point) {
  const dirs = [[0, 1, 0], [1, 0.13, 0.07], [0.09, 0.11, 1]];
  let insideVotes = 0;
  for (const raw of dirs) {
    const l = Math.hypot(raw[0], raw[1], raw[2]);
    const dir = [raw[0] / l, raw[1] / l, raw[2] / l];
    const hits = raycastTriangles(triangles, point, dir).filter(h => h.t > 1e-4);
    // Deduplicate hits closer than 1e-3 mm (shared triangle edges)
    let unique = 0, lastT = -Infinity;
    for (const h of hits) {
      if (h.t - lastT > 1e-3) { unique++; lastT = h.t; }
    }
    if (unique % 2 === 1) insideVotes++;
  }
  return insideVotes >= 2;
}

/**
 * Evaluates the geometric fit of a prosthesis STL (`prosthesisTriangles`) over
 * the generated upper bar (`superstructureVertices`) and mini-pillar screw
 * channels (`cylinders`).
 */
export function evaluateProsthesisFit({
  prosthesisTriangles,
  superstructureVertices = null,
  cylinders = [],
  minWallMm = 1.0,
  maxSamples = 450
} = {}) {
  if (!prosthesisTriangles?.length) {
    throw Error('Nenhuma malha de prótese (PROTESE.stl) disponível para testar o encaixe.');
  }

  const projector = createSurfaceProjector(prosthesisTriangles);
  const issues = [];
  const channels = [];

  // 1. Evaluate screw access channels for each mini pillar / cylinder
  for (const cyl of cylinders) {
    const base = cyl.basePosition || cyl.position;
    const axisRaw = cyl.axis || cyl.normal || [0, 1, 0];
    if (!Array.isArray(base) || base.length !== 3) continue;
    const al = Math.hypot(axisRaw[0], axisRaw[1], axisRaw[2]) || 1;
    const axis = [axisRaw[0] / al, axisRaw[1] / al, axisRaw[2] / al];
    const topPos = Array.isArray(cyl.topPosition)
      ? cyl.topPosition
      : [base[0] + axis[0] * (cyl.heightMm || 5), base[1] + axis[1] * (cyl.heightMm || 5), base[2] + axis[2] * (cyl.heightMm || 5)];

    // Cast from below base upward along axis to find entry and occlusal exit
    const start = [base[0] - axis[0] * 4, base[1] - axis[1] * 4, base[2] - axis[2] * 4];
    const hits = raycastTriangles(prosthesisTriangles, start, axis).filter(h => h.t > 0.2 && h.t <= 28);
    const exitHit = hits.length ? hits[hits.length - 1] : null;

    if (!exitHit) {
      const ch = {
        id: cyl.id,
        status: 'error',
        basePosition: base,
        topPosition: topPos,
        exitPoint: topPos,
        axis,
        occlusalWallMm: 0,
        exitAlignment: 0,
        message: `Mini pilar ${cyl.id}: eixo fora do volume da prótese.`
      };
      channels.push(ch);
      issues.push({
        severity: 'error',
        kind: 'channelOutside',
        pillarId: cyl.id,
        point: topPos,
        title: `Canal do MP ${cyl.id} fora da prótese`,
        detail: 'O eixo do parafuso protético não atravessa a prótese. Reposicione o mini pilar ou confira o alinhamento da camada Prótese.'
      });
      continue;
    }

    const exitDistFromTop = (exitHit.point[0] - topPos[0]) * axis[0]
      + (exitHit.point[1] - topPos[1]) * axis[1]
      + (exitHit.point[2] - topPos[2]) * axis[2];
    const exitDot = Math.abs(
      exitHit.normal[0] * axis[0] + exitHit.normal[1] * axis[1] + exitHit.normal[2] * axis[2]
    );

    let status = 'ok';
    let message = `MP ${cyl.id}: saída oclusal limpa (${exitDistFromTop.toFixed(2)} mm acima do cilindro).`;
    if (exitDistFromTop < 0) {
      status = 'error';
      message = `MP ${cyl.id}: cilindro ultrapassa a prótese em ${Math.abs(exitDistFromTop).toFixed(2)} mm.`;
      issues.push({
        severity: 'error',
        kind: 'cylinderProtrusion',
        pillarId: cyl.id,
        point: exitHit.point,
        title: `Cilindro do MP ${cyl.id} ultrapassa o dente`,
        detail: `O topo do cilindro sai ${Math.abs(exitDistFromTop).toFixed(2).replace('.', ',')} mm acima da coroa. Reduza a altura do plano da barra superior.`
      });
    } else if (exitDot < 0.55) {
      status = 'warning';
      message = `MP ${cyl.id}: saída inclinada na face lateral/vestibular do dente.`;
      issues.push({
        severity: 'warning',
        kind: 'channelVestibular',
        pillarId: cyl.id,
        point: exitHit.point,
        title: `Saída do parafuso do MP ${cyl.id} na face lateral`,
        detail: 'O canal de acesso sai inclinado na parede vestibular/lingual em vez do centro oclusal. Revise a posição ou inclinação do mini pilar.'
      });
    } else if (exitDistFromTop < minWallMm) {
      status = 'warning';
      message = `MP ${cyl.id}: pouca espessura oclusal (${exitDistFromTop.toFixed(2)} mm).`;
      issues.push({
        severity: 'warning',
        kind: 'thinOcclusal',
        pillarId: cyl.id,
        point: exitHit.point,
        title: `Parede fina sobre o MP ${cyl.id} (${exitDistFromTop.toFixed(2).replace('.', ',')} mm)`,
        detail: `Restam apenas ${exitDistFromTop.toFixed(2).replace('.', ',')} mm de resina/zircônia acima do cilindro (mínimo recomendado: ${minWallMm.toFixed(1).replace('.', ',')} mm).`
      });
    }

    channels.push({
      id: cyl.id,
      status,
      basePosition: base,
      topPosition: topPos,
      exitPoint: exitHit.point,
      axis,
      occlusalWallMm: Number(exitDistFromTop.toFixed(2)),
      exitAlignment: Number(exitDot.toFixed(2)),
      message
    });
  }

  // 2. Sample upper bar vertices against the prosthesis envelope
  let sampledCount = 0;
  let outsideCount = 0;
  let thinWallCount = 0;
  let minWallFoundMm = Infinity;
  let worstProtrusionMm = 0;
  let worstProtrusionPoint = null;
  let worstThinPoint = null;
  const errorPoints = [];
  const warningPoints = [];

  if (superstructureVertices?.length >= 9 && projector) {
    const vertCount = Math.floor(superstructureVertices.length / 3);
    const stride = Math.max(1, Math.floor(vertCount / maxSamples));
    const pt = new THREE.Vector3();
    const fallbackN = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < vertCount; i += stride) {
      const vx = superstructureVertices[i * 3];
      const vy = superstructureVertices[i * 3 + 1];
      const vz = superstructureVertices[i * 3 + 2];
      sampledCount++;

      const hit = projector(pt.set(vx, vy, vz), fallbackN);
      const dist = hit?.distance ?? Infinity;
      const inside = pointInsideMesh(prosthesisTriangles, [vx, vy, vz]);

      if (!inside) {
        // Ignore vertices right at the gingival base entry (within 0.6 mm of a cylinder base)
        const nearBase = cylinders.some(c => {
          const b = c.basePosition || c.position;
          if (!b) return false;
          const d = Math.hypot(vx - b[0], vy - b[1], vz - b[2]);
          return d < 2.8;
        });
        if (!nearBase && dist > 0.12) {
          outsideCount++;
          if (dist > worstProtrusionMm) {
            worstProtrusionMm = dist;
            worstProtrusionPoint = [vx, vy, vz];
          }
          if (errorPoints.length < 24 && errorPoints.every(p => Math.hypot(p[0] - vx, p[1] - vy, p[2] - vz) >= 1.8)) {
            errorPoints.push([vx, vy, vz]);
          }
        }
      } else {
        if (dist < minWallFoundMm) {
          minWallFoundMm = dist;
          worstThinPoint = [vx, vy, vz];
        }
        if (dist < minWallMm) {
          thinWallCount++;
          if (warningPoints.length < 24 && warningPoints.every(p => Math.hypot(p[0] - vx, p[1] - vy, p[2] - vz) >= 1.8)) {
            warningPoints.push([vx, vy, vz]);
          }
        }
      }
    }
  }

  if (outsideCount > 0 && worstProtrusionPoint) {
    issues.unshift({
      severity: 'error',
      kind: 'barProtrusion',
      point: worstProtrusionPoint,
      title: `Barra superior ultrapassa a prótese (+${worstProtrusionMm.toFixed(2).replace('.', ',')} mm)`,
      detail: `${outsideCount} pontos amostrados da barra saem para fora da superfície da prótese. Reduza a altura do plano ou a largura da barra superior.`
    });
  } else if (thinWallCount > 0 && worstThinPoint) {
    issues.push({
      severity: 'warning',
      kind: 'thinProsthesisWall',
      point: worstThinPoint,
      title: `Parede fina na prótese (${minWallFoundMm.toFixed(2).replace('.', ',')} mm)`,
      detail: `A barra superior fica a menos de ${minWallMm.toFixed(1).replace('.', ',')} mm da superfície externa da prótese em ${thinWallCount} pontos amostrados.`
    });
  }

  if (!superstructureVertices?.length) {
    issues.push({
      severity: 'warning',
      kind: 'missingSuperstructure',
      point: null,
      title: 'Barra superior ainda não gerada',
      detail: 'Os canais dos mini pilares foram verificados, mas a espessura mínima de parede sobre a barra superior só pode ser validada após clicar em "Gerar barra superior".'
    });
  }

  const errorCount = issues.filter(i => i.severity === 'error').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;
  const overallStatus = errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'pass';

  return {
    overallStatus,
    errorCount,
    warningCount,
    minWallMm,
    minWallFoundMm: Number.isFinite(minWallFoundMm) ? Number(minWallFoundMm.toFixed(2)) : null,
    worstProtrusionMm: Number(worstProtrusionMm.toFixed(2)),
    sampledCount,
    outsideCount,
    thinWallCount,
    channels,
    issues,
    errorPoints,
    warningPoints
  };
}
