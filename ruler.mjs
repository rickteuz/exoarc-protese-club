export function rulerPointVisible(mesh, point) {
  for (let node = mesh; node; node = node.parent) {
    if (!node.visible) return false;
  }
  const planes = mesh.material.clippingPlanes ?? [];
  return !planes.some(plane => plane.distanceToPoint(point) < -1e-6);
}

export function pickRulerPoint(ray, meshes) {
  for (const { object, point } of ray.intersectObjects(meshes, false)) {
    if (rulerPointVisible(object, point)) {
      return { mesh: object, local: object.worldToLocal(point.clone()) };
    }
  }
  return null;
}

export function rulerDistance(first, second, a = first.local.clone(), b = second.local.clone()) {
  first.mesh.localToWorld(a.copy(first.local));
  second.mesh.localToWorld(b.copy(second.local));
  return a.distanceTo(b);
}
