import * as THREE from 'three';

function validatePoints(points){
  if(!Array.isArray(points)||points.some(point=>!Array.isArray(point)||point.length!==3||!point.every(Number.isFinite)))throw new Error('Cada referência precisa conter três coordenadas finitas em milímetros.');
}

function validateDistribution(points){
  let area=0;
  for(let i=1;i<points.length;i++)for(let j=i+1;j<points.length;j++)area=Math.max(area,new THREE.Vector3().crossVectors(points[i],points[j]).length());
  if(area<1e-4)throw new Error('Os pontos estão quase alinhados em uma linha. Distribua-os pela arcada, no STL e na tomografia.');
}

function largestEigenvectorSymmetric4(input){
  const a=input.map(row=>row.slice());
  const v=Array.from({length:4},(_,r)=>Array.from({length:4},(_,c)=>r===c?1:0));
  for(let iteration=0;iteration<80;iteration++){
    let p=0,q=1,max=Math.abs(a[0][1]);
    for(let r=0;r<4;r++)for(let c=r+1;c<4;c++)if(Math.abs(a[r][c])>max){p=r;q=c;max=Math.abs(a[r][c]);}
    if(max<1e-12)break;
    const tau=(a[q][q]-a[p][p])/(2*a[p][q]);
    const t=(tau>=0?1:-1)/(Math.abs(tau)+Math.sqrt(1+tau*tau));
    const cosine=1/Math.sqrt(1+t*t),sine=t*cosine,app=a[p][p],aqq=a[q][q],apq=a[p][q];
    a[p][p]=app-t*apq;a[q][q]=aqq+t*apq;a[p][q]=a[q][p]=0;
    for(let k=0;k<4;k++)if(k!==p&&k!==q){const akp=a[k][p],akq=a[k][q];a[k][p]=a[p][k]=cosine*akp-sine*akq;a[k][q]=a[q][k]=sine*akp+cosine*akq;}
    for(let k=0;k<4;k++){const vkp=v[k][p],vkq=v[k][q];v[k][p]=cosine*vkp-sine*vkq;v[k][q]=sine*vkp+cosine*vkq;}
  }
  let best=0;for(let i=1;i<4;i++)if(a[i][i]>a[best][best])best=i;
  return v.map(row=>row[best]);
}

export function fitRigidRegistration(sourcePoints,targetPoints){
  validatePoints(sourcePoints);validatePoints(targetPoints);
  if(!Array.isArray(sourcePoints)||sourcePoints.length<3||sourcePoints.length!==targetPoints?.length)throw new Error('Marque ao menos três pares de pontos correspondentes.');
  const source=sourcePoints.map(point=>new THREE.Vector3(...point));
  const target=targetPoints.map(point=>new THREE.Vector3(...point));
  const sourceCenter=source.reduce((sum,point)=>sum.add(point),new THREE.Vector3()).multiplyScalar(1/source.length);
  const targetCenter=target.reduce((sum,point)=>sum.add(point),new THREE.Vector3()).multiplyScalar(1/target.length);
  const centeredSource=source.map(point=>point.clone().sub(sourceCenter));
  const centeredTarget=target.map(point=>point.clone().sub(targetCenter));
  validateDistribution(centeredSource);validateDistribution(centeredTarget);
  const sums={sxx:0,syy:0,szz:0,sxy:0,sxz:0,syz:0,syx:0,szx:0,szy:0};
  for(let i=0;i<centeredSource.length;i++){
    const p=centeredSource[i],q=centeredTarget[i];
    sums.sxx+=p.x*q.x;sums.sxy+=p.x*q.y;sums.sxz+=p.x*q.z;
    sums.syx+=p.y*q.x;sums.syy+=p.y*q.y;sums.syz+=p.y*q.z;
    sums.szx+=p.z*q.x;sums.szy+=p.z*q.y;sums.szz+=p.z*q.z;
  }
  const {sxx:sx,syy:sy,szz:sz,sxy,sxz,syz,syx,szx,szy}=sums;
  const eigen=largestEigenvectorSymmetric4([
    [sx+sy+sz,syz-szy,szx-sxz,sxy-syx],
    [syz-szy,sx-sy-sz,sxy+syx,szx+sxz],
    [szx-sxz,sxy+syx,-sx+sy-sz,syz+szy],
    [sxy-syx,szx+sxz,syz+szy,-sx-sy+sz]
  ]);
  const rotation=new THREE.Quaternion(eigen[1],eigen[2],eigen[3],eigen[0]).normalize();
  const translation=targetCenter.clone().sub(sourceCenter.clone().applyQuaternion(rotation));
  const matrix=new THREE.Matrix4().compose(translation,rotation,new THREE.Vector3(1,1,1));
  const errors=source.map((point,index)=>point.clone().applyQuaternion(rotation).add(translation).distanceTo(target[index]));
  return {matrix,errors,rms:Math.sqrt(errors.reduce((sum,error)=>sum+error*error,0)/errors.length),maximum:Math.max(...errors)};
}

export function calculatePairErrors(sourcePoints,targetPoints){
  validatePoints(sourcePoints);validatePoints(targetPoints);
  if(!sourcePoints.length||sourcePoints.length!==targetPoints.length)throw new Error('Os pontos de conferência não estão completos.');
  const errors=sourcePoints.map((point,index)=>new THREE.Vector3(...point).distanceTo(new THREE.Vector3(...targetPoints[index])));
  return {errors,mean:errors.reduce((sum,error)=>sum+error,0)/errors.length,rms:Math.sqrt(errors.reduce((sum,error)=>sum+error*error,0)/errors.length),maximum:Math.max(...errors)};
}
