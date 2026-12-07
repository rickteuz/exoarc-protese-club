/**
 * Real-time circular/cylindrical diameter measurement helper for ExoArc.
 *
 * Computes the true diameter (2 * perpendicular distance to coaxial axis)
 * on screws, mini pillars, TiBases, lower bar sockets/washers/sleeves, and
 * upper bar cylinders, with a Kasa least-squares 2D circle fit fallback for
 * arbitrary circular mesh rings.
 */

export function fitCircle2D(points) {
  if (!Array.isArray(points) || points.length < 6) return null;
  let sx = 0, sy = 0;
  for (const [x, y] of points) { sx += x; sy += y; }
  const n = points.length;
  const mx = sx / n, my = sy / n;

  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [x, y] of points) {
    const u = x - mx, v = y - my;
    const uu = u * u, vv = v * v;
    suu += uu; suv += u * v; svv += vv;
    suuu += uu * u; svvv += vv * v;
    suvv += u * vv; svuu += v * uu;
  }
  const det = suu * svv - suv * suv;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null;
  const rhs1 = 0.5 * (suuu + suvv);
  const rhs2 = 0.5 * (svvv + svuu);
  const uc = (rhs1 * svv - rhs2 * suv) / det;
  const vc = (suu * rhs2 - suv * rhs1) / det;
  const rSq = uc * uc + vc * vc + (suu + svv) / n;
  if (!Number.isFinite(rSq) || rSq <= 1e-4) return null;
  const radius = Math.sqrt(rSq);
  if (radius < 0.3 || radius > 15) return null;

  let errSq = 0;
  const angles = [];
  for (const [x, y] of points) {
    const dx = x - (mx + uc), dy = y - (my + vc);
    const d = Math.hypot(dx, dy) - radius;
    errSq += d * d;
    angles.push(Math.atan2(dy, dx));
  }
  const rms = Math.sqrt(errSq / n);
  if (rms / radius > 0.16) return null;

  angles.sort((a, b) => a - b);
  let maxGap = 0;
  for (let i = 0; i < angles.length; i++) {
    const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + Math.PI * 2;
    maxGap = Math.max(maxGap, next - angles[i]);
  }
  const arcSpan = Math.PI * 2 - maxGap;
  if (arcSpan < 0.45) return null;

  return {
    cx: mx + uc,
    cy: my + vc,
    radius,
    diameter: radius * 2,
    rms
  };
}

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function addScaled(a, b, s) { return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]; }
function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function radialDistanceToAxis(point, origin, axis) {
  const u = norm(axis);
  const d = sub(point, origin);
  const axial = dot(d, u);
  const center = addScaled(origin, u, axial);
  const radial = Math.hypot(point[0] - center[0], point[1] - center[1], point[2] - center[2]);
  return { radial, axial, center, axis: u };
}

/**
 * Measures the circular diameter at `hitPoint` on a known prosthetic feature
 * (screw, mini pillar, TiBase, lower bar, or upper bar).
 *
 * Returns `{ diameterMm, radiusMm, label, part, center, axis }` or `null`.
 */
export function measureCoaxialFeature({
  hitPoint,
  hitNormal = null,
  kind,
  origin,
  axis,
  part = '',
  label = '',
  stations = []
} = {}) {
  if (!Array.isArray(hitPoint) || hitPoint.length !== 3) return null;

  if ((kind === 'screw' || kind === 'miniPillar' || kind === 'tibase') && Array.isArray(origin) && Array.isArray(axis)) {
    const { radial, axial, center, axis: u } = radialDistanceToAxis(hitPoint, origin, axis);
    if (!Number.isFinite(radial) || radial < 0.25 || radial > 12) return null;
    const diameterMm = radial * 2;
    let region = label;
    if (!region) {
      if (kind === 'screw') {
        region = axial >= -1.2 ? 'Cabeça do parafuso' : 'Corpo / rosca do parafuso';
      } else if (kind === 'miniPillar') {
        if (axial < -0.1) region = radial < 1.55 ? 'Pescoço inferior' : 'Base anti-rotacional';
        else if (axial <= 1.35 && diameterMm >= 4.35) region = 'Colar do mini pilar';
        else region = diameterMm <= 2.2 ? 'Topo cônico' : 'Cone protético';
      } else if (kind === 'tibase') {
        region = diameterMm >= 4.2 ? 'Boca cônica do TiBase' : 'Chaminé do TiBase';
      }
    }
    return {
      diameterMm,
      radiusMm: radial,
      part: part || (kind === 'screw' ? 'Parafuso' : kind === 'miniPillar' ? 'Mini pilar' : 'TiBase'),
      label: region,
      center,
      axis: u
    };
  }

  // Structure / Superstructure: find nearest coaxial station (washer, hole, cup, sleeve, or upper cylinder)
  if ((kind === 'structure' || kind === 'superstructure') && Array.isArray(stations) && stations.length) {
    let best = null;
    for (const st of stations) {
      if (!Array.isArray(st.origin) || !Array.isArray(st.axis)) continue;
      const { radial, axial, center, axis: u } = radialDistanceToAxis(hitPoint, st.origin, st.axis);
      const maxR = Number(st.maxRadiusMm) || 4.8;
      const minA = Number.isFinite(Number(st.minAxialMm)) ? Number(st.minAxialMm) : -8;
      const maxA = Number.isFinite(Number(st.maxAxialMm)) ? Number(st.maxAxialMm) : 12;
      if (radial < 0.35 || radial > maxR || axial < minA || axial > maxA) continue;
      const score = radial + Math.abs(axial) * 0.15;
      if (!best || score < best.score) {
        let region = st.label || 'Seção circular';
        if (st.stationType === 'miniPillarCup') {
          const innerR = Number(st.innerRadiusMm) || 2.45;
          if (Math.abs(radial - innerR) <= 0.35 && hitNormal && dot(hitNormal, sub(hitPoint, center)) < 0) {
            region = `Cavidade interna do copinho (MP ${st.id})`;
          } else {
            region = `Copinho externo (MP ${st.id})`;
          }
        } else if (st.stationType === 'screwSeat') {
          const holeR = Number(st.holeRadiusMm) || 1.5;
          if (Math.abs(radial - holeR) <= 0.35 && hitNormal && dot(hitNormal, sub(hitPoint, center)) < 0) {
            region = `Furo interno (Parafuso ${st.number})`;
          } else if (axial < -0.6) {
            region = `Manga óssea (Parafuso ${st.number})`;
          } else {
            region = `Arruela / assento (Parafuso ${st.number})`;
          }
        } else if (st.stationType === 'upperCylinder') {
          region = hitNormal && dot(hitNormal, sub(hitPoint, center)) < 0
            ? `Canal / encaixe interno (MP ${st.id})`
            : `Cilindro superior (MP ${st.id})`;
        }
        best = {
          score,
          diameterMm: radial * 2,
          radiusMm: radial,
          part: kind === 'superstructure' ? 'Barra superior' : 'Estrutura inferior',
          label: region,
          center,
          axis: u
        };
      }
    }
    if (best) {
      const { score: _s, ...result } = best;
      return result;
    }
  }

  return null;
}
