/**
 * Estimates soft-tissue thickness between an external STL surface and a
 * provided internal DICOM/SEG boundary point cloud. It never creates an
 * anatomical surface when the source data is missing.
 */
export function measureGingivaThickness({
  outerPositions,
  outerNormals = null,
  innerPositions,
  maxSamples = 4000,
  maxThicknessMm = 30,
  cellSizeMm = 2,
  minNormalAlignment = 0.15,
  voxelSpacingMm = null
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
    method: 'nearest DICOM/SEG boundary voxel center',
    outerSamples: outer.length,
    innerSamples: inner.length,
    measuredSamples: 0,
    uncertainSamples: 0,
    minMm: null,
    maxMm: null,
    meanMm: null,
    medianMm: null,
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
    let bestDistance = Infinity;
    let bestAlignment = 0;
    for (let ring = 0; ring <= radius; ring += 1) {
      for (let x = base[0] - ring; x <= base[0] + ring; x += 1) {
        for (let y = base[1] - ring; y <= base[1] + ring; y += 1) {
          for (let z = base[2] - ring; z <= base[2] + ring; z += 1) {
            if (Math.max(Math.abs(x - base[0]), Math.abs(y - base[1]), Math.abs(z - base[2])) !== ring) continue;
            for (const point of grid.get(cellKey(x, y, z)) || []) {
              const dx = point[0] - origin[0], dy = point[1] - origin[1], dz = point[2] - origin[2];
              const distance = Math.hypot(dx, dy, dz);
              if (distance > maxThicknessMm || distance >= bestDistance) continue;
              const alignment = normal && distance > 1e-9
                ? Math.abs((dx * normal[0] + dy * normal[1] + dz * normal[2]) / distance)
                : 1;
              bestDistance = distance;
              bestAlignment = alignment;
            }
          }
        }
      }
      // A neighbouring cell can contain a point closer than one found in the
      // origin cell, so do not stop after the first bucket. Once every point
      // in the remaining Chebyshev rings is farther than the current match,
      // the search is safe to stop.
      const remainingLowerBound = Math.max(0, (ring - 1) * cell);
      if (bestDistance < Infinity && remainingLowerBound > bestDistance) break;
    }
    return {distance: bestDistance, alignment: bestAlignment};
  };
  const values = [];
  for (let index = 0; index < outer.length; index += 1) {
    const match = nearest(outer[index], normals[index]);
    if (!Number.isFinite(match.distance)) continue;
    if (match.alignment < minNormalAlignment) {
      result.uncertainSamples += 1;
      continue;
    }
    values.push(match.distance);
  }
  result.measuredSamples = values.length;
  if (!values.length) return result;
  values.sort((a, b) => a - b);
  result.status = result.uncertainSamples ? 'review' : 'measured';
  result.minMm = values[0];
  result.maxMm = values.at(-1);
  result.meanMm = values.reduce((sum, value) => sum + value, 0) / values.length;
  result.medianMm = values[Math.floor(values.length / 2)];
  result.coverage = values.length / outer.length;
  return result;
}

export function isBoneThicknessSegment(label = '') {
  return /bone|osso|mandible|mandíbula|maxilla|maxilar|cortical|alveolar bone|osso alveolar/i.test(label);
}

/** Returns an explicit UI explanation instead of fabricating a value. */
export function thicknessAvailabilityReason({hasOuter = false, hasDicom = false, hasReferences = false, registrationConfirmed = false} = {}) {
  if (!hasOuter) return 'marque uma camada STL como Gengiva.';
  if (!hasReferences) {
    return hasDicom
      ? 'confirme o alinhamento DICOM + STL antes de medir.'
      : 'este STL isolado mostra uma superfície, não a espessura interna. Importe o DICOM ou um segundo STL da superfície interna.';
  }
  if (!registrationConfirmed) return 'confirme o alinhamento DICOM + STL antes de medir.';
  return null;
}
