import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';

// One cubic per span. Shared knot tangents solve for matching curvature where
// practical; short spans limit the tangent length and blend toward the local
// bisector to avoid pulling their neighbours into a loop.
export function createPinRoute(points,handleRatio=.15){
  if(!Array.isArray(points)||points.length<2)throw Error('São necessários pelo menos dois pontos.');
  const chords=[];
  for(let i=0;i<points.length-1;i++){
    const delta=points[i+1].clone().sub(points[i]),length=delta.length();
    if(!Number.isFinite(length)||length<.25)throw Error('Pontos consecutivos próximos demais. Reposicione ou remova um deles.');
    chords.push({length,direction:delta.divideScalar(length)});
  }
  const tangents=points.map(()=>new THREE.Vector3());
  tangents[0].copy(chords[0].direction).multiplyScalar(chords[0].length);
  tangents[points.length-1].copy(chords[chords.length-1].direction).multiplyScalar(chords[chords.length-1].length);
  const interior=points.length-2;
  if(interior>0){
    const rhs=[];
    for(let i=1;i<points.length-1;i++){
      const before=chords[i-1],after=chords[i],bisector=before.direction.clone().add(after.direction);
      if(bisector.lengthSq()<1e-8)throw Error(`O percurso faz uma volta sobre si no pino ${i+1}. Reposicione os pontos.`);
      rhs.push(before.direction.clone().multiplyScalar(3*before.length).addScaledVector(after.direction,3*after.length));
    }
    rhs[0].sub(tangents[0]);
    rhs[rhs.length-1].sub(tangents[tangents.length-1]);
    const cPrime=[],dPrime=[];
    for(let i=0;i<interior;i++){
      const denominator=4-(i?cPrime[i-1]:0);
      cPrime[i]=i===interior-1?0:1/denominator;
      dPrime[i]=rhs[i].clone().sub(i?dPrime[i-1]:new THREE.Vector3()).multiplyScalar(1/denominator);
    }
    const smoothTangents=Array(interior);
    smoothTangents[interior-1]=dPrime[interior-1];
    for(let i=interior-2;i>=0;i--)smoothTangents[i]=dPrime[i].clone().addScaledVector(smoothTangents[i+1],-cPrime[i]);
    for(let i=1;i<points.length-1;i++){
      const before=chords[i-1],after=chords[i],shorter=Math.min(before.length,after.length),balance=shorter/Math.max(before.length,after.length);
      const bisector=before.direction.clone().add(after.direction).normalize();
      const spline=smoothTangents[i-1],splineDirection=spline.clone().normalize();
      const tangentBlend=balance*THREE.MathUtils.clamp(handleRatio/.15,.2,1);
      const direction=bisector.lerp(splineDirection,tangentBlend).normalize();
      const maxTangent=shorter*(.45+Math.min(.3,Math.max(0,handleRatio*2))*balance);
      tangents[i].copy(direction).multiplyScalar(Math.min(spline.length(),maxTangent));
    }
  }
  const segments=chords.map((_,i)=>new THREE.CubicBezierCurve3(points[i],points[i].clone().addScaledVector(tangents[i],1/3),points[i+1].clone().addScaledVector(tangents[i+1],-1/3),points[i+1]));
  return {getPoint(t){
    const scaled=THREE.MathUtils.clamp(t,0,1)*segments.length;
    const i=Math.min(segments.length-1,Math.floor(scaled));
    return segments[i].getPoint(scaled-i);
  }};
}
