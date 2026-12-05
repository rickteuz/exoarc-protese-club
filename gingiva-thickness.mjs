/**
 * Estimates soft-tissue thickness between an external STL surface and a
 * provided internal DICOM/SEG boundary point cloud. It never creates an
 * anatomical surface when the source data is missing.
 */
function isBetterBoundary(candidate, best) {
  if(!best) return true;
  if(candidate.thicknessMm!==best.thicknessMm) return candidate.thicknessMm<best.thicknessMm;
  if(candidate.alignment!==best.alignment) return candidate.alignment>best.alignment;
  for(let i=0;i<3;i++){
    if(candidate.innerPosition[i]!==best.innerPosition[i]) return candidate.innerPosition[i]<best.innerPosition[i];
  }
  return false;
}
function boundaryCandidate(origin, normal, point, limit, threshold) {
  const delta = point.map((value, axis) => value - origin[axis]);
  const distance = Math.hypot(...delta);
  if (!(distance > 1e-9 && distance <= limit)) return null;
  const length = normal?.length === 3 ? Math.hypot(...normal) : NaN;
  if (normal?.length === 3 && !(length > 0 && Number.isFinite(length))) return { rejected: true };
  const alignment = Number.isFinite(length)
    ? Math.abs(delta.reduce((sum, value, axis) => sum + value * normal[axis], 0) / (distance * length))
    : 1;
  if (alignment < threshold) return { rejected: true };
  return { thicknessMm: distance, innerPosition: point, alignment };
}
export function measureGingivaThickness({
  outerPositions,
  outerNormals = null,
  innerPositions,
  innerSource = 'DICOM/SEG',
  maxSamples = 4000,
  maxThicknessMm = 30,
  cellSizeMm = 2,
  minNormalAlignment = 0.15,
  voxelSpacingMm = null,
  returnSamples = false
} = {}) {
  const toPoints = (source, strideLimit) => {
    if (!source || source.length < 3) return [];
    const count = Math.floor(source.length / 3);
    const stride = Math.max(1, Math.ceil(count / strideLimit));
    const points = [];
    for (let index = 0; index < count; index += stride) {
      const point = [Number(source[index * 3]), Number(source[index * 3 + 1]), Number(source[index * 3 + 2])];
      if (point.every(Number.isFinite)) points.push(point);
    }
    return points;
  };
  const outer = toPoints(outerPositions, maxSamples);
  const inner = toPoints(innerPositions, Math.max(maxSamples * 3, 12000));
  const result = {
    status: 'unavailable',
    method: `nearest ${innerSource} boundary point`,
    methodVersion: 'normal-aware-nearest-boundary-1',
    outerSamples: outer.length,
    innerSamples: inner.length,
    measuredSamples: 0,
    uncertainSamples: 0,
    minMm: null,
    maxMm: null,
    meanMm: null,
    medianMm: null,
    samples: returnSamples ? [] : null,
    voxelSpacingMm: Array.isArray(voxelSpacingMm) ? voxelSpacingMm.slice(0, 3) : null,
    limitations: [
      'A distância usa centros de voxels da segmentação DICOM/SEG como limite interno',
      'A medição digital não substitui avaliação clínica, sondagem ou validação profissional'
    ]
  };
  if (!outer.length || !inner.length) return result;
  const normals = outerNormals && outerNormals.length >= outerPositions.length
    ? toPoints(outerNormals, maxSamples)
    : [];
  const cell = Math.max(.25, Number(cellSizeMm) || 2);
  const grid = new Map();
  const cellKey = (x, y, z) => `${x}:${y}:${z}`;
  for (const point of inner) {
    const key = cellKey(Math.floor(point[0] / cell), Math.floor(point[1] / cell), Math.floor(point[2] / cell));
    const bucket = grid.get(key) || [];
    bucket.push(point);
    grid.set(key, bucket);
  }
  const nearest = (origin, normal) => {
    const base = origin.map(value => Math.floor(value / cell));
    const radius = Math.ceil(maxThicknessMm / cell);
    let best = null;
    let rejected = false;
    for (let ring = 0; ring <= radius; ring += 1) {
      for (let x = base[0] - ring; x <= base[0] + ring; x += 1) {
        for (let y = base[1] - ring; y <= base[1] + ring; y += 1) {
          for (let z = base[2] - ring; z <= base[2] + ring; z += 1) {
            if (Math.max(Math.abs(x - base[0]), Math.abs(y - base[1]), Math.abs(z - base[2])) !== ring) continue;
            for (const point of grid.get(cellKey(x, y, z)) || []) {
              const candidate = boundaryCandidate(origin, normal, point, maxThicknessMm, minNormalAlignment);
              if (candidate?.rejected) rejected = true;
              else if (candidate && isBetterBoundary(candidate, best)) best = candidate;
            }
          }
        }
      }
      // A neighbouring cell can contain a point closer than one found in the
      // origin cell, so do not stop after the first bucket. Once every point
      // in the remaining Chebyshev rings is farther than the current match,
      // the search is safe to stop.
      const remainingLowerBound = Math.max(0, (ring - 1) * cell);
      if (best && remainingLowerBound > best.thicknessMm) break;
    }
    return {best, rejected};
  };
  const values = [];
  for (let index = 0; index < outer.length; index += 1) {
    const {best, rejected} = nearest(outer[index], normals[index]);
    if (!best) {
      if (rejected) result.uncertainSamples += 1;
      continue;
    }
    values.push(best.thicknessMm);
    if (returnSamples) result.samples.push({position: outer[index], outerNormal: normals[index] || null, ...best});
  }
  result.measuredSamples = values.length;
  if (!values.length) return result;
  values.sort((a, b) => a - b);
  result.status = values.length < outer.length ? 'review' : 'measured';
  result.minMm = values[0];
  result.maxMm = values.at(-1);
  result.meanMm = values.reduce((sum, value) => sum + value, 0) / values.length;
  result.medianMm = values[Math.floor(values.length / 2)];
  result.coverage = values.length / outer.length;
  result.uncertainty = result.uncertainSamples / Math.max(1, outer.length);
  result.reference = `gengiva externa → ${innerSource} (${innerSource === 'STL ósseo' ? 'superfície óssea segmentada' : 'limite interno da segmentação'})`;
  return result;
}

/**
 * Measures one local point using the same boundary-point contract as the map.
 * This is intentionally conservative: it returns unavailable instead of
 * inventing a value when the internal surface is missing or outside the
 * requested search range.
 */
export function measureGingivaPoint({
  outerPosition,
  outerNormal = null,
  innerPositions,
  maxThicknessMm = 30,
  minNormalAlignment = 0.15
} = {}) {
  const outer = Array.from(outerPosition || [], Number);
  const inner = innerPositions && innerPositions.length >= 3 ? innerPositions : [];
  const result = {status: 'unavailable', thicknessMm: null, innerPosition: null, alignment: null};
  if (outer.length < 3 || !inner.length || !outer.slice(0, 3).every(Number.isFinite)) return result;
  const normal = Array.from(outerNormal || [], Number).slice(0, 3);
  let best = null;
  for (let i = 0; i + 2 < inner.length; i += 3) {
    const point = [Number(inner[i]), Number(inner[i + 1]), Number(inner[i + 2])];
    if (!point.every(Number.isFinite)) continue;
    const candidate = boundaryCandidate(outer, normal, point, maxThicknessMm, minNormalAlignment);
    if (candidate && !candidate.rejected && isBetterBoundary(candidate, best)) best = candidate;
  }
  if (!best) return result;
  return {status: 'measured', ...best};
}

export function pickGingivaBoundary(references, jaw) {
  const pattern = jaw === 'upper' ? /maxil|superior|\bupper\b/i : jaw === 'lower' ? /mand[ií]b|inferior|\blower\b/i : null;
  if (!pattern) return null;
  const opposite = jaw === 'upper' ? /mand[ií]b|inferior|\blower\b/i : /maxil|superior|\bupper\b/i;
  const valid=(references||[]).filter(r=>r.registrationConfirmed&&r.source==='DICOM SEG'&&r.positions?.length>=3&&pattern.test(r.label||'')&&!opposite.test(r.label||''));
  return valid.length===1?valid[0]:null;
}
export function isBoneThicknessSegment(label = '') {
  return /bone|osso|mandible|mandíbula|maxilla|maxilar|cortical|alveolar bone|osso alveolar/i.test(label);
}

/** Returns an explicit UI explanation instead of fabricating a value. */
export function thicknessAvailabilityReason({hasOuter = false, hasDicom = false, hasReferences = false, registrationConfirmed = false, innerSource = ''} = {}) {
  if (!hasOuter) return 'marque uma camada STL como Gengiva.';
  if (!hasReferences) {
    return hasDicom
      ? 'confirme o alinhamento DICOM + STL antes de medir.'
      : 'este STL isolado mostra uma superfície, não a espessura interna. Importe o DICOM/SEG ou um segundo STL da superfície óssea interna.';
  }
  if (!registrationConfirmed) return innerSource==='STL ósseo' ? 'confirme que os STLs estão na mesma escala e no mesmo alinhamento antes de medir.' : 'confirme o alinhamento DICOM + STL antes de medir.';
  return null;
}
