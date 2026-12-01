/**
 * Reopens a binary STL export and verifies the serialized mesh independently
 * from the in-memory geometry. This is a digital consistency check only.
 */
export function verifyExportedStl(source, {expectedTriangles = null, quantization = 1e-5} = {}) {
  const bytes = source instanceof Uint8Array
    ? source
    : source instanceof ArrayBuffer
      ? new Uint8Array(source)
      : source?.buffer instanceof ArrayBuffer
        ? new Uint8Array(source.buffer, source.byteOffset || 0, source.byteLength)
        : null;
  const result = {
    valid: false,
    format: 'binary-stl',
    triangleCount: 0,
    expectedTriangles: Number.isFinite(Number(expectedTriangles)) ? Number(expectedTriangles) : null,
    expectedTrianglesMatch: null,
    degenerateTriangles: 0,
    invalidEdges: 0,
    closed: false,
    consistentWinding: false,
    signedVolumeMm3: null,
    issues: []
  };
  if (!bytes || bytes.byteLength < 84) {
    result.issues.push('Arquivo STL binário incompleto.');
    return result;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangleCount = view.getUint32(80, true);
  result.triangleCount = triangleCount;
  const expectedLength = 84 + triangleCount * 50;
  if (!Number.isSafeInteger(triangleCount) || expectedLength !== bytes.byteLength) {
    result.issues.push('O tamanho do arquivo não corresponde ao número de triângulos declarado.');
    return result;
  }
  if (result.expectedTriangles !== null) {
    result.expectedTrianglesMatch = Math.abs(result.expectedTriangles - triangleCount) < 0.5;
    if (!result.expectedTrianglesMatch) result.issues.push('A contagem exportada difere da prévia verificada.');
  }
  if (!triangleCount) {
    result.issues.push('O STL não contém triângulos.');
    return result;
  }

  const vertices = [];
  const edges = new Map();
  const key = (point) => point.map((value) => Math.round(value / quantization)).join(':');
  const addEdge = (a, b) => {
    const ka = key(a), kb = key(b);
    const edgeKey = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    const direction = ka < kb ? 1 : -1;
    const edge = edges.get(edgeKey) || {count: 0, direction: 0};
    edge.count += 1;
    edge.direction += direction;
    edges.set(edgeKey, edge);
  };
  let volume = 0;
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const offset = 84 + triangle * 50;
    const points = [];
    for (let point = 0; point < 3; point += 1) {
      const start = offset + 12 + point * 12;
      const value = [view.getFloat32(start, true), view.getFloat32(start + 4, true), view.getFloat32(start + 8, true)];
      if (!value.every(Number.isFinite)) result.issues.push('O STL contém coordenada não finita.');
      points.push(value);
      vertices.push(value);
    }
    const [a, b, c] = points;
    const ab = b.map((value, index) => value - a[index]);
    const ac = c.map((value, index) => value - a[index]);
    const cross = [
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0]
    ];
    const magnitude = Math.hypot(...cross);
    if (!Number.isFinite(magnitude) || magnitude <= 1e-12) result.degenerateTriangles += 1;
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  }
  result.invalidEdges = [...edges.values()].filter((edge) => edge.count !== 2 || edge.direction !== 0).length;
  result.closed = result.invalidEdges === 0;
  result.consistentWinding = Number.isFinite(volume) && volume > 0;
  result.signedVolumeMm3 = Number.isFinite(volume) ? volume : null;
  if (result.degenerateTriangles) result.issues.push(`${result.degenerateTriangles} face(s) degenerada(s) no arquivo exportado.`);
  if (!result.closed) result.issues.push(`${result.invalidEdges} aresta(s) não fecham a malha exportada.`);
  if (!result.consistentWinding) result.issues.push('A orientação/volume assinado do STL exportado não é consistente.');
  result.valid = result.issues.length === 0 && result.expectedTrianglesMatch !== false;
  return result;
}
