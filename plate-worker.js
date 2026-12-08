import {signedSurfaceClearance,alignSurfaceNormalsToPins} from './surface-clearance.mjs?v=9';
import {computeVertexDistanceMap,MAX_GINGIVA_PENETRATION_MM} from './distance-map.mjs?v=10';
import * as THREE from './vendor/three/build/three.module.js';
const revision=new URL(import.meta.url).searchParams.get('rev')||'initial';
const geometryReady=import(`./plate-geometry.mjs?v=49&rev=${encodeURIComponent(revision)}`);
const superstructureReady=import(`./superstructure-geometry.mjs?v=7&rev=${encodeURIComponent(revision)}`);
const prosthesisFitReady=import(`./prosthesis-fit.mjs?v=2&rev=${encodeURIComponent(revision)}`);
let cachedSurface=null,cachedSurfaceRevision=-1;
let activeRequestId=null;
function computeWeldedRenderNormals(vertices,indices,fallback){
  const count=Math.floor(vertices.length/3),keys=new Array(count),normalSums=new Map(),scale=10000;
  const vertexKey=index=>{
    let key=keys[index];
    if(key)return key;
    const i=index*3;
    key=`${Math.round(vertices[i]*scale)},${Math.round(vertices[i+1]*scale)},${Math.round(vertices[i+2]*scale)}`;
    keys[index]=key;return key;
  };
  for(let i=0;i<indices.length;i+=3){
    const ia=indices[i],ib=indices[i+1],ic=indices[i+2],a=ia*3,b=ib*3,c=ic*3;
    const abx=vertices[b]-vertices[a],aby=vertices[b+1]-vertices[a+1],abz=vertices[b+2]-vertices[a+2];
    const acx=vertices[c]-vertices[a],acy=vertices[c+1]-vertices[a+1],acz=vertices[c+2]-vertices[a+2];
    const nx=aby*acz-abz*acy,ny=abz*acx-abx*acz,nz=abx*acy-aby*acx;
    if(!Number.isFinite(nx+ny+nz)||nx*nx+ny*ny+nz*nz<1e-20)continue;
    for(const index of [ia,ib,ic]){const key=vertexKey(index),sum=normalSums.get(key)||[0,0,0];sum[0]+=nx;sum[1]+=ny;sum[2]+=nz;normalSums.set(key,sum);}
  }
  const normals=new Float32Array(vertices.length);
  for(let i=0;i<count;i++){
    const sum=normalSums.get(vertexKey(i))||[fallback[i*3],fallback[i*3+1],fallback[i*3+2]],length=Math.hypot(...sum)||1,offset=i*3;
    normals[offset]=sum[0]/length;normals[offset+1]=sum[1]/length;normals[offset+2]=sum[2]/length;
  }
  return normals;
}
self.addEventListener('error',event=>{
  event.preventDefault();
  try{postMessage({id:activeRequestId,error:`Falha interna no worker: ${event.message||'erro sem detalhe'} (${event.filename||'worker'}:${event.lineno||0})`});}catch{}
});
self.addEventListener('unhandledrejection',event=>{
  event.preventDefault();
  const reason=event.reason?.message||String(event.reason||'rejeição sem detalhe');
  try{postMessage({id:activeRequestId,error:`Falha interna no worker: ${reason}`});}catch{}
});
onmessage=async({data})=>{
  activeRequestId=data.id;
  try{
    if(data.type==='prosthesis-fit'){
      const {evaluateProsthesisFit}=await prosthesisFitReady;
      const result=evaluateProsthesisFit(data.input);
      postMessage({id:data.id,type:'prosthesis-fit',result});
      return;
    }
    if(data.type==='superstructure'){
      const {generateSuperstructure}=await superstructureReady;
      const result=await generateSuperstructure(data.input);
      const renderGeometry=new THREE.BufferGeometry();
      renderGeometry.setAttribute('position',new THREE.BufferAttribute(result.vertices,3));
      renderGeometry.setIndex(new THREE.BufferAttribute(result.indices,1));
      renderGeometry.computeVertexNormals();
      const analysisNormals=renderGeometry.getAttribute('normal').array;
      result.renderNormals=computeWeldedRenderNormals(result.vertices,result.indices,analysisNormals);
      const transfer=[result.vertices.buffer,result.indices.buffer];
      if(result.renderNormals)transfer.push(result.renderNormals.buffer);
      postMessage({id:data.id,type:'superstructure',result},transfer);
      return;
    }
    if(data.input.surface){cachedSurface=data.input.surface;cachedSurfaceRevision=data.input.surfaceRevision;}
    else if(data.input.surfaceRevision!==cachedSurfaceRevision){if(data.input.hasSurface)throw Error('A superfície de referência mudou. Atualize a prévia novamente.');cachedSurface=null;cachedSurfaceRevision=data.input.surfaceRevision;}
    data.input.surface=cachedSurface;
    const emitProgress=(percent,stage)=>postMessage({id:data.id,type:'progress',percent,stage});
    emitProgress(4,'Iniciando motor geométrico…');
    const {generatePlate}=await geometryReady;
    const result=await generatePlate(data.input,{onProgress:emitProgress});
    emitProgress(84,'Suavizando normais 3D…');
    const renderGeometry=new THREE.BufferGeometry();
    renderGeometry.setAttribute('position',new THREE.BufferAttribute(result.vertices,3));
    renderGeometry.setIndex(new THREE.BufferAttribute(result.indices,1));
    renderGeometry.computeVertexNormals();
    const analysisNormals=renderGeometry.getAttribute('normal').array;
    result.renderNormals=computeWeldedRenderNormals(result.vertices,result.indices,analysisNormals);
    if(data.input.surface?.positions?.length){
      emitProgress(90,'Calculando mapa de contato na gengiva…');
      const alignedSurface=alignSurfaceNormalsToPins(data.input.surface,data.input.points);
      const placement=data.input.placementMm??[0,0,0];
      result.surfaceClearanceMm=signedSurfaceClearance(result.vertices,alignedSurface,1200,placement,result.gingivaContactExemptions);
      result.surfaceClearanceWarning=result.surfaceClearanceMm < -MAX_GINGIVA_PENETRATION_MM;
      const distanceMap=computeVertexDistanceMap(result.vertices,alignedSurface,placement,analysisNormals,null,result.gingivaContactExemptions);
      result.distanceMap={minDistanceMm:distanceMap.minDistanceMm,worstPoint:distanceMap.worstPoint,counts:distanceMap.counts,colors:distanceMap.colors,contactMask:distanceMap.contactMask,placement:[...placement]};
    }
    if(data.input.boneSurface?.positions?.length){
      emitProgress(96,'Verificando folga óssea…');
      const alignedBone=alignSurfaceNormalsToPins(data.input.boneSurface,data.input.points);
      const placement=data.input.placementMm??[0,0,0];
      result.boneSurfaceClearanceMm=signedSurfaceClearance(result.vertices,alignedBone,1200,placement);
      result.boneSurfaceClearanceWarning=result.boneSurfaceClearanceMm < -MAX_GINGIVA_PENETRATION_MM;
    }
    result.appliedOffset=data.input.offset;
    const transfer=[result.vertices.buffer,result.indices.buffer];
    if(result.renderNormals)transfer.push(result.renderNormals.buffer);
    if(result.distanceMap?.colors)transfer.push(result.distanceMap.colors.buffer);
    if(result.distanceMap?.contactMask)transfer.push(result.distanceMap.contactMask.buffer);
    postMessage({id:data.id,result},transfer);
  }catch(error){postMessage({id:data.id,error:error.message||'Falha ao gerar malha.',diagnostics:error.diagnostics||null,attempts:[data.input.offset]});}
  finally{activeRequestId=null;}
};
