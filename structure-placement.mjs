export function shiftedBounds(bounds, translation) {
  if (!bounds || translation.length !== 3 || translation.some(value => !Number.isFinite(value))) throw Error('Deslocamento inválido.');
  return {
    min: bounds.min.map((value, axis) => value + translation[axis]),
    max: bounds.max.map((value, axis) => value + translation[axis]),
    size: [...bounds.size],
  };
}

export function placementStamp(signature, translation) {
  return signature + ':' + translation.map(value => Number(value).toFixed(6)).join(',');
}
