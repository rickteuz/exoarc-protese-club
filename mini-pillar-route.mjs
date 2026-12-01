// Insert independently placed mini pillars into the ordered screw route.
// The source screw order is never changed; each pillar joins the closest span.
export function interleaveMiniPillars(points, pillars) {
  if (points.length < 2) return {points: [...points], spanSources: []};
  const spans = points.slice(1).map((end, index) => ({start: points[index].position, end: end.position, index, pillars: []}));
  const beforeFirst = [], afterLast = [];
  for (const pillar of pillars) {
    let closest = null;
    for (const span of spans) {
      const delta = span.end.map((value, axis) => value - span.start[axis]);
      const lengthSquared = delta.reduce((sum, value) => sum + value * value, 0);
      const projected = lengthSquared > 0
        ? pillar.position.reduce((sum, value, axis) => sum + (value - span.start[axis]) * delta[axis], 0) / lengthSquared
        : 0;
      const fraction = Math.max(0, Math.min(1, projected));
      const distanceSquared = pillar.position.reduce((sum, value, axis) => {
        const distance = value - span.start[axis] - delta[axis] * fraction;
        return sum + distance * distance;
      }, 0);
      if (!closest || distanceSquared < closest.distanceSquared) closest = {span, fraction, rawFraction: projected, distanceSquared};
    }
    if (closest.span.index === 0 && closest.rawFraction < 0) beforeFirst.push({pillar, fraction: closest.rawFraction});
    else if (closest.span.index === spans.length - 1 && closest.rawFraction > 1) afterLast.push({pillar, fraction: closest.rawFraction});
    else closest.span.pillars.push({pillar, fraction: closest.fraction});
  }
  beforeFirst.sort((a, b) => a.fraction - b.fraction || a.pillar.id - b.pillar.id);
  afterLast.sort((a, b) => a.fraction - b.fraction || a.pillar.id - b.pillar.id);
  const route = beforeFirst.map(({pillar}) => ({...pillar, role: 'miniPillar'}));
  route.push(points[0]);
  const spanSources = beforeFirst.map(() => 0);
  for (const span of spans) {
    span.pillars.sort((a, b) => a.fraction - b.fraction || a.pillar.id - b.pillar.id);
    for (const {pillar} of span.pillars) {
      route.push({...pillar, role: 'miniPillar'});
      spanSources.push(span.index);
    }
    route.push(points[span.index + 1]);
    spanSources.push(span.index);
  }
  for (const {pillar} of afterLast) {
    route.push({...pillar, role: 'miniPillar'});
    spanSources.push(spans.length - 1);
  }
  return {points: route, spanSources};
}
