import * as THREE from './vendor/three/build/three.module.js';

// A triangle hierarchy retains the original scan instead of fitting a plane
// through a decimated point cloud. No anatomical inside/outside is inferred.
export function createSurfaceProjector(positions) {
  if (!positions?.length || positions.length % 9) return null;
  const triangles = [];
  for (let i=0;i<positions.length;i+=9) {
    for(let j=0;j<9;j++)if(!Number.isFinite(positions[i+j]))throw Error('O STL contém coordenadas não finitas.');
    const triangle=new THREE.Triangle(
      new THREE.Vector3().fromArray(positions,i),
      new THREE.Vector3().fromArray(positions,i+3),
      new THREE.Vector3().fromArray(positions,i+6));
    if (triangle.getArea()<1e-12) continue;
    triangles.push({triangle,box:new THREE.Box3().setFromPoints([triangle.a,triangle.b,triangle.c]),center:triangle.getMidpoint(new THREE.Vector3())});
  }
  if (!triangles.length) return null;
  function build(items) {
    const box=new THREE.Box3();for(const item of items)box.union(item.box);
    if(items.length<=12)return {box,items};
    const size=box.getSize(new THREE.Vector3()),axis=size.x>=size.y&&size.x>=size.z?'x':size.y>=size.z?'y':'z';
    items.sort((a,b)=>a.center[axis]-b.center[axis]);
    const middle=Math.floor(items.length/2);
    return {box,left:build(items.slice(0,middle)),right:build(items.slice(middle))};
  }
  const root=build(triangles),candidate=new THREE.Vector3();
  function project(point,referenceNormal) {
    let distance=Infinity,best=null;
    function visit(node) {
      if(node.box.distanceToPoint(point)**2>distance)return;
      if(node.items){for(const item of node.items){
        item.triangle.closestPointToPoint(point,candidate);
        const d=candidate.distanceToSquared(point);
        if(d<distance){distance=d;best={point:candidate.clone(),normal:item.triangle.getNormal(new THREE.Vector3())};}
      }}else{
        const first=node.left.box.distanceToPoint(point)<node.right.box.distanceToPoint(point)?node.left:node.right;
        visit(first);visit(first===node.left?node.right:node.left);
      }
    }
    visit(root);
    if(referenceNormal&&best.normal.dot(referenceNormal)<0)best.normal.negate();
    return {...best,distance:Math.sqrt(distance)};
  }
  // Sample depth along the planned surface side without sliding the route
  // laterally onto a neighboring tooth or an edge of the scan.
  project.alongNormal=(point,normal,maxDistance)=>{
    const ray=new THREE.Ray(),boxHit=new THREE.Vector3(),triangleHit=new THREE.Vector3();
    let best=null,bestDistance=maxDistance+1e-7;
    function visit(node){
      if(!node.box.containsPoint(point)){
        if(!ray.intersectBox(node.box,boxHit)||boxHit.distanceTo(point)>bestDistance) return;
      }
      if(node.items){
        for(const {triangle} of node.items){
          if(!ray.intersectTriangle(triangle.a,triangle.b,triangle.c,false,triangleHit))continue;
          const distance=triangleHit.distanceTo(point);
          if(distance>=bestDistance)continue;
          bestDistance=distance;
          best={point:triangleHit.clone(),distance,normal:triangle.getNormal(new THREE.Vector3())};
        }
      }else{visit(node.left);visit(node.right);}
    }
    ray.set(point,normal);visit(root);
    ray.direction.copy(normal).negate();visit(root);
    return best;
  };
  // Test both sets of edges: a small scan triangle can pierce a much larger
  // plate face without any of the plate's edges crossing the scan.
  project.crossingPoints=(vertices,indices,offset=[0,0,0],limit=Infinity,accept=()=>true)=>{
    const face=new THREE.Triangle(),box=new THREE.Box3();
    const shift=new THREE.Vector3(...offset),ray=new THREE.Ray(),hit=new THREE.Vector3();
    function edgeCrossing(a,b,triangle){
      ray.origin.copy(a);
      ray.direction.subVectors(b,a);
      const length=ray.direction.length();
      if(length===0)return false;
      ray.direction.divideScalar(length);
      return ray.intersectTriangle(triangle.a,triangle.b,triangle.c,false,hit)
        &&hit.distanceToSquared(a)<=length*length+1e-10;
    }
    function edgesCross(a,b){
      return edgeCrossing(a.a,a.b,b)||edgeCrossing(a.b,a.c,b)||edgeCrossing(a.c,a.a,b);
    }
    function visit(node){
      if(!node.box.intersectsBox(box))return false;
      if(!node.items)return visit(node.left)||visit(node.right);
      for(const item of node.items){
        if(item.box.intersectsBox(box)&&(edgesCross(face,item.triangle)||edgesCross(item.triangle,face)))return true;
      }
      return false;
    }
    const crossings=[];
    for(let i=0;i<indices.length;i+=3){
      face.a.fromArray(vertices,3*indices[i]).add(shift);
      face.b.fromArray(vertices,3*indices[i+1]).add(shift);
      face.c.fromArray(vertices,3*indices[i+2]).add(shift);
      box.makeEmpty().expandByPoint(face.a).expandByPoint(face.b).expandByPoint(face.c);
      if(visit(root)){
        const point=hit.toArray();
        if(!accept(point))continue;
        crossings.push(point);
        if(crossings.length>=limit)break;
      }
    }
    return crossings;
  };
  project.firstCrossing=(vertices,indices,offset)=>project.crossingPoints(vertices,indices,offset,1)[0]??null;
  return project;
}
