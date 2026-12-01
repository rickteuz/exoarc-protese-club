// Numbering follows creation order even when the structure route is reordered.
export function compactScrewNumbers(pins) {
  const changes = [];
  const numberMap = new Map();
  for (const [index, pin] of [...pins].sort((a, b) => a.userData.number - b.userData.number).entries()) {
    const oldNumber = pin.userData.number;
    const number = index + 1;
    numberMap.set(oldNumber, number);
    if (oldNumber !== number) {
      pin.userData.number = number;
      changes.push(pin);
    }
  }
  return { changes, numberMap };
}

export function compactMiniPillarNumbers(pillars) {
  const changes = [];
  for (const [index, pillar] of [...pillars].sort((a, b) => a.id - b.id).entries()) {
    const id = index + 1;
    if (pillar.id !== id) {
      pillar.id = id;
      changes.push(pillar);
    }
  }
  return changes;
}

export function remapCurveEdits(curveEdits, numberMap) {
  const result = {};
  for (const [key, value] of Object.entries(curveEdits)) {
    const match = /^(r:|v:|p:)?(\d+):(\d+)$/.exec(key);
    if (!match) continue;
    const a = numberMap.get(Number(match[2]));
    const b = numberMap.get(Number(match[3]));
    if (a && b) result[`${match[1] || ''}${a}:${b}`] = value;
  }
  return result;
}
