/**
 * Collapses or flips post-quantization zero-area triangles (e.g. Float32 rounding at large STL coordinates)
 * on an already closed 2-manifold mesh while preserving manifold edge topology and winding.
 */
export function repairQuantizedDegenerateFaces(vertices, indices, { minCross = 1e-11, maxCollapseEdgeMm = 1e-2 } = {}) {
  const crossLen = (i0, i1, i2) => {
    const ax = vertices[i0 * 3], ay = vertices[i0 * 3 + 1], az = vertices[i0 * 3 + 2];
    const abx = vertices[i1 * 3] - ax, aby = vertices[i1 * 3 + 1] - ay, abz = vertices[i1 * 3 + 2] - az;
    const acx = vertices[i2 * 3] - ax, acy = vertices[i2 * 3 + 1] - ay, acz = vertices[i2 * 3 + 2] - az;
    return Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
  };
  let hasDegenerate = false;
  for (let i = 0; i < indices.length; i += 3) {
    if (crossLen(indices[i], indices[i + 1], indices[i + 2]) <= minCross) {
      hasDegenerate = true;
      break;
    }
  }
  if (!hasDegenerate) return indices;

  const vertCount = Math.floor(vertices.length / 3);
  const vertTris = Array.from({ length: vertCount }, () => new Set());
  const tris = [];
  for (let i = 0; i < indices.length; i += 3) {
    const t = tris.length;
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    tris.push(tri);
    for (const v of tri) vertTris[v].add(t);
  }
  const edgeLen = (u, v) => Math.hypot(
    vertices[v * 3] - vertices[u * 3],
    vertices[v * 3 + 1] - vertices[u * 3 + 1],
    vertices[v * 3 + 2] - vertices[u * 3 + 2]
  );
  const neighbors = (u) => {
    const out = new Set();
    for (const t of vertTris[u]) {
      const tri = tris[t];
      if (!tri) continue;
      for (const v of tri) if (v !== u) out.add(v);
    }
    return out;
  };
  const tryCollapse = (u, v) => {
    if (edgeLen(u, v) > maxCollapseEdgeMm) return false;
    const nu = neighbors(u), nv = neighbors(v);
    let shared = 0;
    for (const w of nu) if (nv.has(w)) shared++;
    if (shared !== 2) return false;
    for (const t of [...vertTris[u]]) {
      const tri = tris[t];
      if (!tri) continue;
      for (let j = 0; j < 3; j++) if (tri[j] === u) tri[j] = v;
      vertTris[u].delete(t);
      if (tri[0] === tri[1] || tri[1] === tri[2] || tri[2] === tri[0]) {
        for (const x of tri) vertTris[x].delete(t);
        tris[t] = null;
      } else {
        vertTris[v].add(t);
      }
    }
    return true;
  };
  const tryFlip = (t, u, v, w) => {
    let oppIdx = -1, x = -1;
    for (const k of vertTris[v]) {
      const opp = tris[k];
      if (!opp || k === t) continue;
      for (let j = 0; j < 3; j++) {
        if (opp[j] === v && opp[(j + 1) % 3] === u) {
          oppIdx = k;
          x = opp[(j + 2) % 3];
          break;
        }
      }
      if (oppIdx >= 0) break;
    }
    if (oppIdx < 0 || x === w || neighbors(w).has(x)) return false;
    if (crossLen(w, x, u) <= minCross || crossLen(x, w, v) <= minCross) return false;
    vertTris[v].delete(t);
    vertTris[u].delete(oppIdx);
    vertTris[x].add(t);
    vertTris[w].add(oppIdx);
    tris[t] = [u, x, w];
    tris[oppIdx] = [v, w, x];
    return true;
  };

  for (let pass = 0; pass < 32; pass++) {
    let changed = false;
    for (let t = 0; t < tris.length; t++) {
      const tri = tris[t];
      if (!tri || crossLen(tri[0], tri[1], tri[2]) > minCross) continue;
      const edges = [[tri[0], tri[1], tri[2]], [tri[1], tri[2], tri[0]], [tri[2], tri[0], tri[1]]]
        .sort(([a1, b1], [a2, b2]) => edgeLen(a1, b1) - edgeLen(a2, b2));
      if (edges.some(([u, v]) => tryCollapse(u, v)) || tryFlip(t, ...edges[2])) changed = true;
    }
    if (!changed) break;
  }

  const kept = tris.filter(Boolean);
  const out = new Uint32Array(kept.length * 3);
  for (let i = 0; i < kept.length; i++) {
    out[i * 3] = kept[i][0];
    out[i * 3 + 1] = kept[i][1];
    out[i * 3 + 2] = kept[i][2];
  }
  return out;
}
