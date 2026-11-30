const AXES = Object.freeze([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);

/**
 * Chooses stable orthogonal views for an imported STL. The thinnest model
 * axis is treated as the superior/view-normal direction, which prevents a
 * dental arch saved in the XY plane from being shown edge-on in Superior.
 */
export function viewBasisFromSize(size) {
  const dims = [Number(size?.[0]), Number(size?.[1]), Number(size?.[2])];
  if (dims.some(value => !Number.isFinite(value) || value <= 0)) {
    return { front: [0, 0, 1], top: [0, 1, 0], side: [1, 0, 0] };
  }
  const ordered = [0, 1, 2].sort((a, b) => dims[b] - dims[a]);
  const horizontal = ordered[0];
  const depth = ordered[1];
  const thin = ordered[2];
  return { front: AXES[depth], top: AXES[thin], side: AXES[horizontal] };
}
